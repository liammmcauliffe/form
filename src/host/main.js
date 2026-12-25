/**
 * Form's native messaging host. Chrome starts it for the Extension; it opens the
 * local socket that the MCP server connects to and passes requests between them.
 */
import { createServer, connect } from 'node:net';
import { chmodSync, rmSync } from 'node:fs';
import { Peer, FormError } from '../../extension/shared/peer.js';
import { ensureFormHome, socketPath } from '../shared/paths.js';
import { encodeLine, encodeNative, lineDecoder, nativeDecoder } from '../shared/framing.js';
import { forBot } from './for-bot.js';
import { hostMethods } from './methods/index.js';

ensureFormHome();
const path = socketPath();
let ownsSocket = false;

const extension = new Peer(
  (message) => process.stdout.write(encodeNative(message)),
  (method, params) => {
    const handler = hostMethods[method];
    if (!handler) throw new FormError('unknown_method', `Form has no "${method}".`);
    return handler(params, { from: 'extension', extension: askExtension });
  },
);

/** Longer than any command should take, and shorter than the MCP server waits. */
const COMMAND_MS = 150_000;

/** @param {string} method @param {any} [params] */
function askExtension(method, params) {
  return extension.request(method, params, COMMAND_MS);
}

function shutDown() {
  if (ownsSocket) rmSync(path, { force: true });
  process.exit(0);
}

const readChrome = nativeDecoder((message) => void extension.receive(message));
process.stdin.on('data', (/** @type {any} */ chunk) => readChrome(chunk));
process.stdin.on('end', shutDown);
process.stdout.on('error', shutDown);
process.on('SIGTERM', shutDown);
process.on('SIGINT', shutDown);

const server = createServer((socket) => {
  const bot = new Peer(
    (message) => socket.write(encodeLine(message)),
    (method, params) =>
      forBot(() => {
        const handler = Object.hasOwn(hostMethods, method) ? hostMethods[method] : undefined;
        if (handler) return handler(params, { from: 'bot', extension: askExtension });
        // Internal commands carry things the Bot must not reach, such as passwords.
        if (method.startsWith('internal.')) {
          throw new FormError('not_allowed', 'That command is not available to the Bot.');
        }
        return askExtension(method, params);
      }),
  );
  const decode = lineDecoder((message) => void bot.receive(message));
  socket.on('data', (/** @type {any} */ chunk) => {
    try {
      decode(chunk);
    } catch {
      socket.destroy();
    }
  });
  socket.on('error', () => socket.destroy());
});

/** @returns {Promise<boolean>} whether another host is already answering */
function anotherHostIsRunning() {
  return new Promise((resolve) => {
    const probe = connect(path);
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => resolve(false));
  });
}

// An earlier host may take a moment to exit after Chrome restarts.
const deadline = Date.now() + 3000;
while (await anotherHostIsRunning()) {
  if (Date.now() > deadline) {
    await extension
      .request('host.conflict', {}, 1000)
      .catch(() => {});
    process.exit(1);
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
}
rmSync(path, { force: true });
server.listen(path, () => {
  ownsSocket = true;
  chmodSync(path, 0o600);
  void extension.request('host.ready', {}, 5000).catch(() => {});
});
