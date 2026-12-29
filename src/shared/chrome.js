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

/** @typedef {'running' | 'closed' | 'unknown'} ChromeState `unknown` means the computer couldn't say. */

/**
 * pgrep answers 1 when it looked and found nothing. Anything else that isn't a match means it couldn't look.
 * @param {import('node:child_process').ExecException | null} error
 * @returns {ChromeState}
 */
function pgrepState(error) {
  if (!error) return 'running';
  return error.code === 1 ? 'closed' : 'unknown';
}

/** @returns {Promise<ChromeState>} */
async function macChromeState() {
  let result = await run('pgrep', ['-x', 'Google Chrome']);
  if (result.error?.code === 'ENOENT') result = await run('/usr/bin/pgrep', ['-x', 'Google Chrome']);
  return pgrepState(result.error);
}

/** @returns {Promise<ChromeState>} */
async function windowsChromeState() {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  let result = await run(join(root, 'System32', 'tasklist.exe'), TASKLIST_ARGS);
  if (result.error?.code === 'ENOENT') result = await run('tasklist', TASKLIST_ARGS);
  if (result.error) return 'unknown';
  return tasklistHasChrome(result.stdout) ? 'running' : 'closed';
}

/** @returns {Promise<ChromeState>} */
async function linuxProcState() {
  let entries;
  try {
    entries = await readdir('/proc');
  } catch {
    return 'unknown';
  }
  let looked = false;
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const name = (await readFile(`/proc/${entry}/comm`, 'utf8')).trim();
      looked = true;
      if (LINUX_CHROME_NAMES.has(name)) return 'running';
    } catch {
      // A process can exit while its folder is being read.
    }
  }
  return looked ? 'closed' : 'unknown';
}

/** @returns {Promise<ChromeState>} */
async function linuxChromeState() {
  for (const command of ['pgrep', '/usr/bin/pgrep', '/bin/pgrep']) {
    const result = await run(command, ['-x', 'chrome']);
    if (result.error?.code === 'ENOENT') continue;
    return pgrepState(result.error);
  }
  return linuxProcState();
}

/** Whether Google Chrome is running, or `unknown` if this computer couldn't say. @returns {Promise<ChromeState>} */
export async function chromeState() {
  if (process.platform === 'darwin') return macChromeState();
  if (process.platform === 'win32') return windowsChromeState();
  if (process.platform === 'linux') return linuxChromeState();
  return 'unknown';
}

/**
 * Whether Google Chrome is running. Not being able to tell counts as not running.
 * @returns {Promise<boolean>}
 */
export async function chromeIsRunning() {
  return (await chromeState()) === 'running';
}
