import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const COMMAND_TIMEOUT_MS = 5000;
const TASKLIST_ARGS = ['/FI', 'IMAGENAME eq chrome.exe', '/FO', 'CSV', '/NH'];
const LINUX_CHROME_NAMES = new Set(['chrome', 'google-chrome', 'google-chrome-stable', 'google-chrome-s']);

/**
 * @param {string} command
 * @param {string[]} args
 * @returns {Promise<{error: import('node:child_process').ExecException | null, stdout: string}>}
 */
function run(command, args) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => resolve({ error, stdout: typeof stdout === 'string' ? stdout : '' }),
    );
  });
}

/** @param {string} stdout */
function tasklistHasChrome(stdout) {
  return stdout.split(/\r?\n/).some((line) => /^\s*"?chrome\.exe"?(?:\s*,|\s|$)/i.test(line));
}

/** @returns {Promise<boolean>} */
async function macChromeIsRunning() {
  let result = await run('pgrep', ['-x', 'Google Chrome']);
  if (result.error?.code === 'ENOENT') result = await run('/usr/bin/pgrep', ['-x', 'Google Chrome']);
  return !result.error;
}

/** @returns {Promise<boolean>} */
async function windowsChromeIsRunning() {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  let result = await run(join(root, 'System32', 'tasklist.exe'), TASKLIST_ARGS);
  if (result.error?.code === 'ENOENT') result = await run('tasklist', TASKLIST_ARGS);
  return !result.error && tasklistHasChrome(result.stdout);
}

/** @returns {Promise<boolean>} */
async function linuxProcHasChrome() {
  let entries;
  try {
    entries = await readdir('/proc');
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const name = (await readFile(`/proc/${entry}/comm`, 'utf8')).trim();
      if (LINUX_CHROME_NAMES.has(name)) return true;
    } catch {
      // A process can exit while its folder is being read.
    }
  }
  return false;
}

/** @returns {Promise<boolean>} */
async function linuxChromeIsRunning() {
  for (const command of ['pgrep', '/usr/bin/pgrep', '/bin/pgrep']) {
    const result = await run(command, ['-x', 'chrome']);
    if (result.error?.code === 'ENOENT') continue;
    return !result.error;
  }
  return linuxProcHasChrome();
}

/**
 * Whether Google Chrome is running. Missing system commands count as not running.
 * @returns {Promise<boolean>}
 */
export async function chromeIsRunning() {
  if (process.platform === 'darwin') return macChromeIsRunning();
  if (process.platform === 'win32') return windowsChromeIsRunning();
  if (process.platform === 'linux') return linuxChromeIsRunning();
  return false;
}
