/** Passwords in the operating system's own protected store: Keychain, Secret Service, or user-bound DPAPI. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FormError } from '../../extension/shared/peer.js';
import { formHome } from '../shared/paths.js';
import { writeAtomic } from './files.js';

const SECURITY = '/usr/bin/security';
const NOT_FOUND = 44;
/** The copy install.sh puts in Form's folder when Linux doesn't have one. */
const OWN_SECRET_TOOL = fileURLToPath(new URL('../../.tools/usr/bin/secret-tool', import.meta.url));
const secretTool = () => (existsSync(OWN_SECRET_TOOL) ? OWN_SECRET_TOOL : 'secret-tool');
const LIMIT_MS = 60_000;
const PS_PREFIX = 'FORM:';
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const PS_PROTECT = [
  '$ErrorActionPreference = "Stop"',
  'Add-Type -AssemblyName System.Security',
  '$raw = [Console]::In.ReadToEnd().Trim()',
  '$bytes = [Convert]::FromBase64String($raw)',
  '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
  '$out = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope)',
  `[Console]::Out.Write("${PS_PREFIX}" + [Convert]::ToBase64String($out))`,
].join('; ');

const PS_UNPROTECT = [
  '$ErrorActionPreference = "Stop"',
  'Add-Type -AssemblyName System.Security',
  '$raw = [Console]::In.ReadToEnd().Trim()',
  '$bytes = [Convert]::FromBase64String($raw)',
  '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
  '$out = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, $scope)',
  `[Console]::Out.Write("${PS_PREFIX}" + [Convert]::ToBase64String($out))`,
].join('; ');

/** @typedef {{code: number | null, stdout: Buffer, stderr: Buffer}} CommandResult */
/** @typedef {(command: string, args: string[], input?: string | Buffer) => Promise<CommandResult> | CommandResult} CommandRunner */
/** @typedef {{account: string, password: string, label: string}} VaultItem */
/** @typedef {{version: 1, items: VaultItem[]}} VaultData */
/** @typedef {{platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, home?: string, run?: CommandRunner}} VaultOptions */
/** @typedef {{
 *   platform: NodeJS.Platform,
 *   env: () => NodeJS.ProcessEnv,
 *   home: () => string,
 *   service: () => string,
 *   run: CommandRunner,
 *   problem: () => FormError,
 * }} VaultContext */

/** @param {Buffer | string | undefined} value */
const bytes = (value) => (Buffer.isBuffer(value) ? value : Buffer.from(value ?? ''));

/** @param {NodeJS.Platform} platform */
function problemFor(platform) {
  if (platform === 'darwin') {
    return new FormError('keychain_unavailable', "Form couldn't use Keychain. Ask the Applicant to unlock their Mac's Keychain, then try again.");
  }
  if (platform === 'linux') {
    return new FormError('keychain_unavailable', "Form couldn't use the system keyring. Ask the Applicant to unlock their keyring, then try again.");
  }
  if (platform === 'win32') {
    return new FormError('keychain_unavailable', "Form couldn't use Windows secure storage. Ask the Applicant to sign in to Windows and try again.");
  }
  return new FormError('keychain_unavailable', "Form couldn't use a password store on this system. Ask the Applicant to try again.");
}

/**
 * Runs a helper without placing any secret in its arguments. @param {string} command @param {string[]} args @param {string | Buffer} [input]
 * @returns {Promise<CommandResult>}
 */
function runCommand(command, args, input = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: LIMIT_MS, windowsHide: true });
    /** @type {Buffer[]} */
    const stdout = [];
    /** @type {Buffer[]} */
    const stderr = [];
    child.stdout.on('data', (/** @type {Buffer} */ chunk) => stdout.push(chunk));
    child.stderr.on('data', (/** @type {Buffer} */ chunk) => stderr.push(chunk));
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) }));
    child.stdin.end(input);
  });
}

/**
 * @param {VaultContext} context @param {string} command @param {string[]} args @param {string | Buffer} [input]
 * @returns {Promise<CommandResult>}
 */
async function call(context, command, args, input = '') {
  try {
    const result = await context.run(command, args, input);
    return { code: result.code, stdout: bytes(result.stdout), stderr: bytes(result.stderr) };
  } catch {
    throw context.problem();
  }
}

/** @param {string} text @param {VaultContext} context */
function quote(text, context) {
  if (/[\u0000-\u001f\u007f]/.test(text)) throw context.problem();
  return `"${text.replace(/["\\]/g, '\\$&')}"`;
}

