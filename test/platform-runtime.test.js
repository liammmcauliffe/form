/** Cross-platform runtime: local IPC paths, Chrome checks, framing, and host startup. */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { connect } from 'node:net';
import { endianness, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Peer } from '../extension/shared/peer.js';
import { chromeIsRunning, chromeState } from '../src/shared/chrome.js';
import { encodeLine, encodeNative, lineDecoder, nativeDecoder } from '../src/shared/framing.js';
import { socketPath } from '../src/shared/paths.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const actualPlatform = process.platform;
const CHANGED_ENV = ['PATH', 'SystemRoot', 'windir', 'FORM_HOME', 'FAKE_CHROME_RUNNING', 'TASKLIST_ARGS_FILE', 'PGREP_ARGS_FILE'];
// Read one by one, because Windows ignores case in these names but a copy of them doesn't.
const originalEnv = Object.fromEntries(CHANGED_ENV.map((key) => [key, process.env[key]]));
const tempRoot = actualPlatform === 'win32' ? tmpdir() : '/tmp';
/** @type {string[]} */
const temporary = [];

/** @param {string} [prefix] */
function tempDir(prefix = 'form-platform-') {
  const dir = mkdtempSync(join(tempRoot, prefix));
  temporary.push(dir);
  return dir;
}

