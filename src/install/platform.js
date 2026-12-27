/** Locations and commands that differ between macOS, Linux and Windows. */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, realpathSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { HOST_NAME } from '../shared/paths.js';

/**
 * @typedef {{status: number | null, stdout?: any, stderr?: any, error?: any}} RunResult
 * @typedef {(command: string, args: string[], options?: Record<string, any>) => RunResult} Runner
 * @typedef {{platform?: string, env?: Record<string, string | undefined>}} PlatformOptions
 * @typedef {{kind: 'found', path: string} | {kind: 'missing'} | {kind: 'error', message: string}} Registration
 */

export const SUPPORTED_PLATFORMS = ['darwin', 'linux', 'win32'];

/** @param {string} platform */
export function isSupportedPlatform(platform = process.platform) {
  return SUPPORTED_PLATFORMS.includes(platform);
}

/** @type {Runner} */
const runSync = (command, args, options) => {
  /** @type {any} */
  const result = spawnSync(command, args, options);
  return result;
};

/** @param {Runner} [run] @returns {Runner} */
const executor = (run) => run ?? runSync;

/**
 * Uses Windows separators for Windows strings, while still allowing tests on
 * macOS and Linux to point Windows-specific operations at a temporary folder.
 *
 * @param {string} platform
 * @param {string} sample
 */
export function pathsFor(platform = process.platform, sample = '') {
  const windowsPath = platform === 'win32'
    && (sample.includes('\\') || /^[A-Za-z]:/.test(sample) || !sample.startsWith('/'));
  return windowsPath ? win32 : posix;
}

/** @param {string} platform @param {string} base @param {...string} parts */
export function joinPath(platform, base, ...parts) {
  return pathsFor(platform, base).join(base, ...parts);
}

/** @param {string} platform @param {string} path */
export function dirnamePath(platform, path) {
  return pathsFor(platform, path).dirname(path);
}

