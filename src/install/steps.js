/** What setup adds to the computer, and how uninstall takes it out again. */
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, rmdirSync, rmSync, statSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { EXTENSION_ID, HOST_NAME, storeId } from '../shared/paths.js';
import { AGENTS, agentName, OTHER } from './agents.js';
import { command, readJson, readText, root, serverFile, SKILLS, writeWhole } from './places.js';
import {
  chromeMissingMessage, copyText, createDirectoryLink, launchChrome, npmInvocation, readChromeRegistration,
  removeChromeRegistration, removeFilesystemLink, samePath, stableNode, wrapperText, writeChromeRegistration,
} from './platform.js';

/** @typedef {import('./places.js').Places} Places */

/** The folders Form has been set up from: this one, and the one used last time. @param {Places} places */
function knownFolders(places) {
  const recorded = readJson(places.record)?.root;
  return typeof recorded === 'string' ? [root, recorded] : [root];
}

/** The agents Form is connected to. Setups from before there was a choice only knew ChatGPT. @param {Places} places @returns {string[]} */
export function connectedAgents(places) {
  const record = readJson(places.record);
  if (!record) return [];
  return Array.isArray(record.agents)
    ? [...new Set(record.agents
        .filter((/** @type {any} */ id) => typeof id === 'string')
        .map((/** @type {string} */ id) => id === 'codex' ? 'chatgpt' : id)
        .filter((/** @type {string} */ id) => id === OTHER || Object.hasOwn(AGENTS, id)))]
    : ['chatgpt'];
}

/** The skills folders these agents read. @param {Places} places @param {string[]} agents */
export const skillFolders = (places, agents) =>
  [...new Set(agents.map((id) => places.skills[id === OTHER ? 'shared' : AGENTS[id].folder]))];

/** @param {string} path @returns {string | null} where the link leads, '' if it isn't a link, null if nothing's there */
function linkTarget(path) {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : '';
  } catch (/** @type {any} */ error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** @param {Places} places @param {string} folder @param {string} name */
function isOurSkill(places, folder, name) {
  const link = linkTarget(join(folder, name));
  return link !== null && link !== ''
    && knownFolders(places).some((known) => samePath(link, join(known, SKILLS[name]), places.platform));
}

/** @param {Places} places @param {{args: string[]}} server */
const pointsAtKnownServer = (places, server) => knownFolders(places)
  .some((folder) => server.args.some((arg) => samePath(arg, serverFile(folder), places.platform)));

/** @param {Places} places @param {string} path */
function isOurChromeManifest(places, path) {
  if (samePath(path, places.manifest, places.platform)) {
    const text = readText(places.manifest);
    return text === null || text.includes(EXTENSION_ID);
  }
  return readText(path)?.includes(EXTENSION_ID) === true;
}

/**
 * Stops before anything changes if setup would replace something that isn't Form's.
 * @param {Places} places
 * @param {string[]} agents
 * @param {{readRegistration?: typeof readChromeRegistration}} [operations]
 */
export function refuseConflicts(places, agents, { readRegistration = readChromeRegistration } = {}) {
  for (const id of agents) {
    if (id === OTHER) continue;
    const server = AGENTS[id].read(readText(places.settings(id)) ?? '');
    if (server && !pointsAtKnownServer(places, server)) {
      throw new FormError('name_taken', `${agentName(id, places.platform)} already has a different tool called "form". Remove or rename it in ${places.settings(id)}, then run setup again.`);
    }
  }
  for (const folder of skillFolders(places, agents)) {
    const other = Object.keys(SKILLS).find((name) => linkTarget(join(folder, name)) !== null && !isOurSkill(places, folder, name));
    if (other) throw new FormError('name_taken', `You already have a different skill called "${other}". Move it out of ${folder}, then run setup again.`);
  }
  if (readText(places.manifest)?.includes(EXTENSION_ID) === false) {
    throw new FormError('name_taken', `Another program is using Form's place in Chrome. Move this file somewhere else, then run setup again: ${places.manifest}`);
  }
  if (places.platform === 'win32') {
    const registration = readRegistration();
    if (registration.kind === 'error') throw new FormError('chrome_registration_failed', registration.message);
    if (registration.kind === 'found' && !isOurChromeManifest(places, registration.path)) {
      throw new FormError('name_taken', `Another program is using Form's place in Chrome. Move this file somewhere else, then run setup again: ${registration.path}`);
    }
  }
}

/** Whether every package Form runs on is there, in the version it was tested with. */
function packagesMatch() {
  const { packages } = readJson(join(root, 'package-lock.json'));
  return Object.entries(packages).every(([path, { version, dev, optional, peer }]) =>
    path === '' || dev || optional || peer || readJson(join(root, path, 'package.json'))?.version === version);
}

/** Starts Form the way an agent does and waits for its first answer, because a package can be there with files missing. */
function serverStarts() {
  const hello = {
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'form-setup', version: '1' } },
  };
  // It stops by itself once its input ends.
  const { stdout } = spawnSync(process.execPath, [serverFile(root)], {
    input: `${JSON.stringify(hello)}\n`, encoding: 'utf8', timeout: 20_000, windowsHide: true,
  });
  return /"serverInfo"/.test(stdout ?? '');
}

