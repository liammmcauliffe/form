/** Looks at each connection Form needs and says how to fix the ones that are broken. */
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Peer } from '../../extension/shared/peer.js';
import { encodeLine, encodeNative, lineDecoder, nativeDecoder } from '../shared/framing.js';
import { readJson, readText, root, serverFile, SKILLS } from './places.js';
import { readServer } from './settings.js';
import { manifestFor } from './steps.js';

/**
 * @typedef {import('./places.js').Places} Places
 * @typedef {{ok: true, says: string} | {ok: false, says: string, fix: string}} Result
 */

export const OLDEST_NODE = 20;

/** @param {string} says @returns {Result} */
const pass = (says) => ({ ok: true, says });
/** @param {string} says @param {string} fix @returns {Result} */
const fail = (says, fix) => ({ ok: false, says, fix });

const setUpAgain = `In Terminal, run: cd ${JSON.stringify(root)} && npm run setup`;
const noAnswer = () => {
  throw new Error('No requests expected.');
};

/**
 * Starts a program the way an app opened from the Dock would, with no PATH, and
 * waits for it to answer one question.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {Record<string, string>} env
 * @param {(child: import('node:child_process').ChildProcessWithoutNullStreams) => Promise<any>} ask
 * @returns {Promise<boolean>}
 */
async function answers(command, args, env, ask) {
  const child = spawn(command, args, { env: { PATH: '', ...env } });
  child.stdin.on('error', () => {});
  child.stderr.resume();
  const stopped = new Promise((resolve) => {
    child.once('error', () => resolve(false));
    child.once('close', () => resolve(false));
  });
  try {
    return await Promise.race([stopped, ask(child).then(() => true, () => false)]);
  } finally {
    child.kill();
    await stopped;
  }
}

/** @returns {Result} */
function checkNode() {
  const version = process.versions.node;
  return Number(version.split('.')[0]) >= OLDEST_NODE
    ? pass(`Node ${version} is new enough.`)
    : fail(`Node ${version} is too old for Form.`, `Install Node ${OLDEST_NODE} or later from https://nodejs.org, then run setup again.`);
}

/** @param {Places} places @returns {Result} */
function checkFolder(places) {
  const recorded = readJson(places.record)?.root;
  if (!recorded) return fail("Form hasn't been set up on this Mac yet.", setUpAgain);
  return recorded === root
    ? pass("Form's folder is where setup left it.")
    : fail(`Form was set up from a different folder: ${recorded}`, setUpAgain);
}

/** @param {string[]} paths @param {string} name @param {string} address @returns {Result} */
const checkApp = (paths, name, address) =>
  paths.some((path) => existsSync(path))
    ? pass(`${name} is installed.`)
    : fail(`${name} isn't in your Applications folder.`, `Download it from ${address}`);

/** @param {Places} places @returns {Result} */
function checkManifest(places) {
  return isDeepStrictEqual(readJson(places.manifest), manifestFor(places))
    ? pass('Chrome knows where to find Form.')
    : fail("Chrome doesn't know where to find Form.", setUpAgain);
}

/** @param {Places} places @returns {Promise<Result>} */
async function checkWrapper(places) {
  // A separate folder, so this never gets in the way of the copy Chrome is running.
  const folder = mkdtempSync('/tmp/form-check-');
  try {
    const works = await answers(places.wrapper, [], { FORM_HOME: folder }, (child) => {
      const peer = new Peer((message) => child.stdin.write(encodeNative(message)), () => true);
      child.stdout.on('data', nativeDecoder((message) => void peer.receive(message)));
      child.once('close', () => peer.close(new Error('The connector stopped.')));
      return peer.request('host.ping', {}, 10_000);
    });
    return works ? pass("Form's connector starts.") : fail("Form's connector doesn't start.", setUpAgain);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** @param {Places} places @returns {Promise<Result>} */
async function checkSettings(places) {
  let server;
  try {
    server = readServer(readText(places.settings) ?? '');
  } catch (/** @type {any} */ error) {
    return fail(error.message, `Correct it in ${places.settings}, or add Form in ChatGPT under Settings > MCP servers.`);
  }
  if (!server) return fail("ChatGPT doesn't know about Form.", setUpAgain);
  if (!isDeepStrictEqual(server.args, [serverFile(root)])) {
    return fail("ChatGPT's settings point to a different copy of Form.", setUpAgain);
  }
  if (!server.enabled) {
    return fail("Form is turned off in ChatGPT's settings.", 'In ChatGPT, open Settings > MCP servers and turn on "form".');
  }
  const starts = await answers(server.command, server.args, { FORM_HOME: places.formFolder }, (child) => {
    child.stdin.write(encodeLine({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'form-check', version: '1' } },
    }));
    return new Promise((resolve, reject) => {
      child.stdout.on('data', lineDecoder(resolve));
      setTimeout(reject, 10_000).unref();
    });
  });
  return starts ? pass('ChatGPT can start Form.') : fail("ChatGPT has Form in its settings, but Form doesn't start.", setUpAgain);
}

/** @param {Places} places @returns {Result} */
function checkSkills(places) {
  const skills = Object.entries(SKILLS).map(([name, source]) => ({ installed: join(places.skills, name), source: join(root, source) }));
  if (!skills.every(({ installed }) => existsSync(join(installed, 'SKILL.md')))) return fail("ChatGPT doesn't have the Form Skills.", setUpAgain);
  const same = skills.every(({ installed, source }) => realpathSync(installed) === source
    || readFileSync(join(installed, 'SKILL.md'), 'utf8') === readText(join(source, 'SKILL.md')));
  return same ? pass('The Form Skills are installed and up to date.') : fail('The Form Skills are out of date.', setUpAgain);
}

/** @returns {Promise<boolean>} */
const chromeIsOpen = () =>
  new Promise((resolve) => {
    execFile('/usr/bin/pgrep', ['-x', 'Google Chrome'], (error) => resolve(!error));
  });

/** @param {Places} places @returns {Promise<Result>} */
async function checkExtension(places) {
  const socket = connect(places.socket);
  try {
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.on('error', reject);
    });
    const peer = new Peer((message) => socket.write(encodeLine(message)), noAnswer);
    socket.on('data', lineDecoder((message) => void peer.receive(message)));
    await peer.request('extension.ping', {}, 5000);
    return pass('The Form extension is connected.');
  } catch {
    return (await chromeIsOpen())
      ? fail(
          "The Form extension isn't connected.",
          `Open chrome://extensions and turn Form on. If it isn't listed, choose Load unpacked and pick ${join(root, 'extension')}`,
        )
      : fail("Chrome is closed, so the Form extension can't connect.", 'Open Google Chrome, then run the check again.');
  } finally {
    socket.destroy();
  }
}

/** Runs every check in the order the Applicant should fix them. @param {Places} places @returns {AsyncGenerator<Result>} */
export async function* runChecks(places) {
  yield checkNode();
  yield checkFolder(places);
  yield checkApp(places.chrome, 'Google Chrome', 'https://www.google.com/chrome');
  yield checkManifest(places);
  yield await checkWrapper(places);
  yield checkApp(places.chatgpt, 'The ChatGPT app', 'https://chatgpt.com/download');
  yield await checkSettings(places);
  yield checkSkills(places);
  yield await checkExtension(places);
}
