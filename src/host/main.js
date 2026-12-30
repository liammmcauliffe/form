/**
 * Form's native messaging host. Chrome starts it for the Extension; it opens the
 * local connection that the MCP server uses and passes requests between them.
 */
import { createServer, connect } from 'node:net';
import { chmodSync, closeSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { Peer, FormError } from '../../extension/shared/peer.js';
import { noteChromeIsBack, noteChromeLeft } from '../shared/chrome-left.js';
import { ensureFormHome, socketPath } from '../shared/paths.js';
import { encodeLine, encodeNative, lineDecoder, nativeDecoder } from '../shared/framing.js';
import { noteOlderExtension } from '../shared/older-extension.js';
import { forBot } from './for-bot.js';
import { adaptOlderExtension, meetExtension } from './older-extension.js';
import { hostMethods } from './methods/index.js';

ensureFormHome();
const path = socketPath();
const WINDOWS = process.platform === 'win32';
const startupLock = `${path}.lock`;
let ownsSocket = false;
/** @type {import('node:net').Server | null} */
let server = null;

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
const askDirectly = (method, params) => extension.request(method, params, COMMAND_MS);
/** @type {Promise<typeof askDirectly> | undefined} */
let way;

/** @param {string} method @param {any} [params] */
async function askExtension(method, params) {
  return (await (way ?? askDirectly))(method, params);
}

function shutDown() {
  // Before letting go of the address, so it can't outlast the next host's note that Chrome is back.
  if (ownsSocket) noteChromeLeft();
  if (ownsSocket && !WINDOWS) rmSync(path, { force: true });
  process.exit(0);
}

const readChrome = nativeDecoder((message) => void extension.receive(message));
process.stdin.on('data', (/** @type {any} */ chunk) => readChrome(chunk));
process.stdin.on('end', shutDown);
process.stdout.on('error', shutDown);
process.on('SIGTERM', shutDown);
process.on('SIGINT', shutDown);

function createHostServer() {
  const next = createServer((socket) => {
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

  return next;
}

/** @returns {Promise<import('node:net').Server>} */
function listenOnce() {
  const candidate = createHostServer();
  return new Promise((resolve, reject) => {
    const failed = (/** @type {Error} */ error) => {
      candidate.off('listening', listening);
      reject(error);
    };
    const listening = () => {
      candidate.off('error', failed);
      candidate.on('error', shutDown);
      resolve(candidate);
    };
    candidate.once('error', failed);
    candidate.once('listening', listening);
    candidate.listen(path);
  });
}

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

/** @returns {boolean} */
function startupLockIsStale() {
  try {
    const info = statSync(startupLock);
    if (Date.now() - info.mtimeMs > 10_000) return true;
    const pid = Number(readFileSync(startupLock, 'utf8').trim());
    if (Number.isSafeInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        return false;
      } catch (/** @type {any} */ error) {
        return error.code === 'ESRCH';
      }
    }
    return false;
  } catch (/** @type {any} */ error) {
    return error.code !== 'ENOENT';
  }
}

/** @returns {boolean} */
function acquireStartupLock() {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const file = openSync(startupLock, 'wx', 0o600);
      try {
        writeFileSync(file, String(process.pid));
      } finally {
        closeSync(file);
      }
      return true;
    } catch (/** @type {any} */ error) {
      if (error.code !== 'EEXIST') throw error;
      if (!startupLockIsStale()) return false;
      rmSync(startupLock, { force: true });
    }
  }
  return false;
}

/** @param {unknown} error */
function pipeAlreadyExists(error) {
  const code = /** @type {any} */ (error)?.code;
  return code === 'EADDRINUSE' || code === 'EACCES' || code === 'EPERM' || code === 'EBUSY';
}

/** @returns {Promise<never>} */
async function conflict() {
  await extension.request('host.conflict', {}, 1000).catch(() => {});
  process.exit(1);
}

// An earlier host may take a moment to exit after Chrome restarts. Never remove
// the path before trying to listen: that can unlink another host's live socket.
const deadline = Date.now() + 3000;
for (;;) {
  const locked = WINDOWS ? false : acquireStartupLock();
  if (!WINDOWS && !locked) {
    if (Date.now() >= deadline) await conflict();
    await new Promise((resolve) => setTimeout(resolve, 50));
    continue;
  }

  try {
    server = await listenOnce();
  } catch (/** @type {any} */ error) {
    const alreadyUsed = WINDOWS ? pipeAlreadyExists(error) : error?.code === 'EADDRINUSE';
    if (!alreadyUsed) throw error;
    if (await anotherHostIsRunning()) {
      // A live host owns the address. Wait for it to finish exiting or conflict.
    } else if (!WINDOWS) {
      // The socket file is stale; the lock keeps other hosts from binding while
      // it is removed and replaced.
      rmSync(path, { force: true });
      try {
        server = await listenOnce();
      } catch (/** @type {any} */ retryError) {
        if (retryError?.code !== 'EADDRINUSE' || !(await anotherHostIsRunning())) throw retryError;
      }
    }
  } finally {
    if (locked) rmSync(startupLock, { force: true });
  }

  if (server) break;
  if (Date.now() >= deadline) await conflict();
  await new Promise((resolve) => setTimeout(resolve, 100));
}

ownsSocket = true;
noteChromeIsBack();
if (!WINDOWS) chmodSync(path, 0o600);
way = extension.request('host.ready', {}, 5000).then(
  async (ready) => {
    const older = await meetExtension(ready, (method, params) => extension.request(method, params, 5000));
    noteOlderExtension(older);
    return older ? adaptOlderExtension(askDirectly) : askDirectly;
  },
  () => askDirectly,
);
