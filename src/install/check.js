/** Looks at each connection Form needs and says how to fix the ones that are broken. */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Peer } from '../../extension/shared/peer.js';
import { chromeIsRunning } from '../shared/chrome.js';
import { encodeLine, encodeNative, lineDecoder, nativeDecoder } from '../shared/framing.js';
import { AGENTS, agentName, OTHER } from './agents.js';
import { command, readJson, readText, root, serverFile, SKILLS } from './places.js';
import {
  checkEnvironment, chromeMissingMessage, commandInvocation, nodeOnPath, readChromeRegistration, samePath,
} from './platform.js';
import { connectedAgents, manifestFor, skillFolders } from './steps.js';

/**
 * @typedef {import('./places.js').Places} Places
 * @typedef {{ok: true, says: string} | {ok: false, says: string, fix: string}} Result
 */

export const OLDEST_NODE = 20;

/** @param {string} says @returns {Result} */
const pass = (says) => ({ ok: true, says });
/** @param {string} says @param {string} fix @returns {Result} */
const fail = (says, fix) => ({ ok: false, says, fix });

/** @param {Places} places @param {string} [id] */
const setUpAgain = (places, id) => {
  const agent = id === 'chatgpt' && places.platform !== 'darwin' ? 'codex' : id;
  return `${places.platform === 'darwin' ? 'In Terminal' : 'In a terminal'}, run: ${command} setup${agent ? ` --agent ${agent}` : ''}`;
};
const noAnswer = () => {
  throw new Error('No requests expected.');
};

/**
 * Starts a program the way an app opened from the Dock would, with no PATH, and
 * waits for it to answer one question.
 *
 * @param {string} platform
 * @param {string} command
 * @param {string[]} args
 * @param {Record<string, string>} env
 * @param {(child: import('node:child_process').ChildProcessWithoutNullStreams) => Promise<any>} ask
 * @returns {Promise<boolean>}
 */
async function answers(platform, command, args, env, ask) {
  const childEnv = checkEnvironment(platform, env);
  const invocation = commandInvocation(command, args, { platform, env: childEnv });
  const child = spawn(invocation.command, invocation.args, {
    env: childEnv,
    windowsHide: platform === 'win32',
    windowsVerbatimArguments: invocation.windowsVerbatimArguments,
  });
  child.stdin.on('error', () => {});
  child.stderr.resume();
  const stopped = new Promise((resolve) => {
    child.once('error', () => resolve(false));
    child.once('close', () => resolve(false));
  });
  try {
    return await Promise.race([stopped, ask(child).then(() => true, () => false)]);
  } finally {
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
    child.kill();
    await stopped;
  }
}

/**
 * @param {string} [platform]
 * @param {import('./platform.js').Runner} [run]
 * @returns {Result}
 */
export function checkNode(platform = process.platform, run) {
  const version = process.versions.node;
  if (Number(version.split('.')[0]) < OLDEST_NODE) {
    return fail(`Node ${version} is too old for Form.`, `Install Node ${OLDEST_NODE} or later from https://nodejs.org, then run setup again.`);
  }
  if (platform === 'win32') {
    const onPath = nodeOnPath({ run });
    if (!onPath.ok) {
      return fail("Node isn't available on PATH.", `Install Node ${OLDEST_NODE} or later from https://nodejs.org, then run setup again.`);
    }
    if (Number(onPath.version.split('.')[0]) < OLDEST_NODE) {
      return fail(`Node ${onPath.version} on PATH is too old for Form.`, `Install Node ${OLDEST_NODE} or later from https://nodejs.org, then run setup again.`);
    }
  }
  return pass(`Node ${version} is new enough.`);
}

/** @param {Places} places @returns {Result} */
function checkFolder(places) {
  const recorded = readJson(places.record)?.root;
  if (!recorded) return fail(`Form hasn't been set up on ${places.platform === 'darwin' ? 'this Mac' : 'this computer'} yet.`, setUpAgain(places));
  return recorded === root
    ? pass("Form's folder is where setup left it.")
    : fail(`Form was set up from a different folder: ${recorded}`, setUpAgain(places));
}

/** @param {string[]} paths @param {string} name @param {string} address @returns {Result} */
const checkApp = (paths, name, address) =>
  paths.some((path) => existsSync(path))
    ? pass(`${name} is installed.`)
    : fail(`${name} isn't in your Applications folder.`, `Download it from ${address}`);

/** @param {Places} places @returns {Result} */
const checkChrome = (places) => places.chrome.some((path) => existsSync(path))
  ? pass('Google Chrome is installed.')
  : fail(chromeMissingMessage(places.platform), 'Download it from https://www.google.com/chrome');

/** @param {Places} places @returns {Result} */
function checkManifest(places) {
  // The description is only for people, so an older one still works.
  const { description, ...wanted } = manifestFor(places);
  const { description: _, ...found } = readJson(places.manifest) ?? {};
  if (!isDeepStrictEqual(found, wanted)) return fail("Chrome doesn't know where to find Form.", setUpAgain(places));
  if (places.platform === 'win32') {
    const registration = readChromeRegistration();
    if (registration.kind !== 'found' || !samePath(registration.path, places.manifest, places.platform)) {
      return fail(
        registration.kind === 'error' ? "Form couldn't check Chrome's registration." : "Chrome doesn't know where to find Form.",
        setUpAgain(places),
      );
    }
  }
  return pass('Chrome knows where to find Form.');
}

