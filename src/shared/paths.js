import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  chmodSync, closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';

export const HOST_NAME = 'com.form.host';
/** The Extension's id when it's loaded from this folder. The key in its manifest keeps it the same everywhere. */
export const EXTENSION_ID = 'bfpnghgobfgdoencbjfckmchcmnlmchj';
/** The id the Chrome Web Store gave the Extension. See store/README.md. */
const STORE_EXTENSION_ID = 'jjllmienaajclkikbofkmfjgfophmklm';

/** The store's id for the Extension. Tests can set FORM_STORE_ID to another. */
export const storeId = () => process.env.FORM_STORE_ID || STORE_EXTENSION_ID;
export const storeUrl = () => `https://chromewebstore.google.com/detail/${storeId()}`;

/** Token file inside Form's folder that names the local Windows pipe. */
const PIPE_TOKEN_FILE = 'pipe-token';
const PIPE_TOKEN_LOCK = `${PIPE_TOKEN_FILE}.lock`;
const PIPE_TOKEN_BYTES = 32;
const PIPE_TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const PIPE_PREFIX = '\\\\.\\pipe\\form-';
const TOKEN_LOCK_STALE_MS = 30_000;
const TOKEN_LOCK_EMPTY_STALE_MS = 1_000;
const TOKEN_LOCK_WAIT_MS = 10;
const TOKEN_LOCK_TRIES = 500;

/** Form's folder on this computer. Tests set FORM_HOME so they never touch the real one. */
export function formHome() {
  return process.env.FORM_HOME || join(homedir(), '.form');
}

/** Creates Form's folder if needed, readable only by this user. */
export function ensureFormHome() {
  const home = formHome();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') chmodSync(home, 0o700);
  return home;
}

const tokenPause = new Int32Array(new SharedArrayBuffer(4));

/** @param {string} file @returns {string | null} */
function readPipeToken(file) {
  try {
    const token = readFileSync(file, 'utf8').trim();
    return PIPE_TOKEN_PATTERN.test(token) ? token : null;
  } catch (/** @type {any} */ error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** @param {string} lock @returns {boolean} */
function tokenLockIsStale(lock) {
  let info;
  try {
    info = statSync(lock);
  } catch (/** @type {any} */ error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  if (Date.now() - info.mtimeMs > TOKEN_LOCK_STALE_MS) return true;
  let pid = 0;
  if (info.isFile()) {
    try {
      pid = Number(readFileSync(lock, 'utf8').trim());
    } catch (/** @type {any} */ error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  if (Number.isSafeInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0);
      return false;
    } catch (/** @type {any} */ error) {
      return error.code === 'ESRCH';
    }
  }
  return Date.now() - info.mtimeMs > TOKEN_LOCK_EMPTY_STALE_MS;
}

/** @param {string} file */
function makeTokenPrivate(file) {
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows uses inherited folder ACLs rather than POSIX mode bits.
  }
}

/**
 * Reads the private random token for Form's Windows pipe, creating it atomically
 * when needed. The containing folder is private to this user and each user's
 * token is separate, so other users can't guess or share the pipe name.
 *
 * @param {string} home Form's `.form` folder.
 * @returns {string}
 */
function pipeToken(home) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = join(home, PIPE_TOKEN_FILE);
  const lock = join(home, PIPE_TOKEN_LOCK);

  for (let attempt = 0; attempt < TOKEN_LOCK_TRIES; attempt++) {
    const existing = readPipeToken(file);
    if (existing) {
      makeTokenPrivate(file);
      return existing;
    }

    try {
      const handle = openSync(lock, 'wx', 0o600);
      try {
        writeFileSync(handle, String(process.pid));
      } finally {
        closeSync(handle);
      }
    } catch (/** @type {any} */ error) {
      if (error.code !== 'EEXIST' && error.code !== 'EISDIR') throw error;
      if (tokenLockIsStale(lock)) rmSync(lock, { recursive: true, force: true });
      Atomics.wait(tokenPause, 0, 0, TOKEN_LOCK_WAIT_MS);
      continue;
    }

    try {
      const raced = readPipeToken(file);
      if (raced) {
        makeTokenPrivate(file);
        return raced;
      }
      rmSync(file, { force: true });
      const token = randomBytes(PIPE_TOKEN_BYTES).toString('hex');
      const draft = join(home, `.pipe-token-${process.pid}-${randomBytes(8).toString('hex')}`);
      try {
        writeFileSync(draft, token, { mode: 0o600, flag: 'wx' });
        renameSync(draft, file);
      } finally {
        rmSync(draft, { force: true });
      }
      makeTokenPrivate(file);
      return token;
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }

  throw new Error("Form couldn't create its local connection token.");
}

/**
 * The address the host listens on and the MCP server connects to. Unix uses a
 * private socket file in Form's folder; Windows uses an unpredictable named pipe.
 * @param {string} [home] Form's `.form` folder.
 * @returns {string}
 */
export function socketPath(home = formHome()) {
  if (process.platform !== 'win32') return join(home, 'form.sock');
  return `${PIPE_PREFIX}${pipeToken(home)}`;
}