/** @param {NodeJS.Platform} platform */
function setPlatform(platform) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @returns {boolean} */
function unixSocketsAvailable() {
  if (actualPlatform === 'win32') return false;
  const dir = mkdtempSync(join(tempRoot, 'form-probe-'));
  try {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { createServer } from 'node:net';
      const server = createServer();
      server.once('error', () => process.exit(1));
      server.listen(process.env.FORM_SOCKET_PROBE, () => server.close(() => process.exit(0)));
    `], {
      env: { ...process.env, FORM_SOCKET_PROBE: join(dir, 'probe.sock') },
      stdio: 'ignore',
      timeout: 5000,
    });
    return result.status === 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const canBindUnixSockets = unixSocketsAvailable();

/** @param {string} dir @param {string} name @param {string} body */
function commandScript(dir, name, body) {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  chmodSync(file, 0o755);
  return file;
}

/** Frames a message without the outgoing Chrome size limit, for decoder tests. @param {object} message */
function rawNative(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const header = Buffer.alloc(4);
  if (endianness() === 'LE') header.writeUInt32LE(body.length, 0);
  else header.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, body]);
}

/** @param {string} code @param {Record<string, string>} env @returns {Promise<{status: number | null, stdout: string, stderr: string}>} */
function runNode(code, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (status) => resolve({ status, stdout, stderr }));
  });
}

/**
 * @param {string} address
 * @param {number} [timeoutMs]
 */
function pingHost(address, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const socket = connect(address);
    const peer = new Peer(
      (message) => socket.write(encodeLine(message)),
      () => {
        throw new Error('No requests expected from the host.');
      },
    );
    socket.on('data', lineDecoder((message) => void peer.receive(message)));
    socket.once('error', reject);
    socket.once('connect', () => {
      peer.request('host.ping', {}, timeoutMs).then(
        (result) => {
          socket.destroy();
          resolve(result);
        },
        (error) => {
          socket.destroy();
          reject(error);
        },
      );
    });
  });
}

/** @param {string} formHome */
function startHost(formHome) {
  const child = spawn(process.execPath, [join(root, 'src/host/main.js')], {
    env: { ...process.env, FORM_HOME: formHome },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {});
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  /** @type {any[]} */
  const frames = [];
  const exited = new Promise((resolve) => {
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  child.stdout.on('data', nativeDecoder((message) => {
    frames.push(message);
    if (message.method === 'host.ready' || message.method === 'host.conflict') {
      child.stdin.write(encodeNative({ id: message.id, result: true }));
    }
  }));
  return { child, frames, exited, stderr: () => stderr };
}

/** @param {ReturnType<typeof startHost>[]} hosts */
async function waitForHostReady(hosts) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (hosts.some((host) => host.frames.some((message) => message.method === 'host.ready'))) return;
    const stopped = hosts.find((host) => host.child.exitCode !== null);
    if (stopped) {
      throw new Error(`A host exited before it was ready (code ${stopped.child.exitCode}): ${stopped.stderr()}`);
    }
    await sleep(20);
  }
  throw new Error(`Timed out waiting for a host: ${hosts.map((host) => host.stderr()).join('')}`);
}

/** @param {{exited: Promise<{code: number | null, signal: string | null}>}} host @param {number} ms */
function exitWithin(host, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ code: null, signal: null, finished: false }), ms);
    host.exited.then((result) => {
      clearTimeout(timer);
      resolve({ ...result, finished: true });
    });
  });
}

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: actualPlatform, configurable: true });
  for (const key of CHANGED_ENV) {
    const previous = originalEnv[key];
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
  for (const dir of temporary.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('socketPath preserves Unix sockets without touching Form folder', () => {
  const home = join(tempDir(), '.form');
  for (const platform of /** @type {NodeJS.Platform[]} */ (['darwin', 'linux'])) {
    setPlatform(platform);
    assert.equal(socketPath(home), join(home, 'form.sock'));
    assert.equal(existsSync(home), false);
  }
  setPlatform('linux');
  process.env.FORM_HOME = home;
  assert.equal(socketPath(), join(home, 'form.sock'));
});

test('socketPath uses a private persisted random token for Windows pipes', () => {
  setPlatform('win32');
  const firstHome = join(tempDir(), '.form');
  const secondHome = join(tempDir(), '.form');

  const first = socketPath(firstHome);
  const again = socketPath(firstHome);
  const second = socketPath(secondHome);
  assert.match(first, /^\\\\\.\\pipe\\form-[0-9a-f]{64}$/);
  assert.equal(again, first);
  assert.notEqual(second, first);
  assert.match(second, /^\\\\\.\\pipe\\form-[0-9a-f]{64}$/);

  const tokenFile = join(firstHome, 'pipe-token');
  const token = readFileSync(tokenFile, 'utf8').trim();
  assert.equal(first, `\\\\.\\pipe\\form-${token}`);
  assert.deepEqual(readdirSync(firstHome), ['pipe-token']);
  assert.equal(existsSync(join(firstHome, 'form.sock')), false);
  if (actualPlatform !== 'win32') assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
});

test('Windows pipe token creation is race-free across processes', async () => {
  const home = join(tempDir(), '.form');
  const moduleUrl = pathToFileURL(join(root, 'src/shared/paths.js')).href;
  const code = `
    if (process.platform !== 'win32') Object.defineProperty(process, 'platform', { value: 'win32' });
    const { socketPath } = await import(${JSON.stringify(moduleUrl)});
    process.stdout.write(socketPath(process.env.PIPE_TEST_HOME));
  `;
  const results = await Promise.all(Array.from({ length: 8 }, () =>
    runNode(code, { PIPE_TEST_HOME: home })));

  for (const result of results) assert.equal(result.status, 0, result.stderr);
  const paths = results.map((result) => result.stdout);
  const unique = new Set(paths);
  assert.equal(unique.size, 1, paths.join('\n'));
  assert.match(paths[0], /^\\\\\.\\pipe\\form-[0-9a-f]{64}$/);
  assert.deepEqual(readdirSync(home), ['pipe-token']);
  const token = readFileSync(join(home, 'pipe-token'), 'utf8').trim();
  assert.equal(paths[0], `\\\\.\\pipe\\form-${token}`);
});

test('Windows socketPath repairs a corrupt token atomically', () => {
  setPlatform('win32');
  const home = join(tempDir(), '.form');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'pipe-token'), 'corrupt');

  const path = socketPath(home);
  const token = readFileSync(join(home, 'pipe-token'), 'utf8').trim();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(path, `\\\\.\\pipe\\form-${token}`);
  assert.deepEqual(readdirSync(home), ['pipe-token']);
});

test('Windows socketPath recovers from a stale token lock', () => {
  setPlatform('win32');
  const home = join(tempDir(), '.form');
  const lock = join(home, 'pipe-token.lock');
  mkdirSync(lock, { recursive: true });
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);

  const path = socketPath(home);
  assert.match(path, /^\\\\\.\\pipe\\form-[0-9a-f]{64}$/);
  assert.deepEqual(readdirSync(home), ['pipe-token']);
});

test('chromeIsRunning reports a boolean on this computer', async () => {
  assert.equal(typeof await chromeIsRunning(), 'boolean');
});

test('chromeIsRunning checks Windows Chrome through tasklist', { skip: actualPlatform === 'win32' }, async () => {
  const dir = tempDir();
  const argsFile = join(dir, 'tasklist.args');
  commandScript(dir, 'tasklist', `
    printf '%s\\n' "$@" > "$TASKLIST_ARGS_FILE"
    if [ "$FAKE_CHROME_RUNNING" = 1 ]; then
      printf '"chrome.exe","1234","Console","1","10,000 K"\\r\\n'
    else
      printf 'INFO: No tasks are running which match the specified criteria.\\r\\n'
    fi
  `);
  process.env.PATH = `${dir}${delimiter}${originalEnv.PATH ?? ''}`;
  process.env.SystemRoot = join(dir, 'no-system-root');
  process.env.windir = join(dir, 'no-windows');
  process.env.TASKLIST_ARGS_FILE = argsFile;
  setPlatform('win32');

  process.env.FAKE_CHROME_RUNNING = '1';
  assert.equal(await chromeIsRunning(), true);
  assert.deepEqual(readFileSync(argsFile, 'utf8').trim().split('\n'), [
    '/FI', 'IMAGENAME eq chrome.exe', '/FO', 'CSV', '/NH',
  ]);

  process.env.FAKE_CHROME_RUNNING = '0';
  assert.equal(await chromeIsRunning(), false);
});

test('chromeIsRunning checks Linux Chrome through pgrep', { skip: actualPlatform === 'win32' }, async () => {
  const dir = tempDir();
  const argsFile = join(dir, 'pgrep.args');
  commandScript(dir, 'pgrep', `
    printf '%s\\n' "$@" > "$PGREP_ARGS_FILE"
    [ "$FAKE_CHROME_RUNNING" = 1 ]
  `);
  process.env.PATH = `${dir}${delimiter}${originalEnv.PATH ?? ''}`;
  process.env.PGREP_ARGS_FILE = argsFile;
  setPlatform('linux');

  process.env.FAKE_CHROME_RUNNING = '1';
  assert.equal(await chromeIsRunning(), true);
  assert.deepEqual(readFileSync(argsFile, 'utf8').trim().split('\n'), ['-x', 'chrome']);

  process.env.FAKE_CHROME_RUNNING = '0';
  assert.equal(await chromeIsRunning(), false);
});

test('chromeIsRunning checks Mac Chrome through pgrep', { skip: actualPlatform === 'win32' }, async () => {
  const dir = tempDir();
  const argsFile = join(dir, 'mac-pgrep.args');
  commandScript(dir, 'pgrep', `
    printf '%s\\n' "$@" > "$PGREP_ARGS_FILE"
    [ "$FAKE_CHROME_RUNNING" = 1 ]
  `);
  process.env.PATH = `${dir}${delimiter}${originalEnv.PATH ?? ''}`;
  process.env.PGREP_ARGS_FILE = argsFile;
  setPlatform('darwin');

  process.env.FAKE_CHROME_RUNNING = '1';
  assert.equal(await chromeIsRunning(), true);
  assert.deepEqual(readFileSync(argsFile, 'utf8').trim().split('\n'), ['-x', 'Google Chrome']);

  process.env.FAKE_CHROME_RUNNING = '0';
  assert.equal(await chromeIsRunning(), false);
});

test('chromeIsRunning treats a missing system command as not running', { skip: actualPlatform === 'win32' }, async () => {
  const dir = tempDir();
  process.env.PATH = '';
  process.env.SystemRoot = join(dir, 'no-system-root');
  process.env.windir = join(dir, 'no-windows');
  setPlatform('win32');
  assert.equal(await chromeIsRunning(), false);
});

test('chromeState tells a closed Chrome from a check that failed', { skip: actualPlatform === 'win32' }, async () => {
  const dir = tempDir();
  process.env.PATH = `${dir}${delimiter}${originalEnv.PATH ?? ''}`;
  process.env.SystemRoot = join(dir, 'no-system-root');
  process.env.windir = join(dir, 'no-windows');
  for (const platform of /** @type {const} */ (['linux', 'darwin'])) {
    setPlatform(platform);
    for (const [body, state] of [['exit 0', 'running'], ['exit 1', 'closed'], ['exit 3', 'unknown'], ['kill -9 $$', 'unknown']]) {
      commandScript(dir, 'pgrep', body);
      assert.equal(await chromeState(), state, `${platform}: ${body}`);
      assert.equal(await chromeIsRunning(), state === 'running');
    }
  }

  setPlatform('win32');
  // Windows says it found nothing in its own language, and only the program's name matters.
  for (const said of ['', 'INFO: No tasks are running which match the specified criteria.', 'INFORMATION: Es werden keine Aufgaben mit den angegebenen Kriterien ausgef\\201hrt.']) {
    commandScript(dir, 'tasklist', `printf '${said}\\r\\n'`);
    assert.equal(await chromeState(), 'closed', said);
  }
  commandScript(dir, 'tasklist', `printf '"chrome.exe","1234","Konsole","1","123.456 K"\\r\\n'`);
  assert.equal(await chromeState(), 'running');
  commandScript(dir, 'tasklist', 'exit 1');
  assert.equal(await chromeState(), 'unknown');
  process.env.PATH = '';
  assert.equal(await chromeState(), 'unknown');
});

test('native framing uses native byte order and UTF-8 lengths', () => {
  const message = { kind: 'test', text: 'héllo 👋', count: 3 };
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const frame = encodeNative(message);
  assert.equal(frame.length, 4 + body.length);
  const size = endianness() === 'LE' ? frame.readUInt32LE(0) : frame.readUInt32BE(0);
  assert.equal(size, body.length);
  assert.deepEqual(frame.subarray(4), body);
});

test('native framing decodes split and coalesced frames, including large inbound messages', () => {
  const messages = [
    { first: 'héllo' },
    { big: 'x'.repeat(1024 * 1024) },
    { last: true },
  ];
  const first = rawNative(messages[0]);
  const second = rawNative(messages[1]);
  const third = rawNative(messages[2]);
  /** @type {any[]} */
  const received = [];
  const decode = nativeDecoder((message) => received.push(message));

  decode(first.subarray(0, 1));
  decode(first.subarray(1, 3));
  decode(first.subarray(3));
  decode(Buffer.concat([second.subarray(0, 4), second.subarray(4, 500_003)]));
  decode(second.subarray(500_003));
  decode(Buffer.concat([third, Buffer.alloc(0)]));

  assert.deepEqual(received, messages);
});

test('outbound native messages enforce Chrome 1 MB byte limit', () => {
  const overhead = Buffer.byteLength(JSON.stringify({ data: '' }), 'utf8');
  const exact = { data: 'a'.repeat(1024 * 1024 - overhead) };
  assert.equal(Buffer.byteLength(JSON.stringify(exact), 'utf8'), 1024 * 1024);
  assert.equal(encodeNative(exact).length, 4 + 1024 * 1024);
  assert.throws(() => encodeNative({ data: 'a'.repeat(1024 * 1024 - overhead + 1) }), /too large/);
  assert.throws(() => encodeNative({ data: 'é'.repeat((1024 * 1024 - overhead) / 2 + 1) }), /too large/);
});

test('line framing handles multibyte text split across chunks', () => {
  const encoded = Buffer.from(encodeLine({ text: 'héllo' }) + encodeLine({ second: true }));
  const split = encoded.indexOf(0xc3) + 1;
  /** @type {any[]} */
  const received = [];
  const decode = lineDecoder((message) => received.push(message));
  decode(encoded.subarray(0, split));
  decode(encoded.subarray(split));
  assert.deepEqual(received, [{ text: 'héllo' }, { second: true }]);
});

test('the Unix host replaces a stale socket, secures it, and removes it on exit', { skip: !canBindUnixSockets }, async () => {
  const dir = tempDir();
  const home = join(dir, '.form');
  const address = socketPath(home);
  mkdirSync(home, { mode: 0o700 });
  writeFileSync(address, 'stale');

  const host = startHost(home);
  try {
    await waitForHostReady([host]);
    assert.equal(statSync(address).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(home), ['form.sock']);
    const pong = await pingHost(address);
    assert.equal(pong.ok, true);

    host.child.stdin.end();
    const result = await host.exited;
    assert.equal(result.code, 0, host.stderr());
    assert.equal(existsSync(address), false);
    assert.equal(existsSync(join(home, 'chrome-left')), true, 'it says when Chrome left');

    const next = startHost(home);
    await waitForHostReady([next]).finally(() => next.child.kill('SIGKILL'));
    await next.exited;
    assert.equal(existsSync(join(home, 'chrome-left')), false, 'Chrome is back, and a killed host says nothing');
  } finally {
    host.child.kill();
    await host.exited;
  }
});

test('a second Unix host cannot unlink the active host socket while starting', { skip: !canBindUnixSockets }, async () => {
  const dir = tempDir();
  const home = join(dir, '.form');
  const address = socketPath(home);
  mkdirSync(home, { mode: 0o700 });
  writeFileSync(address, 'stale');

  const first = startHost(home);
  const second = startHost(home);
  const hosts = [first, second];
  try {
    await waitForHostReady(hosts);
    const winner = hosts.find((host) => host.frames.some((message) => message.method === 'host.ready'));
    const loser = hosts.find((host) => host !== winner);
    assert.ok(winner && loser);

    assert.equal((await pingHost(address)).ok, true);
    const loserExit = await exitWithin(loser, 8000);
    assert.equal(loserExit.finished, true, `${loser.stderr()}`);
    assert.equal(loserExit.code, 1);
    assert.ok(loser.frames.some((message) => message.method === 'host.conflict'));
    assert.equal(hosts.filter((host) => host.frames.some((message) => message.method === 'host.ready')).length, 1);
    assert.equal(existsSync(address), true);
    assert.equal((await pingHost(address)).ok, true);

    winner.child.stdin.end();
    assert.equal((await winner.exited).code, 0, winner.stderr());
    assert.equal(existsSync(address), false);
  } finally {
    for (const host of hosts) host.child.kill();
    await Promise.all(hosts.map((host) => host.exited));
  }
});
