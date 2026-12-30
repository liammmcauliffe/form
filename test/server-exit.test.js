/**
 * When the agent's app goes away, the MCP server finishes what's under way and then ends. A stand-in
 * for the host decides when each command is answered, so no browser is needed.
 */
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeLine, lineDecoder } from '../src/shared/framing.js';
import { socketPath } from '../src/shared/paths.js';

const serverFile = fileURLToPath(new URL('../src/mcp/server.js', import.meta.url));
/** Far longer than ending takes. Without its own way out, the server stays until Chrome closes. */
const LIMIT_MS = 15_000;
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @type {string} */
let home;
/** @type {import('node:net').Server} */
let host;
/** The commands that reached the host. @type {string[]} */
let asked;
/** What the host does with a command. @type {(method: string, reply: () => void, socket: import('node:net').Socket) => any} */
let onCommand;
/** @type {import('node:child_process').ChildProcessWithoutNullStreams} */
let server;
/** Every reply the app was sent, by the number of its command. @type {Map<number, any>} */
let replies;

beforeEach(async () => {
  // Socket paths have a short length limit, so this can't live in the default temp folder.
  home = mkdtempSync('/tmp/form-test-');
  asked = [];
  onCommand = (_method, reply) => reply();
  host = createServer((socket) => {
    socket.on('error', () => {});
    socket.on('data', lineDecoder(({ id, method }) => {
      asked.push(method);
      onCommand(method, () => socket.write(encodeLine({ id, result: { id: 'one' } })), socket);
    }));
  });
  await new Promise((resolve) => host.listen(socketPath(home), () => resolve(undefined)));

  server = spawn(process.execPath, [serverFile], { env: { ...process.env, FORM_HOME: home, FORM_RELAYS: 'none' } });
  replies = new Map();
  server.stdout.on('data', lineDecoder((message) => replies.set(message.id, message)));
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-app', version: '1' } } });
  send({ method: 'notifications/initialized' });
  await until(() => replies.has(1));
});

afterEach(() => {
  server.kill('SIGKILL');
  host.close();
  rmSync(home, { recursive: true, force: true });
});

const send = (/** @type {object} */ message) => server.stdin.write(encodeLine({ jsonrpc: '2.0', ...message }));
const call = (/** @type {number} */ id, /** @type {string} */ name, args = {}) => send({ id, method: 'tools/call', params: { name, arguments: args } });
/** Asks the host for two things, one after the other: the Handoff, then a Problem Report. */
const setAside = () => call(2, 'set_aside', { tab: 1, reason: 'other', note: 'Look at it', employer: 'Acme', job: 'Editor' });

/** @param {() => boolean} isSo */
async function until(isSo) {
  for (const deadline = Date.now() + LIMIT_MS; !isSo(); await wait(10)) assert.ok(Date.now() < deadline, `Waited too long for ${isSo}`);
}

async function ends() {
  if (server.exitCode === null) await Promise.race([once(server, 'exit'), wait(LIMIT_MS)]);
  assert.equal(server.exitCode, 0, 'the server is still running, or it crashed');
}

test('the server ends with its app, even while Chrome stays connected', async () => {
  call(2, 'form_status');
  await until(() => replies.has(2));
  assert.deepEqual(asked, ['extension.ping']);
  server.stdin.end();
  await ends();
});

test('a tool with several steps finishes them all before the server ends', async () => {
  onCommand = async (method, reply) => {
    if (method === 'handoff.set_aside') server.stdin.end();
    await wait(500);
    reply();
  };
  setAside();
  await ends();
  assert.deepEqual(asked, ['handoff.set_aside', 'report.save']);
  assert.ok(replies.get(2)?.result, 'an app that still listens gets its answer');
});

test('a reply nobody can read does not cut off another tool', async () => {
  onCommand = async (method, reply) => {
    if (method === 'handoff.set_aside') await wait(500);
    reply();
  };
  setAside();
  await until(() => asked.length === 1);
  // As when the app crashes: nothing can be written to it any more.
  server.stdout.destroy();
  call(3, 'form_status');
  server.stdin.end();
  await ends();
  assert.deepEqual(asked, ['handoff.set_aside', 'extension.ping', 'report.save']);
});

test('a tool connects again if the host drops out just as the app goes', async () => {
  onCommand = (method, reply, socket) => {
    reply();
    if (method !== 'handoff.set_aside') return;
    server.stdin.end();
    socket.end();
  };
  setAside();
  await ends();
  assert.deepEqual(asked, ['handoff.set_aside', 'report.save']);
});