/** @param {Record<string, string | undefined>} env @param {string} name */
function envValue(env, name) {
  if (env[name] !== undefined) return env[name];
  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

/** @param {Record<string, string | undefined>} env */
function systemRoot(env) {
  return envValue(env, 'SystemRoot') || envValue(env, 'WINDIR');
}

/** @param {Record<string, string | undefined>} env */
export function windowsCommandInterpreter(env = process.env) {
  const root = systemRoot(env);
  return envValue(env, 'ComSpec') || envValue(env, 'COMSPEC') || (root ? win32.join(root, 'System32', 'cmd.exe') : 'cmd.exe');
}

export function windowsRegistryKey(env = process.env) {
  return `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${envValue(env, 'FORM_NATIVE_HOST') || HOST_NAME}`;
}

/** @param {string} home @param {string} platform @param {Record<string, string | undefined>} env */
export function chromeLocations(home, platform = process.platform, env = process.env) {
  if (platform === 'darwin') {
    const apps = envValue(env, 'FORM_APPS_FOLDER')?.split(':') ?? ['/Applications', posix.join(home, 'Applications')];
    return apps.map((folder) => posix.join(folder, 'Google Chrome.app'));
  }
  if (platform === 'linux') {
    const custom = (envValue(env, 'FORM_APPS_FOLDER') || '').split(':').filter(Boolean).flatMap((folder) => [
      posix.join(folder, 'google-chrome'),
      posix.join(folder, 'google-chrome-stable'),
      posix.join(folder, 'chrome'),
    ]);
    return [
      ...custom,
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/opt/google/chrome/google-chrome',
      '/snap/bin/google-chrome',
    ];
  }
  if (platform === 'win32') {
    const custom = (envValue(env, 'FORM_APPS_FOLDER') || '').split(';').filter(Boolean);
    const customChrome = custom.flatMap((folder) => [
      win32.join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      win32.join(folder, 'chrome.exe'),
      win32.join(folder, 'Google Chrome.app'),
    ]);
    const local = envValue(env, 'LOCALAPPDATA') ?? joinPath(platform, home, 'AppData', 'Local');
    const programFiles = envValue(env, 'ProgramFiles') ?? 'C:\\Program Files';
    const programFilesX86 = envValue(env, 'ProgramFiles(x86)') ?? 'C:\\Program Files (x86)';
    return [...customChrome, ...[local, programFiles, programFilesX86].map((folder) =>
      pathsFor(platform, folder).join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'))];
  }
  return [];
}

/** @param {string} home @param {string} formFolder @param {string} platform @param {Record<string, string | undefined>} env */
export function nativeManifestPath(home, formFolder, platform = process.platform, env = process.env) {
  if (platform === 'linux') {
    const config = envValue(env, 'XDG_CONFIG_HOME') || posix.join(home, '.config');
    return posix.join(config, 'google-chrome', 'NativeMessagingHosts', `${HOST_NAME}.json`);
  }
  if (platform === 'win32') return joinPath(platform, formFolder, `${HOST_NAME}.json`);
  return posix.join(home, 'Library/Application Support/Google/Chrome/NativeMessagingHosts', `${HOST_NAME}.json`);
}

/** @param {string} formFolder @param {string} platform */
export function formWrapperPath(formFolder, platform = process.platform) {
  return joinPath(platform, formFolder, platform === 'win32' ? 'host.cmd' : 'host.sh');
}

/** @param {string} root @param {string} platform */
export function formCommandPath(root, platform = process.platform) {
  return joinPath(platform, root, platform === 'win32' ? 'form.cmd' : 'form');
}

/**
 * The command as people type it. PowerShell only runs a quoted path after `&`,
 * so a Windows path stays unquoted unless it has to be quoted.
 *
 * @param {string} root
 * @param {string} platform
 */
export function formCommandLabel(root, platform = process.platform) {
  const path = formCommandPath(root, platform);
  if (platform !== 'win32') return JSON.stringify(path);
  return /^[\p{L}\p{N}\\/:._~-]+$/u.test(path) ? path : `& '${path.replaceAll("'", "''")}'`;
}

/**
 * The path to this Node that lasts longest. Homebrew keeps each version in its
 * own folder and deletes it on upgrade, but its links always lead to the latest.
 * Windows launches Node from PATH, which setup checks is version 20 or later.
 *
 * @param {string} [running]
 * @param {string} [platform]
 */
export function stableNode(running = realpathSync(process.execPath), platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    // The copy install.ps1 downloads isn't on PATH, so it needs its whole address.
    const local = envValue(env, 'LOCALAPPDATA');
    return local && samePath(running, win32.join(local, 'Form', 'node', 'node.exe'), platform) ? running : 'node';
  }
  const [, prefix, formula] = running.match(/^(.*)\/Cellar\/([^/]+)\//) ?? [];
  const links = ['/opt/homebrew/bin/node', '/usr/local/bin/node'];
  if (prefix) links.push(`${prefix}/opt/${formula}/bin/node`);
  return links.find((link) => existsSync(link) && realpathSync(link) === running) ?? running;
}

/** @param {Record<string, string | undefined>} env */
function windowsRegExe(env) {
  const root = systemRoot(env);
  return root ? win32.join(root, 'System32', 'reg.exe') : 'reg.exe';
}

/**
 * Reads the registration through PowerShell. reg.exe answers in the console's
 * code page, which garbles names such as C:\\Users\\José.
 *
 * @param {string} registryKey
 * @param {Record<string, string | undefined>} env
 * @param {Runner} [run]
 * @returns {Registration}
 */
function readExactRegistration(registryKey, env, run) {
  const root = systemRoot(env);
  const powershell = root ? win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';
  const key = registryKey.replace(/^HKCU\\/, 'Registry::HKEY_CURRENT_USER\\').replaceAll("'", "''");
  const script = `$ErrorActionPreference = 'Stop'; $path = [string](Get-Item -LiteralPath '${key}').GetValue(''); `
    + '[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($path)))';
  const result = executor(run)(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', env, windowsHide: true,
  });
  const path = Buffer.from(String(result.stdout ?? '').trim(), 'base64').toString('utf8');
  return !result.error && result.status === 0 && path
    ? { kind: 'found', path }
    : { kind: 'error', message: "Chrome's registration couldn't be read." };
}

/**
 * Reads Chrome's per-user native messaging registration.
 *
 * @param {{key?: string, env?: Record<string, string | undefined>, run?: Runner}} [options]
 * @returns {Registration}
 */
export function readChromeRegistration({ key, env = process.env, run } = {}) {
  const registryKey = key ?? windowsRegistryKey(env);
  const result = executor(run)(windowsRegExe(env), ['query', registryKey, '/ve'], {
    encoding: 'utf8', env, windowsHide: true,
  });
  if (result.error) return { kind: 'error', message: String(result.error.message ?? result.error) };
  if (result.status !== 0) return { kind: 'missing' };
  for (const line of String(result.stdout ?? '').split(/\r?\n/)) {
    const match = line.match(/\bREG_(?:EXPAND_)?SZ\s+(.*)$/i);
    if (!match) continue;
    const path = match[1].trimEnd();
    // A path can't contain "?", so one here stands for a letter reg.exe couldn't print.
    return /[^\x20-\x7e]|\?/.test(path) ? readExactRegistration(registryKey, env, run) : { kind: 'found', path };
  }
  return { kind: 'error', message: "Chrome's registration didn't name a manifest." };
}

/**
 * Registers Form for Chrome in the current user's registry. Never needs admin.
 *
 * @param {string} manifest
 * @param {{key?: string, env?: Record<string, string | undefined>, run?: Runner}} [options]
 */
export function writeChromeRegistration(manifest, { key, env = process.env, run } = {}) {
  const registryKey = key ?? windowsRegistryKey(env);
  const result = executor(run)(windowsRegExe(env), ['add', registryKey, '/ve', '/t', 'REG_SZ', '/d', manifest, '/f'], {
    encoding: 'utf8', env, windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    throw new FormError('chrome_registration_failed', "Form couldn't tell Chrome where to find it. Try running setup again.");
  }
}

/**
 * Removes Form's per-user Chrome registration.
 *
 * @param {{key?: string, env?: Record<string, string | undefined>, run?: Runner}} [options]
 */
export function removeChromeRegistration({ key, env = process.env, run } = {}) {
  const registryKey = key ?? windowsRegistryKey(env);
  const found = readChromeRegistration({ key: registryKey, env, run });
  if (found.kind === 'missing') return true;
  if (found.kind === 'error') return false;
  const result = executor(run)(windowsRegExe(env), ['delete', registryKey, '/f'], {
    encoding: 'utf8', env, windowsHide: true,
  });
  return !result.error && result.status === 0;
}

/**
 * @param {string} file
 * @param {string[]} args
 * @param {{platform?: string, env?: Record<string, string | undefined>}} [options]
 */
export function commandInvocation(file, args, { platform = process.platform, env = process.env } = {}) {
  if (platform !== 'win32' || !/\.(?:cmd|bat)$/i.test(file)) {
    return { command: file, args: [...args], windowsVerbatimArguments: false };
  }
  const line = [file, ...args].map((part) => `"${part}"`).join(' ');
  return {
    command: windowsCommandInterpreter(env),
    args: ['/d', '/s', '/c', `"${line}"`],
    windowsVerbatimArguments: true,
  };
}

/**
 * @param {string} platform
 * @param {Record<string, string | undefined>} extra
 * @param {Record<string, string | undefined>} [base]
 */
export function checkEnvironment(platform = process.platform, extra = {}, base = process.env) {
  return platform === 'win32' ? { ...base, ...extra } : { PATH: '', ...extra };
}

/**
 * Windows wrappers and agent settings start Node from PATH.
 *
 * @param {{env?: Record<string, string | undefined>, run?: Runner}} [options]
 * @returns {{ok: true, version: string} | {ok: false, version: null}}
 */
export function nodeOnPath({ env = process.env, run } = {}) {
  const result = executor(run)('node', ['-p', 'process.versions.node'], {
    encoding: 'utf8', env, windowsHide: true,
  });
  if (result.error || result.status !== 0) return { ok: false, version: null };
  const version = String(result.stdout ?? '').trim();
  return version ? { ok: true, version } : { ok: false, version: null };
}

/**
 * @param {string[]} args
 * @param {{platform?: string, env?: Record<string, string | undefined>, execPath?: string, exists?: (path: string) => boolean}} [options]
 */
export function npmInvocation(args, {
  platform = process.platform, env = process.env, execPath = process.execPath, exists = existsSync,
} = {}) {
  const npm = envValue(env, 'npm_execpath');
  if (npm?.endsWith('.js')) return { command: execPath, args: [npm, ...args], windowsVerbatimArguments: false };
  if (platform !== 'win32') return { command: 'npm', args: [...args], windowsVerbatimArguments: false };
  const besideNode = execPath ? joinPath(platform, dirnamePath(platform, execPath), 'npm.cmd') : '';
  const selected = npm && /\.(?:cmd|bat)$/i.test(npm) ? npm : besideNode && exists(besideNode) ? besideNode : 'npm.cmd';
  return commandInvocation(selected, args, { platform, env });
}

/**
 * @param {string} platform
 * @param {Record<string, string | undefined>} env
 * @returns {Array<[string, string[]]>}
 */
export function clipboardCommands(platform = process.platform, env = process.env) {
  if (platform === 'darwin') return [['pbcopy', []]];
  if (platform === 'win32') {
    const root = systemRoot(env);
    return [[root ? win32.join(root, 'System32', 'clip.exe') : 'clip.exe', []]];
  }
  if (platform === 'linux') {
    /** @type {Array<[string, string[]]>} */
    const x11 = [['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]];
    /** @type {Array<[string, string[]]>} */
    const wayland = [['wl-copy', []]];
    const waylandSession = Boolean(envValue(env, 'WAYLAND_DISPLAY')) || envValue(env, 'XDG_SESSION_TYPE') === 'wayland';
    return waylandSession ? [...wayland, ...x11] : [...x11, ...wayland];
  }
  return [];
}

/**
 * Copies text when the platform has a clipboard command. Failure is optional.
 *
 * @param {string} text
 * @param {{platform?: string, env?: Record<string, string | undefined>, run?: Runner}} [options]
 */
export function copyText(text, { platform = process.platform, env = process.env, run } = {}) {
  for (const [command, args] of clipboardCommands(platform, env)) {
    const result = executor(run)(command, args, {
      input: text, encoding: 'utf8', stdio: ['pipe', 'ignore', 'ignore'], env, windowsHide: true, timeout: 5000,
    });
    if (!result.error && result.status === 0) return true;
  }
  return false;
}

/** @param {string} chrome @param {string} url @param {string} platform */
export function launchChromeCommand(chrome, url = 'chrome://extensions', platform = process.platform) {
  return platform === 'darwin'
    ? { command: 'open', args: ['-a', chrome, url] }
    : { command: chrome, args: [url] };
}

/**
 * Opens Chrome without waiting for the browser to exit on Linux and Windows.
 *
 * @param {string} chrome
 * @param {string} url
 * @param {{platform?: string, env?: Record<string, string | undefined>}} [options]
 */
export async function launchChrome(chrome, url = 'chrome://extensions', {
  platform = process.platform, env = process.env,
} = {}) {
  const invocation = launchChromeCommand(chrome, url, platform);
  if (platform === 'darwin') {
    const result = runSync(invocation.command, invocation.args, { stdio: 'ignore', env });
    return !result.error && result.status === 0;
  }
  return new Promise((resolve) => {
    const child = spawn(invocation.command, invocation.args, {
      detached: true, stdio: 'ignore', env, windowsHide: true,
    });
    let settled = false;
    const finish = (/** @type {boolean} */ ok) => {
      if (settled) return;
      settled = true;
      if (ok) child.unref();
      resolve(ok);
    };
    child.once('error', () => finish(false));
    child.once('spawn', () => finish(true));
  });
}

/** @param {string} text */
const quoteShell = (text) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * @param {{formFolder: string, platform?: string}} places
 * @param {string} root
 * @param {string} [node]
 * @param {string} [platform]
 */
export function wrapperText(places, root, node = stableNode(), platform = places.platform ?? process.platform) {
  if (platform === 'win32') {
    const literal = (/** @type {string} */ text) => text.replaceAll('%', '%%');
    const quoted = (/** @type {string} */ text) => `"${literal(text)}"`;
    const executable = /^[A-Za-z0-9_.-]+$/.test(node) ? node : quoted(node);
    const lines = [
      `if not defined FORM_HOME set "FORM_HOME=${literal(places.formFolder)}"`,
      `${executable} ${quoted(joinPath(platform, root, 'src', 'host', 'main.js'))}`,
      'exit /b %ERRORLEVEL%',
      '',
    ];
    // cmd reads this file in the computer's own code page unless it's told it's UTF-8.
    // Its input comes from nul because Chrome's messages are already waiting on stdin.
    if (/[^\x00-\x7f]/.test(lines.join(''))) lines.unshift('chcp 65001 <nul >nul 2>nul');
    return ['@echo off', 'setlocal DisableDelayedExpansion', ...lines].join('\r\n');
  }
  return `#!/bin/sh
# Chrome runs this to start Form's connector. Setup writes it, so don't edit it.
if [ -z "$FORM_HOME" ]; then FORM_HOME=${quoteShell(places.formFolder)}; fi
export FORM_HOME
exec ${quoteShell(node)} ${quoteShell(joinPath(platform, root, 'src', 'host', 'main.js'))}
`;
}

/** @param {string} path @param {string} platform */
export function comparablePath(path, platform = process.platform) {
  let result = path;
  if (platform === 'win32') {
    result = result.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/i, '').replaceAll('/', '\\');
    result = result.replace(/\\+$/, '').toLowerCase();
    return /^[a-z]:$/.test(result) ? `${result}\\` : result;
  }
  result = result.replace(/\/+$/, '');
  return result || '/';
}

/** @param {string} left @param {string} right @param {string} platform */
export function samePath(left, right, platform = process.platform) {
  return comparablePath(left, platform) === comparablePath(right, platform);
}

/** @param {string} target @param {string} path @param {string} platform */
export function createDirectoryLink(target, path, platform = process.platform) {
  if (platform === 'win32') symlinkSync(target, path, 'junction');
  else symlinkSync(target, path);
}

/** @param {string} path */
export function removeFilesystemLink(path) {
  try {
    unlinkSync(path);
  } catch (/** @type {any} */ error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES' && error.code !== 'EISDIR') throw error;
    rmdirSync(path);
  }
}

/** @param {string} platform */
export function chromeMissingMessage(platform = process.platform) {
  return platform === 'darwin'
    ? "Google Chrome isn't in your Applications folder."
    : "Google Chrome isn't installed.";
}