/** @param {VaultContext} context @param {string} account */
async function macRead(context, account) {
  const { code, stderr } = await call(context, SECURITY, ['find-generic-password', '-a', account, '-s', context.service(), '-g']);
  if (code === NOT_FOUND) return null;
  const [, hex, plain] = /^password: (?:0x([0-9A-F]+) .*|"(.*)")$/m.exec(stderr.toString('utf8')) ?? [];
  if (code !== 0 || (hex === undefined && plain === undefined)) throw context.problem();
  return hex === undefined ? plain : Buffer.from(hex, 'hex').toString('utf8');
}

/** @param {VaultContext} context @param {string} account @param {string} password @param {string} label */
async function macSave(context, account, password, label) {
  const hex = Buffer.from(password, 'utf8').toString('hex');
  const command = `add-generic-password -U -a ${quote(account, context)} -s ${quote(context.service(), context)} -l ${quote(label, context)} -X ${hex}\n`;
  await call(context, SECURITY, ['-i'], command);
  if ((await macRead(context, account)) !== password) throw context.problem();
}

/** @param {VaultContext} context @param {string} account */
async function macRemove(context, account) {
  const { code } = await call(context, SECURITY, ['delete-generic-password', '-a', account, '-s', context.service()]);
  if (code !== 0 && code !== NOT_FOUND) throw context.problem();
}

/** @param {CommandResult} result */
const notFound = (result) =>
  result.code === 1
  && result.stdout.length === 0
  && (result.stderr.length === 0 || /\bno such secret item\b/i.test(result.stderr.toString('utf8')));

/** @param {VaultContext} context @param {string} account */
async function linuxRead(context, account) {
  const result = await call(context, secretTool(), ['lookup', 'service', context.service(), 'account', account]);
  if (notFound(result)) return null;
  if (result.code !== 0) throw context.problem();
  return result.stdout.toString('utf8');
}

/** @param {VaultContext} context @param {string} account @param {string} password @param {string} label */
async function linuxSave(context, account, password, label) {
  const result = await call(context, secretTool(), ['store', '--label', label, 'service', context.service(), 'account', account], password);
  if (result.code !== 0) throw context.problem();
  if ((await linuxRead(context, account)) !== password) throw context.problem();
}

/** @param {VaultContext} context @param {string} account */
async function linuxRemove(context, account) {
  const result = await call(context, secretTool(), ['clear', 'service', context.service(), 'account', account]);
  if (result.code === 0 || notFound(result)) return;
  throw context.problem();
}

/** @param {VaultContext} context */
function powershell(context) {
  const env = context.env();
  const root = env.SystemRoot ?? env.SYSTEMROOT;
  return root ? join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';
}

/** @param {VaultContext} context @param {string} script @param {string} input */
async function dpapi(context, script, input) {
  const result = await call(context, powershell(context), ['-NoProfile', '-NonInteractive', '-Command', script], input);
  if (result.code !== 0) throw context.problem();
  const output = result.stdout.toString('ascii').trim();
  if (!output.startsWith(PS_PREFIX)) throw context.problem();
  const encoded = output.slice(PS_PREFIX.length);
  if (!BASE64.test(encoded)) throw context.problem();
  return Buffer.from(encoded, 'base64');
}

/** @param {VaultContext} context */
function vaultPath(context) {
  const namespace = createHash('sha256').update(context.service(), 'utf8').digest('hex').slice(0, 32);
  return join(context.home(), 'vault', `${namespace}.dpapi`);
}

/** @param {any} value @param {VaultContext} context @returns {VaultData} */
function readVaultData(value, context) {
  if (!value || value.version !== 1 || !Array.isArray(value.items)) throw context.problem();
  const items = value.items.map((/** @type {any} */ item) => {
    if (!item || typeof item.account !== 'string' || typeof item.password !== 'string' || typeof item.label !== 'string') {
      throw context.problem();
    }
    return { account: item.account, password: item.password, label: item.label };
  });
  return { version: 1, items };
}

/** @param {VaultContext} context @param {VaultData} data */
async function encryptVault(context, data) {
  const plain = Buffer.from(JSON.stringify(data), 'utf8');
  const encrypted = await dpapi(context, PS_PROTECT, plain.toString('base64'));
  if (!encrypted.length) throw context.problem();
  return encrypted;
}

/** @param {VaultContext} context @param {Buffer} encrypted */
async function decryptVault(context, encrypted) {
  if (!encrypted.length) throw context.problem();
  const plain = await dpapi(context, PS_UNPROTECT, encrypted.toString('base64'));
  let value;
  try {
    value = JSON.parse(plain.toString('utf8'));
  } catch {
    throw context.problem();
  }
  return readVaultData(value, context);
}

