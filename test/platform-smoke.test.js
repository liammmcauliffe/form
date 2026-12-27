/** End-to-end platform smoke tests: setup, host wrapper, removal, and OS password storage. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, isAbsolute, join, parse, relative } from 'node:path';
import { encodeNative, nativeDecoder } from '../src/shared/framing.js';
import { EXTENSION_ID, HOST_NAME } from '../src/shared/paths.js';
import {
  commandInvocation, comparablePath, readChromeRegistration, removeChromeRegistration, samePath, windowsRegistryKey,
} from '../src/install/platform.js';
import { findPlaces, root } from '../src/install/places.js';
import { readPassword, removePassword, savePassword } from '../src/store/keychain.js';

const actualPlatform = process.platform;
const isWindows = actualPlatform === 'win32';
const isSupported = ['darwin', 'linux', 'win32'].includes(actualPlatform);
const windowsRegistryAllowed = process.env.FORM_TEST_WINDOWS_REGISTRY === '1'
  && process.env.GITHUB_ACTIONS === 'true'
  && process.env.CI === 'true'
  && process.env.RUNNER_OS === 'Windows'
  && (process.env.RUNNER_ENVIRONMENT === 'github-hosted' || /^GitHub Actions\b/i.test(process.env.RUNNER_NAME ?? ''));
const windowsRegistrySkip = isWindows && !windowsRegistryAllowed
  ? 'Real Windows registry smoke tests require FORM_TEST_WINDOWS_REGISTRY=1 on a disposable GitHub-hosted Windows runner.'
  : false;

const PROCESS_ENV_KEYS = [
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'FORM_HOME', 'FORM_KEYCHAIN_SERVICE',
];

/** Creates a short temporary folder with its own home directory. */
function sandbox() {
  const base = isWindows ? tmpdir() : '/tmp';
  const directory = realpathSync(mkdtempSync(join(base, 'form-platform-smoke-')));
  const home = join(directory, 'home');
  mkdirSync(home, { recursive: true });
  return { directory, home };
}

/**
 * Copies an environment without selected keys, matching names case-insensitively on Windows.
 * @param {Record<string, string | undefined>} base
 * @param {string[]} names
 * @returns {Record<string, string>}
 */
function withoutEnv(base, names) {
  const lower = new Set(names.map((name) => name.toLowerCase()));
  /** @type {Record<string, string>} */
  const result = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !lower.has(key.toLowerCase())) result[key] = value;
  }
  return result;
}

/**
 * A child environment whose home, config, credentials, and Form folders are all temporary.
 * @param {string} home
 * @param {Record<string, string>} [extra]
 * @returns {Record<string, string>}
 */
function isolatedEnv(home, extra = {}) {
  const env = withoutEnv(process.env, [
    'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
    'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME',
    'FORM_HOME', 'FORM_KEYCHAIN_SERVICE', 'FORM_ARCHIVE', 'FORM_NATIVE_HOST',
  ]);
  env.HOME = home;
  env.USERPROFILE = home;
  env.XDG_CONFIG_HOME = join(home, '.config');
  env.XDG_DATA_HOME = join(home, '.local', 'share');
  env.XDG_CACHE_HOME = join(home, '.cache');
  env.APPDATA = join(home, 'AppData', 'Roaming');
  env.LOCALAPPDATA = join(home, 'AppData', 'Local');
  if (isWindows) {
    const drive = parse(home).root.replace(/[\\/]+$/, '');
    env.HOMEDRIVE = drive;
    env.HOMEPATH = home.slice(drive.length);
  }
  env.FORM_KEYCHAIN_SERVICE = `Form platform smoke ${randomUUID()}`;
  return { ...env, ...extra };
}

/**
 * @param {string[]} args
 * @param {Record<string, string>} env
 * @param {{cwd?: string, timeout?: number}} [options]
 */
function runForm(args, env, { cwd = root, timeout = 120_000 } = {}) {
  return spawnSync(process.execPath, [join(root, 'bin/form.js'), ...args], {
    cwd, env, encoding: 'utf8', timeout,
  });
}

