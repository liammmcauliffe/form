/** What setup adds to the Mac, and how uninstall takes it out again. */
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, rmdirSync, rmSync, statSync,
  symlinkSync, unlinkSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { EXTENSION_ID, HOST_NAME } from '../shared/paths.js';
import { readJson, readText, root, serverFile, SKILLS, stableNode, writeWhole } from './places.js';
import { addServer, readServer, removeServer } from './settings.js';

/** @typedef {import('./places.js').Places} Places */

/** The folders Form has been set up from: this one, and the one used last time. @param {Places} places */
function knownFolders(places) {
  const recorded = readJson(places.record)?.root;
  return typeof recorded === 'string' ? [root, recorded] : [root];
}

/** @param {string} path @returns {string | null} where the link leads, '' if it isn't a link, null if nothing's there */
function linkTarget(path) {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : '';
  } catch (/** @type {any} */ error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** @param {Places} places @param {string} name */
function isOurSkill(places, name) {
  const link = linkTarget(join(places.skills, name));
  return Boolean(link) && knownFolders(places).some((folder) => link === join(folder, SKILLS[name]));
}

/** Whether the things called "form" on this Mac were put there by Form. @param {Places} places */
function ownership(places) {
  const folders = knownFolders(places);
  const settings = readText(places.settings);
  const server = settings === null ? null : readServer(settings);
  const manifest = readText(places.manifest);
  return {
    server: server && folders.some((folder) => server.args.includes(serverFile(folder))),
    /** The first skill with one of Form's names that isn't Form's. */
    otherSkill: Object.keys(SKILLS).find((name) => linkTarget(join(places.skills, name)) !== null && !isOurSkill(places, name)),
    manifest: manifest === null ? null : manifest.includes(EXTENSION_ID),
  };
}

/** Stops before anything changes if setup would replace something that isn't Form's. @param {Places} places */
export function refuseConflicts(places) {
  const ours = ownership(places);
  if (ours.server === false) {
    throw new FormError('name_taken', 'ChatGPT already has a different tool called "form". Remove or rename it in ChatGPT under Settings > MCP servers, then run setup again.');
  }
  if (ours.otherSkill) {
    throw new FormError('name_taken', `You already have a different skill called "${ours.otherSkill}". Move it out of ${places.skills}, then run setup again.`);
  }
  if (ours.manifest === false) {
    throw new FormError('name_taken', `Another program is using Form's place in Chrome. Move this file somewhere else, then run setup again: ${places.manifest}`);
  }
}

/** Installs the packages Form needs, if any are missing or out of date. @returns {boolean} whether it had to */
export function installPackages() {
  const wanted = readJson(join(root, 'package.json')).dependencies;
  const locked = readJson(join(root, 'package-lock.json')).packages;
  const current = Object.keys(wanted).every((name) => {
    const installed = readJson(join(root, 'node_modules', name, 'package.json'));
    return installed?.version === locked[`node_modules/${name}`].version;
  });
  if (current) return false;

  const args = ['install', '--no-audit', '--no-fund', '--loglevel=error'];
  // Leaves out testing tools, unless this copy is already used for development.
  if (!existsSync(join(root, 'node_modules/typescript'))) args.push('--omit=dev');
  const npm = process.env.npm_execpath;
  const result = npm?.endsWith('.js')
    ? spawnSync(process.execPath, [npm, ...args], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })
    : spawnSync('npm', args, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  if (result.status !== 0) {
    throw new FormError('packages_failed', "Form's packages couldn't be downloaded. Check your internet connection, then run setup again.");
  }
  return true;
}

/** @param {string} text */
const quote = (text) => `'${text.replaceAll("'", `'\\''`)}'`;

/** @param {Places} places @param {string} node */
const wrapperText = (places, node) => `#!/bin/sh
# Chrome runs this to start Form's connector. Setup writes it, so don't edit it.
if [ -z "$FORM_HOME" ]; then FORM_HOME=${quote(places.formFolder)}; fi
export FORM_HOME
exec ${quote(node)} ${quote(join(root, 'src/host/main.js'))}
`;

/** @param {Places} places */
export const manifestFor = (places) => ({
  name: HOST_NAME,
  description: 'Connects the Form extension to ChatGPT.',
  path: places.wrapper,
  type: 'stdio',
  allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
});

/** @param {Places} places */
export function connectChrome(places) {
  mkdirSync(places.formFolder, { recursive: true, mode: 0o700 });
  chmodSync(places.formFolder, 0o700);
  writeWhole(places.wrapper, wrapperText(places, stableNode()), 0o700);
  mkdirSync(dirname(places.manifest), { recursive: true });
  writeWhole(places.manifest, `${JSON.stringify(manifestFor(places), null, 2)}\n`, 0o644);
}

/**
 * Changes ChatGPT's settings file, keeping a copy of the old one beside it.
 * @param {Places} places
 * @param {(text: string) => string} change
 * @returns {string | null} the copy's path, if one was needed
 */
function changeSettings(places, change) {
  for (;;) {
    const before = readText(places.settings);
    const after = change(before ?? '');
    if (after === (before ?? '')) return null;
    if (before === null) {
      mkdirSync(dirname(places.settings), { recursive: true, mode: 0o700 });
      writeWhole(places.settings, after, 0o600);
      return null;
    }
    if (after === '' && !linkTarget(places.settings)) {
      // Form's entry was all it held.
      rmSync(places.settings);
      return null;
    }
    // The settings file may be a link, for example into a dotfiles folder.
    const file = realpathSync(places.settings);
    const copy = `${places.settings}.before-form-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`;
    copyFileSync(file, copy);
    chmodSync(copy, 0o600);
    // ChatGPT may have saved a change in the meantime. If so, start over from that.
    if (readText(file) !== before) {
      rmSync(copy);
      continue;
    }
    writeWhole(file, after, statSync(file).mode & 0o777);
    return copy;
  }
}

/** @param {Places} places */
export const connectChatGPT = (places) =>
  changeSettings(places, (text) => addServer(text, { command: stableNode(), args: [serverFile(root)] }));

/** Links to the skills in this folder, so updating Form updates them too. @param {Places} places */
export function installSkills(places) {
  mkdirSync(places.skills, { recursive: true });
  for (const [name, source] of Object.entries(SKILLS)) {
    const path = join(places.skills, name);
    const target = join(root, source);
    const current = linkTarget(path);
    if (current === target) continue;
    if (current !== null) unlinkSync(path);
    symlinkSync(target, path);
  }
}

/** Remembers which folder Form was set up from. @param {Places} places */
export const saveRecord = (places) => writeWhole(places.record, `${JSON.stringify({ root }, null, 2)}\n`, 0o600);

/** Takes out everything setup added and nothing else. @param {Places} places */
export function removeEverything(places) {
  /** @type {string[]} */
  const leftovers = [];
  let copy = null;

  const folders = knownFolders(places);
  try {
    copy = changeSettings(places, (text) => {
      const server = readServer(text);
      const ours = server && folders.some((folder) => server.args.includes(serverFile(folder)));
      return ours ? removeServer(text) : text;
    });
  } catch (/** @type {any} */ error) {
    if (!(error instanceof FormError)) throw error;
    leftovers.push(`${error.message} If "form" is listed in ChatGPT under Settings > MCP servers, remove it there.`);
  }

  for (const name of Object.keys(SKILLS)) if (isOurSkill(places, name)) unlinkSync(join(places.skills, name));
  if (readText(places.manifest)?.includes(EXTENSION_ID)) rmSync(places.manifest);
  rmSync(places.wrapper, { force: true });
  rmSync(places.record, { force: true });
  try {
    rmdirSync(places.formFolder);
  } catch {
    // Memory is still in there, or the folder was never made.
  }
  return { copy, leftovers };
}