/** @param {VaultContext} context @returns {Promise<VaultData | null>} */
async function winReadVault(context) {
  let encrypted;
  try {
    encrypted = readFileSync(vaultPath(context));
  } catch (/** @type {any} */ error) {
    if (error?.code === 'ENOENT') return null;
    throw context.problem();
  }
  return decryptVault(context, encrypted);
}

/** @param {VaultContext} context @param {VaultData} data */
async function winWriteVault(context, data) {
  const encrypted = await encryptVault(context, data);
  const path = vaultPath(context);
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  writeAtomic(path, encrypted);
}

/** @param {VaultContext} context @param {string} account @returns {Promise<string | null>} */
async function winRead(context, account) {
  const data = await winReadVault(context);
  return data?.items.find((item) => item.account === account)?.password ?? null;
}

/** @param {VaultContext} context @param {string} account @param {string} password @param {string} label */
async function winSave(context, account, password, label) {
  const current = (await winReadVault(context)) ?? /** @type {VaultData} */ ({ version: 1, items: [] });
  /** @type {VaultData} */
  const data = {
    version: 1,
    items: [...current.items.filter((item) => item.account !== account), { account, password, label }],
  };
  await winWriteVault(context, data);
  const saved = (await winReadVault(context))?.items.find((item) => item.account === account)?.password;
  if (saved !== password) throw context.problem();
}

/** @param {VaultContext} context @param {string} account */
async function winRemove(context, account) {
  const current = await winReadVault(context);
  if (!current) return;
  const remaining = current.items.filter((item) => item.account !== account);
  if (remaining.length === current.items.length) return;
  if (!remaining.length) {
    const path = vaultPath(context);
    try {
      rmSync(path, { force: true });
    } catch {
      throw context.problem();
    }
    return;
  }
  await winWriteVault(context, { version: 1, items: remaining });
}

/** @param {NodeJS.Platform} [platform] */
export function storeName(platform = process.platform) {
  if (platform === 'darwin') return 'Keychain';
  if (platform === 'linux') return 'the system keyring';
  if (platform === 'win32') return 'Windows secure storage';
  return 'the system password store';
}

/**
 * @param {VaultOptions} [options]
 * @returns {{
 *   savePassword: (account: string, password: string, label: string) => Promise<void>,
 *   readPassword: (account: string) => Promise<string | null>,
 *   removePassword: (account: string) => Promise<void>,
 * }}
 */
export function createPlatformVault(options = {}) {
  /** @type {Promise<void>} */
  let queue = Promise.resolve();

  /**
   * @template T @param {() => Promise<T>} work @returns {Promise<T>}
   */
  const serial = (work) => {
    const run = queue.then(work, work);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  /** @returns {VaultContext} */
  const context = () => {
    const platform = options.platform ?? process.platform;
    const env = options.env ?? process.env;
    return {
      platform,
      env: () => env,
      home: () => options.home ?? formHome(),
      service: () => env.FORM_KEYCHAIN_SERVICE || 'Form',
      run: options.run ?? runCommand,
      problem: () => problemFor(platform),
    };
  };

  /**
   * @template T @param {() => Promise<T>} work @returns {Promise<T>}
   */
  const safe = async (work) => {
    try {
      return await work();
    } catch {
      throw context().problem();
    }
  };

  return {
    /** @param {string} account @param {string} password @param {string} label */
    savePassword(account, password, label) {
      return serial(() => safe(async () => {
        const current = context();
        if (current.platform === 'darwin') return macSave(current, account, password, label);
        if (current.platform === 'linux') return linuxSave(current, account, password, label);
        if (current.platform === 'win32') return winSave(current, account, password, label);
        throw current.problem();
      }));
    },

    /** @param {string} account @returns {Promise<string | null>} */
    readPassword(account) {
      return serial(() => safe(async () => {
        const current = context();
        if (current.platform === 'darwin') return macRead(current, account);
        if (current.platform === 'linux') return linuxRead(current, account);
        if (current.platform === 'win32') return winRead(current, account);
        throw current.problem();
      }));
    },

    /** @param {string} account @returns {Promise<void>} */
    removePassword(account) {
      return serial(() => safe(async () => {
        const current = context();
        if (current.platform === 'darwin') return macRemove(current, account);
        if (current.platform === 'linux') return linuxRemove(current, account);
        if (current.platform === 'win32') return winRemove(current, account);
        throw current.problem();
      }));
    },
  };
}

const defaultVault = createPlatformVault();

/** @param {string} account @param {string} password @param {string} label */
export function savePassword(account, password, label) {
  return defaultVault.savePassword(account, password, label);
}

/** @param {string} account @returns {Promise<string | null>} */
export function readPassword(account) {
  return defaultVault.readPassword(account);
}

/** @param {string} account */
export function removePassword(account) {
  return defaultVault.removePassword(account);
}
