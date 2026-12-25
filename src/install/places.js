import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_NAME } from '../shared/paths.js';

/** The folder this copy of Form is in. */
export const root = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));

/** The file ChatGPT runs, for a copy of Form in the given folder. @param {string} folder */
export const serverFile = (folder) => join(folder, 'src/mcp/server.js');

/** Each skill's name, and where it is in a copy of Form. @type {Record<string, string>} */
export const SKILLS = { form: 'skill', 'form-setup': 'setup-skill' };

/**
 * Every location setup reads or changes. They all sit under one home folder, so
 * tests can use a temporary one. FORM_HOME is ignored on purpose: apps opened
 * from the Dock never see it.
 */
export function findPlaces(home = homedir()) {
  const formFolder = join(home, '.form');
  const apps = process.env.FORM_APPS_FOLDER?.split(delimiter) ?? ['/Applications', join(home, 'Applications')];
  return {
    formFolder,
    socket: join(formFolder, 'form.sock'),
    wrapper: join(formFolder, 'host.sh'),
    record: join(formFolder, 'install.json'),
    manifest: join(home, 'Library/Application Support/Google/Chrome/NativeMessagingHosts', `${HOST_NAME}.json`),
    settings: join(home, '.codex/config.toml'),
    skills: join(home, '.agents/skills'),
    chrome: apps.map((folder) => join(folder, 'Google Chrome.app')),
    chatgpt: apps.map((folder) => join(folder, 'ChatGPT.app')),
  };
}

/** @typedef {ReturnType<typeof findPlaces>} Places */

/**
 * The path to this Node that lasts longest. Homebrew keeps each version in its
 * own folder and deletes it on upgrade, but its links always lead to the latest.
 */
export function stableNode(running = realpathSync(process.execPath)) {
  const [, prefix, formula] = running.match(/^(.*)\/Cellar\/([^/]+)\//) ?? [];
  const links = ['/opt/homebrew/bin/node', '/usr/local/bin/node'];
  if (prefix) links.push(`${prefix}/opt/${formula}/bin/node`);
  return links.find((link) => existsSync(link) && realpathSync(link) === running) ?? running;
}

/** @param {string} path @returns {string | null} */
export function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (/** @type {any} */ error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** @param {string} path @returns {any} the contents, or null if it's missing or unreadable */
export function readJson(path) {
  try {
    return JSON.parse(readText(path) ?? 'null');
  } catch {
    return null;
  }
}

/** Replaces a file in one step, so nothing ever reads half of it. @param {string} path @param {string} text @param {number} mode */
export function writeWhole(path, text, mode) {
  const draft = join(dirname(path), `.form-${randomUUID()}`);
  try {
    writeFileSync(draft, text, { mode, flag: 'wx' });
    renameSync(draft, path);
  } finally {
    rmSync(draft, { force: true });
  }
}
