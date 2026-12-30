/** Isolated tests for Windows and Linux setup operations. */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AGENTS, agentName, agentNamed, agentRestart } from '../src/install/agents.js';
import { checkNode } from '../src/install/check.js';
import { findPlaces, root } from '../src/install/places.js';
import {
  checkEnvironment, chromeLocations, clipboardCommands, commandInvocation, copyText, createDirectoryLink,
  formCommandLabel, formWrapperPath, launchChromeCommand, nativeManifestPath, nodeOnPath, npmInvocation, stableNode,
  readChromeRegistration, removeChromeRegistration, removeFilesystemLink, samePath, wrapperText,
  windowsRegistryKey, writeChromeRegistration,
} from '../src/install/platform.js';
import { connectChrome, installSkills, refuseConflicts, removeEverything, saveRecord } from '../src/install/steps.js';
import { socketPath } from '../src/shared/paths.js';

/** @type {string[]} */
const temporary = [];
afterEach(() => {
  for (const folder of temporary.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function workspace() {
  const folder = mkdtempSync(join(tmpdir(), 'form-platform-install-'));
  temporary.push(folder);
  return folder;
}

/** @param {string} path @param {string} text */
function write(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/**
 * @typedef {{status?: number | null, stdout?: string, stderr?: string, error?: any}} FakeResult
 * @typedef {{command: string, args: string[], options: Record<string, any>}} FakeCall
 */

/** @param {FakeResult[]} [results] */
function fakeRun(results = []) {
  /** @type {FakeCall[]} */
  const calls = [];
  let index = 0;
  const run = (/** @type {string} */ command, /** @type {string[]} */ args, /** @type {Record<string, any>} */ options = {}) => {
    calls.push({ command, args, options });
    const result = results[index++] ?? { status: 0 };
    return {
      status: result.status === undefined ? 0 : result.status,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
      error: result.error,
    };
  };
  return { calls, run };
}

const windowsEnv = {
  SystemRoot: 'C:\\Windows',
  USERPROFILE: 'C:\\Users\\Ada',
  LOCALAPPDATA: 'C:\\Users\\Ada\\AppData\\Local',
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  PATH: 'C:\\Program Files\\nodejs;C:\\Windows\\System32',
  ComSpec: 'C:\\Windows\\System32\\cmd.exe',
};

test('platform paths preserve macOS and use Linux XDG and Windows user locations', () => {
  const macManifest = nativeManifestPath('/Users/ada', '/Users/ada/.form', 'darwin', {});
  assert.equal(macManifest, '/Users/ada/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.form.host.json');
  assert.equal(formWrapperPath('/Users/ada/.form', 'darwin'), '/Users/ada/.form/host.sh');
  assert.equal(formCommandLabel('/Users/ada/Form', 'darwin'), JSON.stringify('/Users/ada/Form/form'));

  const defaultLinux = nativeManifestPath('/home/ada', '/home/ada/.form', 'linux', {});
  assert.equal(defaultLinux, '/home/ada/.config/google-chrome/NativeMessagingHosts/com.form.host.json');
  const xdgLinux = nativeManifestPath('/home/ada', '/home/ada/.form', 'linux', { XDG_CONFIG_HOME: '/home/ada/.config-custom' });
  assert.equal(xdgLinux, '/home/ada/.config-custom/google-chrome/NativeMessagingHosts/com.form.host.json');
  assert.equal(formWrapperPath('/home/ada/.form', 'linux'), '/home/ada/.form/host.sh');
  assert.ok(chromeLocations('/home/ada', 'linux', {}).includes('/usr/bin/google-chrome'));

  assert.equal(
    nativeManifestPath('C:\\Users\\Ada', 'C:\\Users\\Ada\\.form', 'win32', windowsEnv),
    'C:\\Users\\Ada\\.form\\com.form.host.json',
  );
  assert.equal(formWrapperPath('C:\\Users\\Ada\\.form', 'win32'), 'C:\\Users\\Ada\\.form\\host.cmd');
  assert.equal(formCommandLabel('C:\\Users\\Ada\\Form', 'win32'), 'C:\\Users\\Ada\\Form\\form.cmd');
  assert.equal(formCommandLabel('C:\\Users\\José\\Form', 'win32'), 'C:\\Users\\José\\Form\\form.cmd');
  assert.equal(formCommandLabel("C:\\Users\\Ada O'Neil\\Form", 'win32'), "& 'C:\\Users\\Ada O''Neil\\Form\\form.cmd'");
  const winChrome = chromeLocations('C:\\Users\\Ada', 'win32', windowsEnv);
  assert.ok(winChrome.includes('C:\\Users\\Ada\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe'));
  assert.ok(winChrome.includes('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'));
});

test('places uses socketPath for Form\'s connection and keeps platform folders isolated', () => {
  const home = workspace();
  const places = findPlaces(home);
  assert.equal(places.socket, socketPath(join(home, '.form')));
  assert.equal(places.skills.shared, join(home, '.agents', 'skills'));
  assert.equal(places.skills.claude, join(home, '.claude', 'skills'));
  assert.equal(places.settings('chatgpt'), join(home, '.codex', 'config.toml'));
});

test('Windows wrappers use cmd-safe quoting, CRLF and inherited stdio', () => {
  const places = { formFolder: 'C:\\Users\\Ada 100%\\Form\\.form', platform: 'win32' };
  const text = wrapperText(places, 'C:\\Program Files\\Form', 'node', 'win32');
  assert.ok(text.startsWith('@echo off\r\n'));
  assert.ok(text.includes('setlocal DisableDelayedExpansion\r\n'));
  assert.ok(text.includes('if not defined FORM_HOME set "FORM_HOME=C:\\Users\\Ada 100%%\\Form\\.form"\r\n'));
  assert.ok(text.includes('node "C:\\Program Files\\Form\\src\\host\\main.js"\r\n'));
  assert.ok(text.endsWith('exit /b %ERRORLEVEL%\r\n'));

  const absoluteNode = wrapperText(places, 'C:\\Form', 'C:\\Program Files\\nodejs\\node.exe', 'win32');
  assert.ok(absoluteNode.includes('"C:\\Program Files\\nodejs\\node.exe"'));

  const linuxPlaces = { formFolder: "/home/ada/Ada's Form/.form", platform: 'linux' };
  const shell = wrapperText(linuxPlaces, '/opt/Form', '/usr/bin/node', 'linux');
  assert.ok(shell.startsWith('#!/bin/sh\n'));
  assert.ok(shell.includes("FORM_HOME='/home/ada/Ada'\\''s Form/.form'"));
  assert.ok(shell.includes("exec '/usr/bin/node' '/opt/Form/src/host/main.js'"));
  assert.equal(shell.includes('\r'), false);
});

test('Windows .cmd hosts run through cmd and checks preserve SystemRoot and USERPROFILE', () => {
  const invocation = commandInvocation('C:\\Users\\Ada\\Form\\.form\\host.cmd', [], {
    platform: 'win32', env: windowsEnv,
  });
  assert.equal(invocation.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(invocation.args, ['/d', '/s', '/c', '""C:\\Users\\Ada\\Form\\.form\\host.cmd""']);
  assert.equal(invocation.windowsVerbatimArguments, true);

  const direct = commandInvocation('node', ['C:\\Form\\src\\mcp\\server.js'], { platform: 'win32', env: windowsEnv });
  assert.equal(direct.command, 'node');
  assert.deepEqual(direct.args, ['C:\\Form\\src\\mcp\\server.js']);
  assert.equal(direct.windowsVerbatimArguments, false);

  const env = checkEnvironment('win32', { FORM_HOME: 'C:\\Temp\\form-check' }, windowsEnv);
  assert.deepEqual(env, { ...windowsEnv, FORM_HOME: 'C:\\Temp\\form-check' });
  const small = { SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\Ada', PATH: 'C:\\node' };
  assert.deepEqual(checkEnvironment('win32', { FORM_HOME: 'x' }, small), { ...small, FORM_HOME: 'x' });
  assert.deepEqual(checkEnvironment('linux', { FORM_HOME: '/tmp/check' }, windowsEnv), { PATH: '', FORM_HOME: '/tmp/check' });
});

test('Chrome registration reads, writes and removes only HKCU Form keys', () => {
  const manifest = 'C:\\Users\\Ada\\Form\\.form\\com.form.host.json';
  const key = 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.form.host';

  const read = fakeRun([{
    status: 0,
    stdout: `\r\nHKEY_CURRENT_USER\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.form.host\r\n    (Default)    REG_SZ    ${manifest}\r\n`,
  }]);
  assert.deepEqual(readChromeRegistration({ env: windowsEnv, run: read.run }), { kind: 'found', path: manifest });
  assert.equal(read.calls[0].command, 'C:\\Windows\\System32\\reg.exe');
  assert.deepEqual(read.calls[0].args, ['query', key, '/ve']);
  assert.equal(read.calls[0].options.env.SystemRoot, 'C:\\Windows');
  assert.equal(read.calls[0].options.windowsHide, true);

  assert.deepEqual(
    readChromeRegistration({ env: windowsEnv, run: fakeRun([{ status: 1 }]).run }),
    { kind: 'missing' },
  );

  const write = fakeRun([{ status: 0 }]);
  writeChromeRegistration(manifest, { env: windowsEnv, run: write.run });
  assert.deepEqual(write.calls[0].args, ['add', key, '/ve', '/t', 'REG_SZ', '/d', manifest, '/f']);
  assert.equal(write.calls[0].args.some((part) => /HKLM|RunAs|sudo/i.test(part)), false);

  assert.throws(
    () => writeChromeRegistration(manifest, { env: windowsEnv, run: fakeRun([{ status: 1 }]).run }),
    { code: 'chrome_registration_failed' },
  );

  const remove = fakeRun([
    { status: 0, stdout: `    (Default)    REG_SZ    ${manifest}\r\n` },
    { status: 0 },
  ]);
  assert.equal(removeChromeRegistration({ env: windowsEnv, run: remove.run }), true);
  assert.deepEqual(remove.calls[1].args, ['delete', key, '/f']);

  const alreadyGone = fakeRun([{ status: 1 }]);
  assert.equal(removeChromeRegistration({ env: windowsEnv, run: alreadyGone.run }), true);
  assert.equal(alreadyGone.calls.length, 1);

  const isolatedEnv = { ...windowsEnv, FORM_NATIVE_HOST: 'com.form.test' };
  const isolatedKey = 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.form.test';
  assert.equal(windowsRegistryKey(isolatedEnv), isolatedKey);
  const isolated = fakeRun([{ status: 0 }, { status: 0, stdout: `(Default) REG_SZ ${manifest}` }]);
  writeChromeRegistration(manifest, { env: isolatedEnv, run: isolated.run });
  readChromeRegistration({ env: isolatedEnv, run: isolated.run });
  assert.deepEqual(isolated.calls.map((call) => call.args[1]), [isolatedKey, isolatedKey]);
});

test('a Windows account with an accent in its name works', () => {
  const manifest = 'C:\\Users\\José\\.form\\com.form.host.json';
  for (const garbled of ['Jos\ufffd', 'Jos?', 'Jos,']) {
    const exact = garbled !== 'Jos,';
    const read = fakeRun([
      { status: 0, stdout: `    (Default)    REG_SZ    ${manifest.replace('José', garbled)}\r\n` },
      { status: 0, stdout: Buffer.from(manifest).toString('base64') },
    ]);
    const found = readChromeRegistration({ env: windowsEnv, run: read.run });
    assert.equal(read.calls.length, exact ? 2 : 1);
    if (exact) assert.deepEqual(found, { kind: 'found', path: manifest });
  }

  const lines = wrapperText({ formFolder: 'C:\\Users\\José\\.form' }, 'C:\\Users\\José\\Form', 'node', 'win32').split('\r\n');
  const utf8 = lines.findIndex((line) => line.startsWith('chcp 65001 <nul'));
  assert.ok(utf8 > 0 && utf8 < lines.findIndex((line) => line.includes('José')));
  assert.doesNotMatch(wrapperText({ formFolder: 'C:\\Users\\Ada\\.form' }, 'C:\\Form', 'node', 'win32'), /chcp/);
});

test('Windows registry conflicts are refused and Chrome ownership is not stolen on uninstall', () => {
  const home = workspace();
  const places = findPlaces(home, { platform: 'win32', env: windowsEnv });
  assert.throws(() => refuseConflicts(places, [], {
    readRegistration: () => ({ kind: 'error', message: 'Cannot read registration' }),
  }), { code: 'chrome_registration_failed' });
  const otherManifest = 'C:\\Other Program\\com.form.host.json';
  assert.throws(
    () => refuseConflicts(places, [], {
      readRegistration: () => ({ kind: 'found', path: otherManifest }),
    }),
    { code: 'name_taken', message: /Another program is using Form's place in Chrome/ },
  );
  assert.doesNotThrow(() => refuseConflicts(places, [], {
    readRegistration: () => ({ kind: 'found', path: places.manifest }),
  }));

  write(places.settings('chatgpt'), '[mcp_servers.form]\ncommand = "theirs"\nargs = []\n');
  assert.throws(
    () => refuseConflicts(places, ['chatgpt'], { readRegistration: () => ({ kind: 'missing' }) }),
    { code: 'name_taken', message: /Codex already has a different tool called "form"/ },
  );

  const second = findPlaces(workspace(), { platform: 'win32', env: windowsEnv });
  connectChrome(second, { register: () => {} });
  let removed = 0;
  const result = removeEverything(second, {
    readRegistration: () => ({ kind: 'found', path: otherManifest }),
    removeRegistration: () => { removed++; return true; },
  });
  assert.equal(removed, 0);
  assert.equal(result.leftovers.length, 0);
});

test('Windows setup writes .cmd and manifest, links skills, updates and removes its own registration', () => {
  const home = workspace();
  const places = findPlaces(home, { platform: 'win32', env: windowsEnv });
  /** @type {string[]} */
  const registrations = [];
  connectChrome(places, { register: (/** @type {string} */ manifest) => registrations.push(manifest) });
  installSkills(places, ['chatgpt']);
  saveRecord(places, ['chatgpt']);

  const wrapper = readFileSync(places.wrapper, 'utf8');
  assert.ok(wrapper.startsWith('@echo off\r\n'));
  assert.match(wrapper, /src[\\/]host[\\/]main\.js/);
  assert.ok(wrapper.includes(places.formFolder));
  assert.deepEqual(registrations, [places.manifest]);
  const manifest = JSON.parse(readFileSync(places.manifest, 'utf8'));
  assert.equal(manifest.path, places.wrapper);
  assert.equal(manifest.type, 'stdio');

  const skill = join(places.skills.shared, 'form');
  const setupSkill = join(places.skills.shared, 'form-setup');
  assert.equal(lstatSync(skill).isSymbolicLink(), true);
  assert.equal(samePath(realpathSync(skill), join(root, 'skill'), 'win32'), true);
  assert.equal(samePath(readlinkSync(setupSkill), join(root, 'setup-skill'), 'win32'), true);

  const first = {
    wrapper,
    manifest: readFileSync(places.manifest, 'utf8'),
    record: readFileSync(places.record, 'utf8'),
  };
  connectChrome(places, { register: (/** @type {string} */ path) => registrations.push(path) });
  installSkills(places, ['chatgpt']);
  saveRecord(places, ['chatgpt']);
  assert.deepEqual({
    wrapper: readFileSync(places.wrapper, 'utf8'),
    manifest: readFileSync(places.manifest, 'utf8'),
    record: readFileSync(places.record, 'utf8'),
  }, first);
  assert.equal(registrations.length, 2);

  let removed = 0;
  const result = removeEverything(places, {
    readRegistration: () => ({ kind: 'found', path: places.manifest }),
    removeRegistration: () => { removed++; return true; },
  });
  assert.equal(removed, 1);
  assert.deepEqual(result.leftovers, []);
  assert.equal(existsSync(places.wrapper), false);
  assert.equal(existsSync(places.manifest), false);
  assert.equal(existsSync(places.record), false);
  assert.equal(existsSync(skill), false);
  assert.equal(existsSync(setupSkill), false);
});

test('Linux setup writes an executable shell wrapper and XDG manifest, updates and uninstalls', { skip: process.platform === 'win32' && 'Needs Linux paths' }, () => {
  const home = workspace();
  const config = join(home, 'xdg config');
  const places = findPlaces(home, { platform: 'linux', env: { XDG_CONFIG_HOME: config } });
  assert.equal(places.manifest, join(config, 'google-chrome', 'NativeMessagingHosts', 'com.form.host.json'));

  connectChrome(places);
  installSkills(places, ['chatgpt']);
  saveRecord(places, ['chatgpt']);
  assert.notEqual(lstatSync(places.wrapper).mode & 0o111, 0);
  assert.ok(readFileSync(places.wrapper, 'utf8').startsWith('#!/bin/sh\n'));
  const manifest = JSON.parse(readFileSync(places.manifest, 'utf8'));
  assert.equal(manifest.path, places.wrapper);
  assert.equal(manifest.type, 'stdio');

  const first = {
    wrapper: readFileSync(places.wrapper, 'utf8'),
    manifest: readFileSync(places.manifest, 'utf8'),
    record: readFileSync(places.record, 'utf8'),
  };
  connectChrome(places);
  installSkills(places, ['chatgpt']);
  saveRecord(places, ['chatgpt']);
  assert.deepEqual({
    wrapper: readFileSync(places.wrapper, 'utf8'),
    manifest: readFileSync(places.manifest, 'utf8'),
    record: readFileSync(places.record, 'utf8'),
  }, first);

  const skill = join(places.skills.shared, 'form');
  assert.equal(lstatSync(skill).isSymbolicLink(), true);
  const result = removeEverything(places);
  assert.deepEqual(result.leftovers, []);
  assert.equal(existsSync(places.wrapper), false);
  assert.equal(existsSync(places.manifest), false);
  assert.equal(existsSync(places.record), false);
  assert.equal(existsSync(skill), false);
});

test('skills use directory links that can be removed without touching their targets', () => {
  const home = workspace();
  const target = join(home, 'source skill');
  const link = join(home, 'linked skill');
  mkdirSync(target);
  write(join(target, 'SKILL.md'), 'name: test\n');
  createDirectoryLink(target, link, process.platform);
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.equal(samePath(readlinkSync(link), target, process.platform), true);
  removeFilesystemLink(link);
  assert.equal(existsSync(link), false);
  assert.equal(existsSync(join(target, 'SKILL.md')), true);
});

test('Windows paths compare case-insensitively and ignore extended-length prefixes', () => {
  assert.equal(
    samePath('\\\\?\\C:\\Users\\Ada\\.agents\\skills\\form', 'c:/users/ada/.agents/skills/form', 'win32'),
    true,
  );
  assert.equal(samePath('/tmp/form/', '/tmp/form', 'linux'), true);
  assert.equal(samePath('C:\\Form', 'C:\\Other', 'win32'), false);
});

test('npm.cmd is run through cmd on Windows and JavaScript entrypoints use Node directly', () => {
  const linux = npmInvocation(['install', '--omit=dev'], { platform: 'linux', env: {} });
  assert.deepEqual(linux, { command: 'npm', args: ['install', '--omit=dev'], windowsVerbatimArguments: false });

  const js = npmInvocation(['install'], {
    platform: 'win32',
    env: { npm_execpath: 'C:\\node\\node_modules\\npm\\bin\\npm-cli.js', ...windowsEnv },
    execPath: 'C:\\node\\node.exe',
  });
  assert.deepEqual(js, {
    command: 'C:\\node\\node.exe',
    args: ['C:\\node\\node_modules\\npm\\bin\\npm-cli.js', 'install'],
    windowsVerbatimArguments: false,
  });

  const fallback = npmInvocation(['install', '--omit=dev'], {
    platform: 'win32',
    env: windowsEnv,
    execPath: 'C:\\node\\node.exe',
    exists: () => false,
  });
  assert.equal(fallback.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(fallback.windowsVerbatimArguments, true);
  assert.equal(fallback.args.at(-1), '""npm.cmd" "install" "--omit=dev""');

  const besideNode = npmInvocation(['install'], {
    platform: 'win32',
    env: windowsEnv,
    execPath: 'C:\\Program Files\\nodejs\\node.exe',
    exists: (path) => path === 'C:\\Program Files\\nodejs\\npm.cmd',
  });
  assert.equal(besideNode.args.at(-1), '""C:\\Program Files\\nodejs\\npm.cmd" "install""');
});

test('Linux clipboard falls back through xclip, xsel and wl-copy and is optional', () => {
  assert.deepEqual(clipboardCommands('linux', {}), [
    ['xclip', ['-selection', 'clipboard']],
    ['xsel', ['--clipboard', '--input']],
    ['wl-copy', []],
  ]);
  assert.equal(clipboardCommands('linux', { WAYLAND_DISPLAY: 'wayland-0' })[0][0], 'wl-copy');
  assert.deepEqual(clipboardCommands('win32', windowsEnv), [['C:\\Windows\\System32\\clip.exe', []]]);
  assert.deepEqual(clipboardCommands('darwin', {}), [['pbcopy', []]]);

  const text = '/home/ada/Form/extension';
  const fallback = fakeRun([{ status: 1 }, { status: 0 }]);
  assert.equal(copyText(text, { platform: 'linux', env: { DISPLAY: ':0' }, run: fallback.run }), true);
  assert.deepEqual(fallback.calls.map((call) => call.command), ['xclip', 'xsel']);
  assert.equal(fallback.calls[0].options.input, text);
  assert.deepEqual(fallback.calls[0].options.stdio, ['pipe', 'ignore', 'ignore']);

  const unavailable = fakeRun([{ status: 1 }, { status: 1 }, { status: 1 }]);
  assert.equal(copyText(text, { platform: 'linux', env: {}, run: unavailable.run }), false);
  assert.equal(unavailable.calls.length, 3);
});

test('Chrome launches the extensions page natively on each platform', () => {
  assert.deepEqual(
    launchChromeCommand('/Applications/Google Chrome.app', 'chrome://extensions', 'darwin'),
    { command: 'open', args: ['-a', '/Applications/Google Chrome.app', 'chrome://extensions'] },
  );
  assert.deepEqual(
    launchChromeCommand('/usr/bin/google-chrome', 'chrome://extensions', 'linux'),
    { command: '/usr/bin/google-chrome', args: ['chrome://extensions'] },
  );
  assert.deepEqual(
    launchChromeCommand('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'chrome://extensions', 'win32'),
    { command: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', args: ['chrome://extensions'] },
  );
});

test('Windows setup requires Node 20 or later on PATH', () => {
  assert.equal(checkNode('win32', fakeRun([{ status: 0, stdout: '20.11.0\n' }]).run).ok, true);
  const old = checkNode('win32', fakeRun([{ status: 0, stdout: '18.19.0\n' }]).run);
  assert.equal(old.ok, false);
  assert.match(old.ok ? '' : old.says, /on PATH is too old/);
  const missing = checkNode('win32', fakeRun([{ status: 1 }]).run);
  assert.equal(missing.ok, false);
  assert.match(missing.ok ? '' : missing.says, /isn't available on PATH/);
  assert.deepEqual(nodeOnPath({ run: fakeRun([{ status: 0, stdout: '22.1.0\n' }]).run }), { ok: true, version: '22.1.0' });
  assert.deepEqual(nodeOnPath({ run: fakeRun([{ status: 1 }]).run }), { ok: false, version: null });
});

test('non-Mac platforms support Codex without requiring the ChatGPT app', () => {
  assert.equal(AGENTS.chatgpt.name, 'ChatGPT');
  assert.equal(agentName('chatgpt', 'darwin'), 'ChatGPT');
  assert.equal(agentName('chatgpt', 'linux'), 'Codex');
  assert.equal(agentName('chatgpt', 'win32'), 'Codex');
  assert.equal(agentRestart('chatgpt', 'win32'), 'Restart Codex.');
  assert.equal(agentNamed('codex'), 'chatgpt');
});

test("Windows uses Node from PATH, or the whole address of the copy Form downloaded", () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\Ada\\AppData\\Local' };
  const own = 'C:\\Users\\Ada\\AppData\\Local\\Form\\node\\node.exe';
  assert.equal(stableNode(own, 'win32', env), own);
  assert.equal(stableNode('C:\\Program Files\\nodejs\\node.exe', 'win32', env), 'node');
});
