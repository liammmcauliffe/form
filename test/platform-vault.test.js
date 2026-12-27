import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlatformVault, storeName } from '../src/store/platform-vault.js';
import { readDocument, saveDocument, saveResume } from '../src/store/documents.js';

const EMPTY = Buffer.alloc(0);

/** @param {Buffer | string} [stdout] @param {number} [code] @param {Buffer | string} [stderr] */
const response = (stdout = '', code = 0, stderr = '') => ({
  code,
  stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout),
  stderr: Buffer.isBuffer(stderr) ? stderr : Buffer.from(stderr),
});

/** @param {Promise<unknown>} promise @param {string} forbidden */
async function rejectsUnavailable(promise, forbidden) {
  await assert.rejects(promise, (/** @type {any} */ error) => {
    assert.equal(error.code, 'keychain_unavailable');
    assert.equal(String(error.message).includes(forbidden), false);
    return true;
  });
}

function tempHome() {
  return mkdtempSync(join(tmpdir(), 'form-platform-vault-'));
}

test('password store names match each platform', () => {
  assert.equal(storeName('darwin'), 'Keychain');
  assert.match(storeName('linux'), /keyring/);
  assert.match(storeName('win32'), /Windows/);
  assert.equal(storeName('freebsd'), 'the system password store');
});