/** @param {Places} places @returns {Promise<Result>} */
async function checkWrapper(places) {
  // A separate folder, so this never gets in the way of the copy Chrome is running.
  const folder = mkdtempSync(join(places.platform === 'win32' ? tmpdir() : '/tmp', 'form-check-'));
  try {
    const works = await answers(places.platform, places.wrapper, [], { FORM_HOME: folder }, (child) => {
      const peer = new Peer((message) => child.stdin.write(encodeNative(message)), () => true);
      child.stdout.on('data', nativeDecoder((message) => void peer.receive(message)));
      child.once('close', () => peer.close(new Error('The connector stopped.')));
      return peer.request('host.ping', {}, 10_000);
    });
    return works ? pass("Form's connector starts.") : fail("Form's connector doesn't start.", setUpAgain(places));
  } finally {
    // Windows can hold on to the folder for a moment after the connector stops.
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** @param {Places} places @param {string} id @returns {Promise<Result>} */
async function checkSettings(places, id) {
  const agent = AGENTS[id];
  const settings = places.settings(id);
  let server;
  try {
    server = agent.read(readText(settings) ?? '');
  } catch (/** @type {any} */ error) {
    return fail(error.message, `Correct it in ${settings}, or add Form there yourself.`);
  }
  const name = agentName(id, places.platform);
  if (!server) return fail(`${name} doesn't know about Form.`, setUpAgain(places, id));
  if (server.args.length !== 1 || !samePath(server.args[0], serverFile(root), places.platform)) {
    return fail(`${name}'s settings point to a different copy of Form.`, setUpAgain(places));
  }
  if (!server.enabled) {
    return fail(`Form is turned off in ${name}'s settings.`, `Turn on "form" in ${name}'s list of MCP servers.`);
  }
  const starts = await answers(places.platform, server.command, server.args, { FORM_HOME: places.formFolder }, (child) => {
    child.stdin.write(encodeLine({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'form-check', version: '1' } },
    }));
    return new Promise((resolve, reject) => {
      const decode = lineDecoder((reply) => {
        if (reply?.id !== 1) return;
        if (reply.jsonrpc === '2.0' && reply.result?.protocolVersion && reply.result.serverInfo && !reply.error) resolve(reply.result);
        else reject(new Error('Initialization failed'));
      });
      child.stdout.on('data', (chunk) => {
        try { decode(chunk); } catch (error) { reject(error); }
      });
      setTimeout(reject, 10_000).unref();
    });
  });
  return starts ? pass(`${name} can start Form.`) : fail(`${name} has Form in its settings, but Form doesn't start.`, setUpAgain(places));
}

/** @param {Places} places @param {string[]} agents @returns {Result} */
function checkSkills(places, agents) {
  const skills = skillFolders(places, agents).flatMap((folder) =>
    Object.entries(SKILLS).map(([name, source]) => ({ installed: join(folder, name), source: join(root, source) })));
  if (!skills.every(({ installed }) => existsSync(join(installed, 'SKILL.md')))) return fail("Your agent doesn't have the Form Skills.", setUpAgain(places));
  const same = skills.every(({ installed, source }) => samePath(realpathSync(installed), source, places.platform)
    || readFileSync(join(installed, 'SKILL.md'), 'utf8') === readText(join(source, 'SKILL.md')));
  return same ? pass('The Form Skills are installed and up to date.') : fail('The Form Skills are out of date.', setUpAgain(places));
}

/** @param {Places} places @returns {Promise<Result>} */
export async function checkExtension(places) {
  const socket = connect(places.socket);
  try {
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.on('error', reject);
    });
    const peer = new Peer((message) => socket.write(encodeLine(message)), noAnswer);
    socket.on('data', lineDecoder((message) => void peer.receive(message)));
    const { older } = await peer.request('extension.ping', {}, 5000);
    if (older) return pass('The Form extension is connected. This version uses the toolbar list. Chrome updates Store copies automatically.');
    return pass('The Form extension is connected.');
  } catch {
    return (await chromeIsRunning())
      ? fail(
          "The Form extension isn't connected.",
          `Open chrome://extensions and turn Form on. If it isn't listed, run: ${command} extension`,
        )
      : fail("Chrome is closed, so the Form extension can't connect.", 'Open Google Chrome, then run the check again.');
  } finally {
    socket.destroy();
  }
}

/** Runs every check in the order the Applicant should fix them. @param {Places} places @returns {AsyncGenerator<Result>} */
export async function* runChecks(places) {
  yield checkNode(places.platform);
  yield checkFolder(places);
  yield checkChrome(places);
  yield checkManifest(places);
  yield await checkWrapper(places);
  const agents = connectedAgents(places);
  if (places.platform === 'darwin' && agents.includes('chatgpt')) yield checkApp(places.chatgpt, 'The ChatGPT app', 'https://chatgpt.com/download');
  for (const id of agents) if (id !== OTHER) yield await checkSettings(places, id);
  if (agents.length) yield checkSkills(places, agents);
  yield await checkExtension(places);
}