/** Installs the packages Form needs, if any are missing, damaged or out of date. @returns {boolean} whether it had to */
export function installPackages() {
  if (packagesMatch() && serverStarts()) return false;

  // Unlike "install", "ci" starts from an empty folder, so it also replaces damaged files.
  const args = ['ci', '--no-audit', '--no-fund', '--no-update-notifier', '--loglevel=error'];
  // Leaves out testing tools, unless this copy is already used for development.
  if (!existsSync(join(root, 'node_modules/typescript'))) args.push('--omit=dev');
  const invocation = npmInvocation(args);
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
    windowsVerbatimArguments: invocation.windowsVerbatimArguments,
    windowsHide: process.platform === 'win32',
  });
  if (result.error || result.status !== 0) {
    throw new FormError('packages_failed', "Form's packages couldn't be downloaded. Check your internet connection, then run setup again.");
  }
  if (!serverStarts()) {
    throw new FormError('packages_failed', "Form's packages were downloaded, but Form still doesn't start. Download Form again, then run setup.");
  }
  return true;
}

/** @param {Places} places */
export const manifestFor = (places) => ({
  name: HOST_NAME,
  description: 'Connects the Form extension to your agent.',
  path: places.wrapper,
  type: 'stdio',
  allowed_origins: [EXTENSION_ID, storeId()].filter(Boolean).map((id) => `chrome-extension://${id}/`),
});

/**
 * @param {Places} places
 * @param {{register?: typeof writeChromeRegistration}} [operations]
 */
export function connectChrome(places, { register = writeChromeRegistration } = {}) {
  mkdirSync(places.formFolder, { recursive: true, mode: 0o700 });
  if (places.platform !== 'win32') chmodSync(places.formFolder, 0o700);
  writeWhole(places.wrapper, wrapperText(places, root, stableNode()), 0o700);
  mkdirSync(dirname(places.manifest), { recursive: true });
  writeWhole(places.manifest, `${JSON.stringify(manifestFor(places), null, 2)}\n`, 0o644);
  if (places.platform === 'win32') register(places.manifest);
}

/**
 * Changes an agent's settings file, keeping a copy of the old one beside it.
 * @param {string} settings
 * @param {(text: string) => string} change
 * @returns {string | null} the copy's path, if one was needed
 */
function changeSettings(settings, change) {
  for (;;) {
    const before = readText(settings);
    const after = change(before ?? '');
    if (after === (before ?? '')) return null;
    if (before === null) {
      mkdirSync(dirname(settings), { recursive: true, mode: 0o700 });
      writeWhole(settings, after, 0o600);
      return null;
    }
    if (after === '' && !linkTarget(settings)) {
      // Form's entry was all it held.
      rmSync(settings);
      return null;
    }
    // The settings file may be a link, for example into a dotfiles folder.
    const file = realpathSync(settings);
    const copy = `${settings}.before-form-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`;
    copyFileSync(file, copy);
    chmodSync(copy, 0o600);
    // The agent may have saved a change in the meantime. If so, start over from that.
    if (readText(file) !== before) {
      rmSync(copy);
      continue;
    }
    writeWhole(file, after === '' && settings.endsWith('.json') ? '{}\n' : after, statSync(file).mode & 0o777);
    return copy;
  }
}

/** What an agent runs to start Form. */
export const entry = () => ({ command: stableNode(), args: [serverFile(root)] });