/** @param {import('node:child_process').SpawnSyncReturns<string>} result @param {string} label */
function assertSucceeded(result, label) {
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (result.error) assert.fail(`${label} failed to start: ${result.error.message}\n${output}`);
  assert.equal(result.status, 0, `${label} exited with status ${result.status}\n${output}`);
  return output;
}

/** @param {string} folder @param {string} path */
function inside(folder, path) {
  const rel = relative(comparablePath(folder, actualPlatform), comparablePath(path, actualPlatform));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** @param {string} home */
function manifestFiles(home) {
  return readdirSync(home, { recursive: true, encoding: 'utf8' })
    .filter((entry) => basename(entry).toLowerCase() === `${HOST_NAME}.json`)
    .map((entry) => join(home, entry));
}

/** @param {string} directory */
function backupFiles(directory) {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((entry) => basename(entry).toLowerCase().includes('before-form'))
    .sort();
}

/** @returns {ReturnType<typeof readChromeRegistration>} */
function windowsRegistration() {
  const env = withoutEnv(process.env, ['FORM_NATIVE_HOST']);
  return readChromeRegistration({ key: windowsRegistryKey(env), env });
}

function requireWindowsRegistration() {
  const registration = windowsRegistration();
  if (registration.kind !== 'found') {
    assert.fail(`Chrome's Windows registration is missing: ${JSON.stringify(registration)}`);
  }
  return registration.path;
}

function assertNoExistingWindowsConfiguration() {
  const registration = windowsRegistration();
  if (registration.kind !== 'missing') {
    const env = withoutEnv(process.env, ['FORM_NATIVE_HOST']);
    assert.fail(`Refusing to overwrite existing Windows registration ${windowsRegistryKey(env)}: ${JSON.stringify(registration)}`);
  }
  const existing = findPlaces(homedir(), { platform: 'win32', env: process.env });
  const present = [existing.formFolder, existing.wrapper, existing.record, existing.manifest]
    .filter((path) => existsSync(path));
  assert.deepEqual(present, [], `Refusing to run with preexisting Form configuration: ${present.join(', ')}`);
}

/**
 * Sends a native-messaging host.ping through the installed wrapper and waits for the host to exit.
 * @param {string} wrapper
 * @param {Record<string, string>} env
 * @returns {Promise<{response: any, code: number | null, stderr: string}>}
 */
function pingWrapper(wrapper, env) {
  const invocation = commandInvocation(wrapper, [], { env });
  const child = spawn(invocation.command, invocation.args, {
    cwd: root,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: isWindows,
    windowsVerbatimArguments: invocation.windowsVerbatimArguments,
  });
  const pingId = 91;
  return new Promise((resolve, reject) => {
    /** @type {any} */
    let response = null;
    let stderr = '';
    let done = false;
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    /** @param {Error | undefined} error @param {{response: any, code: number | null, stderr: string}} [value] */
    const finish = (error, value) => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      if (error) {
        child.kill();
        reject(error);
        return;
      }
      resolve(/** @type {{response: any, code: number | null, stderr: string}} */ (value));
    };
    timer = setTimeout(() => finish(new Error(`Timed out waiting for host.ping.\n${stderr}`)), 20_000);

    child.stdout.on('data', nativeDecoder((message) => {
      if (message && typeof message.method === 'string') {
        if (!child.stdin.destroyed && child.stdin.writable) {
          child.stdin.write(encodeNative({ id: message.id, result: null }));
        }
        return;
      }
      if (message?.id === pingId && response === null) {
        response = message;
        child.stdin.end();
      }
    }));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (/** @type {string} */ chunk) => { stderr += chunk; });
    child.once('error', (error) => finish(error));
    child.once('close', (code) => {
      if (done) return;
      if (!response) {
        finish(new Error(`Wrapper exited before answering host.ping (status ${code}).\n${stderr}`));
        return;
      }
      finish(undefined, { response, code, stderr });
    });
    child.stdin.on('error', () => {});
    child.stdin.write(encodeNative({ id: pingId, method: 'host.ping', params: {} }));
  });
}