test('macOS keeps using Apple security with passwords only on stdin', async () => {
  const home = tempHome();
  const service = `Form test ${randomUUID()}`;
  const account = 'odd "one" \\ é';
  const password = 'pässwörd "x" \\ 42';
  /** @type {Array<{command: string, args: string[], input: string}>} */
  const calls = [];
  /** @type {string | null} */
  let storedHex = null;
  /** @param {string} command @param {string[]} args @param {string | Buffer} [input] */
  const run = async (command, args, input = '') => {
    calls.push({ command, args, input: Buffer.isBuffer(input) ? input.toString('utf8') : input });
    if (command !== '/usr/bin/security') return response('', 2);
    if (args[0] === '-i') {
      const match = / -X ([0-9a-f]+)\n$/.exec(Buffer.isBuffer(input) ? input.toString('utf8') : input);
      if (!match) return response('', 1);
      storedHex = match[1];
      return response();
    }
    if (args[0] === 'find-generic-password') {
      if (!storedHex) return response('', 44);
      const hex = storedHex.toUpperCase();
      return response('', 0, `password: 0x${hex} 0x${hex}\n`);
    }
    if (args[0] === 'delete-generic-password') {
      storedHex = null;
      return response();
    }
    return response('', 2);
  };
  const vault = createPlatformVault({ platform: 'darwin', env: { FORM_KEYCHAIN_SERVICE: service }, home, run });

  try {
    await vault.savePassword(account, password, 'Form test');
    assert.equal(await vault.readPassword(account), password);
    assert.equal(calls.some(({ command }) => command !== '/usr/bin/security'), false);
    for (const call of calls) {
      assert.equal(call.args.join(' ').includes(password), false);
      assert.equal(call.args.join(' ').includes(Buffer.from(password).toString('hex')), false);
    }
    const save = calls.find(({ args }) => args[0] === '-i');
    assert.ok(save);
    assert.equal(save.input.includes(password), false);
    assert.equal(save.input.includes(Buffer.from(password).toString('hex')), true);
    await vault.removePassword(account);
    assert.equal(await vault.readPassword(account), null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Linux stores and deletes through Secret Service without command-line secrets', async () => {
  const home = tempHome();
  const service = `Form test ${randomUUID()}`;
  const account = 'odd "one" \\ é';
  const password = 'pässwörd "x" \\ 42';
  /** @type {Map<string, string>} */
  const items = new Map();
  /** @type {Array<{command: string, args: string[], input: string}>} */
  const calls = [];
  /** @param {string} command @param {string[]} args @param {string | Buffer} [input] */
  const run = async (command, args, input = '') => {
    const text = Buffer.isBuffer(input) ? input.toString('utf8') : input;
    calls.push({ command, args, input: text });
    if (command !== 'secret-tool') return response('', 2);
    const attribute = (/** @type {string} */ name) => args[args.indexOf(name) + 1] ?? '';
    const key = `${attribute('service')}\0${attribute('account')}`;
    if (args[0] === 'store') {
      items.set(key, text);
      return response();
    }
    if (args[0] === 'lookup') {
      if (!items.has(key)) return response('', 1);
      return response(Buffer.from(items.get(key) ?? '', 'utf8'));
    }
    if (args[0] === 'clear') {
      items.delete(key);
      return response();
    }
    return response('', 2);
  };
  const vault = createPlatformVault({ platform: 'linux', env: { FORM_KEYCHAIN_SERVICE: service }, home, run });

  try {
    await vault.savePassword(account, password, 'Form test');
    assert.equal(await vault.readPassword(account), password);
    const store = calls.find(({ args }) => args[0] === 'store');
    assert.ok(store);
    assert.equal(store.command, 'secret-tool');
    assert.deepEqual(store.args.slice(0, 3), ['store', '--label', 'Form test']);
    assert.equal(store.args.includes(service), true);
    assert.equal(store.input, password);
    for (const call of calls) {
      assert.equal(call.args.some((arg) => arg.includes(password)), false);
      assert.equal(call.args.some((arg) => arg.includes(Buffer.from(password).toString('hex'))), false);
    }
    assert.deepEqual(readdirSync(home), []);
    await vault.removePassword(account);
    assert.equal(await vault.readPassword(account), null);
    assert.equal(items.size, 0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Linux fails safely when secret-tool or Secret Service is unavailable', async () => {
  const home = tempHome();
  const service = `Form test ${randomUUID()}`;
  const password = 'Never-Write-This-Secret-42';
  /** @param {string} command @param {string[]} args @param {string | Buffer} [input] */
  const missing = async (command, args, input) => {
    void command;
    void args;
    void input;
    const error = /** @type {Error & {code?: string}} */ (new Error('spawn secret-tool ENOENT'));
    error.code = 'ENOENT';
    throw error;
  };
  const unavailable = createPlatformVault({ platform: 'linux', env: { FORM_KEYCHAIN_SERVICE: service }, home, run: missing });

  try {
    await rejectsUnavailable(unavailable.savePassword('site', password, 'Form test'), password);
    await rejectsUnavailable(unavailable.readPassword('site'), password);
    await rejectsUnavailable(unavailable.removePassword('site'), password);
    assert.deepEqual(readdirSync(home), []);

    const broken = createPlatformVault({
      platform: 'linux',
      env: { FORM_KEYCHAIN_SERVICE: service },
      home,
      run: () => response('', 1, `secret-tool failed for ${password}`),
    });
    await rejectsUnavailable(broken.readPassword('site'), password);
    await rejectsUnavailable(broken.savePassword('site', password, 'Form test'), password);

    const absent = createPlatformVault({
      platform: 'linux',
      env: { FORM_KEYCHAIN_SERVICE: service },
      home,
      run: (_command, args) => (args[0] === 'lookup' ? response('', 1, 'No such secret item\n') : response()),
    });
    assert.equal(await absent.readPassword('site'), null);
    await absent.removePassword('site');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

const TEST_KEY = Buffer.alloc(32, 0x5a);

/** @param {Buffer} input */
function encryptBytes(input) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', TEST_KEY, iv);
  const body = Buffer.concat([cipher.update(input), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** @param {Buffer} input */
function decryptBytes(input) {
  const iv = input.subarray(0, 12);
  const tag = input.subarray(12, 28);
  const body = input.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', TEST_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

function fakeWindowsRunner() {
  /** @type {Array<{command: string, args: string[], input: string}>} */
  const calls = [];
  /** @param {string} command @param {string[]} args @param {string | Buffer} [input] */
  const run = async (command, args, input = '') => {
    const text = Buffer.isBuffer(input) ? input.toString('ascii') : input;
    calls.push({ command, args, input: text });
    const script = args[args.length - 1] ?? '';
    const payload = Buffer.from(text, 'base64');
    if (script.includes('ProtectedData]::Protect')) {
      return response(`FORM:${encryptBytes(payload).toString('base64')}`);
    }
    if (script.includes('ProtectedData]::Unprotect')) {
      return response(`FORM:${decryptBytes(payload).toString('base64')}`);
    }
    return response('', 1);
  };
  return { calls, run };
}

test('Windows persists a user-bound DPAPI vault atomically and supports delete', async () => {
  const home = tempHome();
  const service = `Form test ${randomUUID()}`;
  const first = 'first "secret" \\ 42';
  const second = 'pässwörd € 99';
  const { calls, run } = fakeWindowsRunner();
  const vault = createPlatformVault({ platform: 'win32', env: { FORM_KEYCHAIN_SERVICE: service }, home, run });

  try {
    await vault.savePassword('site one', first, 'Form: one');
    const directory = join(home, 'vault');
    assert.equal(existsSync(directory), true);
    const files = readdirSync(directory);
    assert.equal(files.length, 1);
    assert.match(files[0] ?? '', /^[0-9a-f]{32}\.dpapi$/);
    const path = join(directory, files[0] ?? '');
    const encrypted = readFileSync(path);
    assert.equal(encrypted.includes(Buffer.from(first)), false);
    assert.equal(encrypted.toString('utf8').includes(first), false);
    assert.equal(readdirSync(directory).some((name) => name.endsWith('.tmp')), false);
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(await vault.readPassword('site one'), first);

    await vault.savePassword('site two', second, 'Form: two');
    assert.equal(readdirSync(directory).length, 1);
    assert.equal(await vault.readPassword('site one'), first);
    assert.equal(await vault.readPassword('site two'), second);

    const scripts = calls.map(({ args }) => args[args.length - 1] ?? '');
    assert.equal(scripts.some((script) => script.includes('ProtectedData]::Protect') && script.includes('DataProtectionScope]::CurrentUser')), true);
    assert.equal(scripts.some((script) => script.includes('ProtectedData]::Unprotect') && script.includes('DataProtectionScope]::CurrentUser')), true);
    for (const call of calls) {
      assert.match(call.command, /powershell\.exe$/i);
      assert.equal(call.args.includes('-NoProfile'), true);
      assert.equal(call.args.includes('-NonInteractive'), true);
      const commandLine = call.args.join(' ');
      assert.equal(commandLine.includes(first), false);
      assert.equal(commandLine.includes(second), false);
      assert.equal(commandLine.includes(Buffer.from(first).toString('hex')), false);
    }

    await vault.removePassword('site one');
    assert.equal(await vault.readPassword('site one'), null);
    assert.equal(await vault.readPassword('site two'), second);
    assert.equal(existsSync(path), true);
    await vault.removePassword('site two');
    assert.equal(await vault.readPassword('site two'), null);
    assert.equal(existsSync(path), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Windows DPAPI failures never fall back to plaintext or overwrite a vault', async () => {
  const home = tempHome();
  const service = `Form test ${randomUUID()}`;
  const secret = 'Existing-Secret-99';
  const { run: workingRun } = fakeWindowsRunner();
  const working = createPlatformVault({ platform: 'win32', env: { FORM_KEYCHAIN_SERVICE: service }, home, run: workingRun });
  /** @param {string} command @param {string[]} args @param {string | Buffer} [input] */
  const unavailableRun = async (command, args, input) => {
    void command;
    void args;
    void input;
    throw new Error('Windows PowerShell missing');
  };
  const unavailable = createPlatformVault({ platform: 'win32', env: { FORM_KEYCHAIN_SERVICE: service }, home, run: unavailableRun });

  try {
    await rejectsUnavailable(unavailable.savePassword('site', secret, 'Form test'), secret);
    assert.equal(existsSync(join(home, 'vault')), false);

    await working.savePassword('site', secret, 'Form test');
    const directory = join(home, 'vault');
    const path = join(directory, readdirSync(directory)[0] ?? '');
    const before = readFileSync(path);
    await rejectsUnavailable(unavailable.readPassword('site'), secret);
    await rejectsUnavailable(unavailable.savePassword('other', 'Another-Secret-42', 'Form test'), 'Another-Secret-42');
    assert.deepEqual(readFileSync(path), before);

    const malformed = createPlatformVault({
      platform: 'win32',
      env: { FORM_KEYCHAIN_SERVICE: service },
      home,
      run: () => response('not dpapi'),
    });
    await rejectsUnavailable(malformed.readPassword('site'), secret);
    assert.deepEqual(readFileSync(path), before);
    assert.equal(await working.readPassword('site'), secret);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Windows vault files are isolated by FORM_KEYCHAIN_SERVICE', async () => {
  const home = tempHome();
  const firstService = `Form test ${randomUUID()}`;
  const secondService = `Form test ${randomUUID()}`;
  const first = createPlatformVault({ platform: 'win32', env: { FORM_KEYCHAIN_SERVICE: firstService }, home, run: fakeWindowsRunner().run });
  const second = createPlatformVault({ platform: 'win32', env: { FORM_KEYCHAIN_SERVICE: secondService }, home, run: fakeWindowsRunner().run });

  try {
    await first.savePassword('site', 'First-Secret-42', 'Form test');
    await second.savePassword('site', 'Second-Secret-42', 'Form test');
    const files = readdirSync(join(home, 'vault'));
    assert.equal(files.length, 2);
    assert.equal(await first.readPassword('site'), 'First-Secret-42');
    assert.equal(await second.readPassword('site'), 'Second-Secret-42');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Windows serializes simultaneous saves without losing entries', async () => {
  const home = tempHome();
  const service = `Form test ${randomUUID()}`;
  const vault = createPlatformVault({ platform: 'win32', env: { FORM_KEYCHAIN_SERVICE: service }, home, run: fakeWindowsRunner().run });

  try {
    const passwords = Array.from({ length: 6 }, (_, index) => `Secret-${index}-Aa1!`);
    await Promise.all(passwords.map((password, index) => vault.savePassword(`site ${index}`, password, 'Form test')));
    for (const [index, password] of passwords.entries()) {
      assert.equal(await vault.readPassword(`site ${index}`), password);
    }
    const files = readdirSync(join(home, 'vault'));
    assert.equal(files.length, 1);
    assert.equal(files.some((name) => name.endsWith('.tmp')), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

/** @param {string} service */
function linuxSecretServiceUsable(service) {
  const probe = spawnSync('secret-tool', ['lookup', 'service', service, 'account', 'probe'], { timeout: 5000 });
  if (probe.error) return false;
  return probe.status === 0 || (probe.status === 1 && String(probe.stderr ?? '').trim() === '');
}

/** @param {string} service */
function macKeychainUsable(service) {
  const account = `Form probe ${randomUUID()}`;
  const add = spawnSync('/usr/bin/security', ['-i'], {
    input: `add-generic-password -U -a "${account}" -s "${service}" -l "Form probe" -X 70726f6265\n`,
    timeout: 5000,
  });
  if (add.error || add.status !== 0) return false;
  spawnSync('/usr/bin/security', ['delete-generic-password', '-a', account, '-s', service], { timeout: 5000 });
  return true;
}

test('the native password store roundtrips when the OS supports it', async (t) => {
  if (!['darwin', 'linux', 'win32'].includes(process.platform)) {
    t.skip(`No native password store chosen for ${process.platform}`);
    return;
  }
  const service = `Form test ${randomUUID()}`;
  if (process.platform === 'darwin' && !macKeychainUsable(service)) {
    t.skip('macOS Keychain is not available to this process');
    return;
  }
  if (process.platform === 'linux' && !linuxSecretServiceUsable(service)) {
    t.skip('Linux Secret Service is not running in this environment');
    return;
  }
  const home = tempHome();
  const account = `native ${randomUUID()}`;
  const password = 'Nåtive "secret" \\ 42';
  const vault = createPlatformVault({
    platform: process.platform,
    env: { ...process.env, FORM_HOME: home, FORM_KEYCHAIN_SERVICE: service },
    home,
  });
  let saved = false;
  try {
    await vault.savePassword(account, password, 'Form test');
    saved = true;
    assert.equal(await vault.readPassword(account), password);
    await vault.removePassword(account);
    saved = false;
    assert.equal(await vault.readPassword(account), null);
  } finally {
    if (saved) await vault.removePassword(account).catch(() => {});
    rmSync(home, { recursive: true, force: true });
  }
});

test('documents handle Windows home separators, reserved names, and trailing dots', () => {
  const home = mkdtempSync(join(tmpdir(), 'form-documents-'));
  const documents = join(home, 'Documents');
  const hidden = join(home, '.private');
  mkdirSync(documents, { recursive: true });
  mkdirSync(hidden, { recursive: true });
  writeFileSync(join(documents, 'Resume.pdf'), '%PDF');
  writeFileSync(join(hidden, 'Resume.pdf'), '%PDF');
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, FORM_HOME: process.env.FORM_HOME };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.FORM_HOME = join(home, '.form');

  try {
    const windowsHome = readDocument('~\\Documents\\Resume.pdf');
    assert.equal(windowsHome.name, 'Resume.pdf');
    assert.equal(windowsHome.type, 'application/pdf');
    assert.equal(windowsHome.data.toString('utf8'), '%PDF');
    assert.equal(readDocument('~/Documents/Resume.pdf').name, 'Resume.pdf');
    assert.throws(() => readDocument('~\\.private\\Resume.pdf'), { code: 'bad_file' });

    const reserved = saveResume('CON.pdf', Buffer.from('resume'));
    assert.equal(reserved?.name, '_CON.pdf');
    assert.equal(existsSync(join(home, '.form', 'resume', '_CON.pdf')), true);
    const document = saveDocument('NUL.tar.pdf', Buffer.from('document'));
    assert.equal(document.name, '_NUL.tar.pdf');
    const cleaned = saveResume('Ada Resume.pdf... ', Buffer.from('cleaned'));
    assert.equal(cleaned?.name, 'Ada Resume.pdf');
    assert.equal(existsSync(join(home, '.form', 'resume', 'Ada Resume.pdf')), true);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(home, { recursive: true, force: true });
  }
});