/** @param {Places} places @param {string} id */
export const connectAgent = (places, id) => changeSettings(places.settings(id), (text) => AGENTS[id].add(text, entry()));

/** Links to the skills in this folder, so updating Form updates them too. @param {Places} places @param {string[]} agents */
export function installSkills(places, agents) {
  for (const folder of skillFolders(places, agents)) {
    mkdirSync(folder, { recursive: true });
    for (const [name, source] of Object.entries(SKILLS)) {
      const path = join(folder, name);
      const target = join(root, source);
      const current = linkTarget(path);
      if (current !== null && samePath(current, target, places.platform)) continue;
      if (current !== null) removeFilesystemLink(path);
      createDirectoryLink(target, path, places.platform);
    }
  }
}

/** Remembers which folder Form was set up from, and for which agents. @param {Places} places @param {string[]} agents */
export const saveRecord = (places, agents) => writeWhole(places.record, `${JSON.stringify({ root, agents }, null, 2)}\n`, 0o600);

/**
 * Takes out everything setup added and nothing else.
 * @param {Places} places
 * @param {{readRegistration?: typeof readChromeRegistration, removeRegistration?: typeof removeChromeRegistration}} [operations]
 */
export function removeEverything(places, {
  readRegistration = readChromeRegistration, removeRegistration = removeChromeRegistration,
} = {}) {
  /** @type {string[]} */
  const leftovers = [];
  /** @type {string[]} */
  const copies = [];
  const agents = connectedAgents(places);

  // Looks at every agent, in case the record is missing.
  for (const [id, agent] of Object.entries(AGENTS)) {
    try {
      const copy = changeSettings(places.settings(id), (text) => {
        const server = agent.read(text);
        const ours = server && pointsAtKnownServer(places, server);
        return ours ? agent.remove(text) : text;
      });
      if (copy) copies.push(copy);
    } catch (/** @type {any} */ error) {
      if (!(error instanceof FormError)) throw error;
      if (agents.length && !agents.includes(id)) continue;
      leftovers.push(`${error.message} If "form" is listed in ${places.settings(id)}, remove it there.`);
    }
  }
  if (agents.includes(OTHER)) leftovers.push("Remove Form from your agent's list of MCP servers. Setup didn't add it, so it can't take it out.");

  for (const folder of Object.values(places.skills)) {
    for (const name of Object.keys(SKILLS)) if (isOurSkill(places, folder, name)) removeFilesystemLink(join(folder, name));
  }
  if (places.platform === 'win32') {
    const registration = readRegistration();
    if (registration.kind === 'found' && isOurChromeManifest(places, registration.path)) {
      if (!removeRegistration()) leftovers.push("Chrome's Form registration couldn't be removed. Remove it in Registry Editor from HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.form.host.");
    } else if (registration.kind === 'error') {
      leftovers.push("Form couldn't check Chrome's registration. Remove Form from HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.form.host if it is there.");
    }
  }
  if (readText(places.manifest)?.includes(EXTENSION_ID)) rmSync(places.manifest);
  rmSync(places.wrapper, { force: true });
  rmSync(places.record, { force: true });
  try {
    rmdirSync(places.formFolder);
  } catch {
    // Memory is still in there, or the folder was never made.
  }
  return { copies, leftovers };
}

/** @param {Places} places */
function installedChrome(places) {
  const chrome = places.chrome.find((path) => existsSync(path));
  if (!chrome) throw new FormError('no_chrome', `${chromeMissingMessage(places.platform)} Download it from https://www.google.com/chrome, then run ${command} extension.`);
  return chrome;
}

/** Opens the Extension's page in the Chrome Web Store. Chrome only lets a person, or an agent using the screen, add it. @param {Places} places @param {string} id */
export async function openStorePage(places, id) {
  const url = `https://chromewebstore.google.com/detail/${id}`;
  return { url, opened: await launchChrome(installedChrome(places), url, { platform: places.platform }) };
}

/** Opens Chrome's extensions page and copies the folder to load there, for a copy that isn't from the store. @param {Places} places */
export async function openExtensionsPage(places) {
  const chrome = installedChrome(places);
  const folder = join(root, 'extension');
  const copied = copyText(folder, { platform: places.platform });
  const opened = await launchChrome(chrome, 'chrome://extensions', { platform: places.platform });
  return { folder, copied, opened };
}