/**
 * Replaces selected process environment variables and returns a function that restores them.
 * @param {Record<string, string | undefined>} changes
 */
function replaceProcessEnv(changes) {
  const previous = new Map(PROCESS_ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

test('OS password roundtrip uses a unique service', {
  skip: isSupported ? false : `Unsupported platform ${actualPlatform}`,
  timeout: 90_000,
}, async () => {
  const area = sandbox();
  const service = `Form platform smoke ${randomUUID()}`;
  const account = `account ${randomUUID()}`;
  const password = `Pässwörd "x" \\ ${randomUUID()}`;
  const env = isolatedEnv(area.home, {
    FORM_HOME: join(area.home, '.form'),
    FORM_KEYCHAIN_SERVICE: service,
  });
  const restore = replaceProcessEnv({
    // Keychain belongs to the real home folder. The unique service keeps this entry apart.
    HOME: actualPlatform === 'darwin' ? process.env.HOME : env.HOME,
    USERPROFILE: env.USERPROFILE,
    HOMEDRIVE: env.HOMEDRIVE,
    HOMEPATH: env.HOMEPATH,
    APPDATA: env.APPDATA,
    LOCALAPPDATA: env.LOCALAPPDATA,
    XDG_CONFIG_HOME: env.XDG_CONFIG_HOME,
    XDG_DATA_HOME: env.XDG_DATA_HOME,
    XDG_CACHE_HOME: env.XDG_CACHE_HOME,
    FORM_HOME: env.FORM_HOME,
    FORM_KEYCHAIN_SERVICE: env.FORM_KEYCHAIN_SERVICE,
  });
  let mayBeStored = false;
  try {
    await removePassword(account);
    mayBeStored = true;
    await savePassword(account, password, 'Form platform smoke');
    assert.equal(await readPassword(account), password);
    await removePassword(account);
    mayBeStored = false;
    assert.equal(await readPassword(account), null);
  } finally {
    if (mayBeStored) await removePassword(account).catch(() => {});
    restore();
    rmSync(area.directory, { recursive: true, force: true });
  }
});

test('temporary setup, rerun, installed host ping, and removal stay isolated', {
  skip: windowsRegistrySkip,
  timeout: 180_000,
}, async () => {
  const area = sandbox();
  const env = isolatedEnv(area.home);
  const places = findPlaces(area.home, { platform: actualPlatform, env });
  const settingsPath = places.settings('claude');
  let registryWasMissing = false;
  let setupAttempted = false;
  let uninstallNeeded = false;

  try {
    if (isWindows) {
      assertNoExistingWindowsConfiguration();
      registryWasMissing = true;
    }

    for (const [label, path] of Object.entries({
      settings: settingsPath,
      wrapper: places.wrapper,
      record: places.record,
      manifest: places.manifest,
    })) {
      assert.equal(inside(area.directory, path), true, `${label} escaped the temporary home: ${path}`);
    }

    setupAttempted = true;
    uninstallNeeded = true;
    const first = assertSucceeded(runForm(['setup', '--agent', 'claude'], env), 'first setup');
    assert.match(first, /Added Form to Claude Code/);

    assert.equal(existsSync(settingsPath), true, 'Claude settings were not written');
    const settings = /** @type {any} */ (JSON.parse(readFileSync(settingsPath, 'utf8')));
    const server = /** @type {any} */ (settings.mcpServers?.form);
    assert.ok(server, 'Claude settings do not contain Form');
    assert.equal(server.type, 'stdio');
    assert.equal(Array.isArray(server.args), true);
    assert.equal(server.args.length, 1);
    assert.ok(samePath(String(server.args[0]), join(root, 'src/mcp/server.js'), actualPlatform), `Unexpected server path: ${server.args[0]}`);

    assert.equal(existsSync(places.record), true, 'Setup did not write its install record');
    const record = /** @type {any} */ (JSON.parse(readFileSync(places.record, 'utf8')));
    assert.ok(samePath(String(record.root), root, actualPlatform), `Unexpected recorded root: ${record.root}`);
    assert.deepEqual(record.agents, ['claude']);

    assert.equal(existsSync(places.wrapper), true, 'Setup did not write the host wrapper');
    assert.equal(existsSync(places.manifest), true, 'Setup did not write the native messaging manifest');
    const manifest = /** @type {any} */ (JSON.parse(readFileSync(places.manifest, 'utf8')));
    assert.equal(manifest.name, HOST_NAME);
    assert.equal(manifest.type, 'stdio');
    assert.ok(Array.isArray(manifest.allowed_origins) && manifest.allowed_origins.includes(`chrome-extension://${EXTENSION_ID}/`));
    assert.ok(samePath(String(manifest.path), places.wrapper, actualPlatform), `Manifest points to ${manifest.path}`);

    const registeredManifest = isWindows ? requireWindowsRegistration() : null;
    if (isWindows && registeredManifest) {
      assert.ok(samePath(registeredManifest, places.manifest, actualPlatform), `Registry points to ${registeredManifest}`);
    }

    const beforeRerun = {
      settings: readFileSync(settingsPath, 'utf8'),
      record: readFileSync(places.record, 'utf8'),
      wrapper: readFileSync(places.wrapper, 'utf8'),
      manifest: readFileSync(places.manifest, 'utf8'),
      backups: backupFiles(area.home),
    };
    const again = assertSucceeded(runForm(['setup', '--agent', 'claude'], env), 'rerun');
    assert.match(again, /Added Form to Claude Code/);
    assert.equal(readFileSync(settingsPath, 'utf8'), beforeRerun.settings);
    assert.equal(readFileSync(places.record, 'utf8'), beforeRerun.record);
    assert.equal(readFileSync(places.wrapper, 'utf8'), beforeRerun.wrapper);
    assert.equal(readFileSync(places.manifest, 'utf8'), beforeRerun.manifest);
    assert.deepEqual(backupFiles(area.home), beforeRerun.backups);
    if (isWindows && registeredManifest) {
      assert.ok(samePath(requireWindowsRegistration(), registeredManifest, actualPlatform));
    }

    const ping = await pingWrapper(places.wrapper, env);
    assert.equal(ping.code, 0, `Host wrapper exited with ${ping.code}.\n${ping.stderr}`);
    assert.equal(ping.response.error, undefined, JSON.stringify(ping.response.error));
    assert.equal(ping.response.result?.ok, true, JSON.stringify(ping.response));
    assert.equal(typeof ping.response.result?.pid, 'number');

    const removed = runForm(['uninstall'], env, { timeout: 60_000 });
    uninstallNeeded = false;
    const removedOutput = assertSucceeded(removed, 'uninstall');
    assert.match(removedOutput, /Removed Form from Chrome and your agents/);
    assert.equal(existsSync(places.wrapper), false, `Wrapper was left behind: ${places.wrapper}`);
    assert.equal(existsSync(places.record), false, `Install record was left behind: ${places.record}`);
    assert.equal(existsSync(places.manifest), false, `Manifest was left behind: ${places.manifest}`);
    assert.deepEqual(manifestFiles(area.home), [], 'A native messaging manifest was left in the temporary home');
    if (isWindows) assert.equal(windowsRegistration().kind, 'missing', 'Windows Chrome registration was left behind');
    if (existsSync(settingsPath)) {
      const left = /** @type {any} */ (JSON.parse(readFileSync(settingsPath, 'utf8')));
      assert.equal(left.mcpServers?.form, undefined, 'Form was left in Claude settings');
    }
  } finally {
    if (uninstallNeeded) runForm(['uninstall'], env, { timeout: 60_000 });
    if (isWindows && registryWasMissing && setupAttempted && windowsRegistration().kind === 'found') {
      const registryEnv = withoutEnv(process.env, ['FORM_NATIVE_HOST']);
      removeChromeRegistration({ key: windowsRegistryKey(registryEnv), env: registryEnv });
    }
    rmSync(area.directory, { recursive: true, force: true });
  }
});
