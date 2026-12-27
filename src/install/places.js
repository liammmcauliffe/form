import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { socketPath } from '../shared/paths.js';
import { AGENTS } from './agents.js';
import {
  chromeLocations, formCommandLabel, formWrapperPath, joinPath, nativeManifestPath,
} from './platform.js';

/** The folder this copy of Form is in. */
export const root = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));

/** The command people run to look after this copy of Form. */
export const command = formCommandLabel(root);

/** The file an agent runs, for a copy of Form in the given folder. @param {string} folder */
export const serverFile = (folder) => join(folder, 'src/mcp/server.js');

/** Each skill's name, and where it is in a copy of Form. @type {Record<string, string>} */
export const SKILLS = {
  form: 'skill', 'form-setup': 'setup-skill', 'form-job-search': 'job-search-skill', 'form-cover-letter': 'cover-letter-skill',
  'form-resume': 'resume-skill', 'form-interview-prep': 'interview-prep-skill',
};

/**
 * Every location setup reads or changes. They all sit under one home folder, so
 * tests can use a temporary one. FORM_HOME is ignored on purpose: apps opened
 * from the Dock never see it.
 *
 * @param {string} [home]
 * @param {{platform?: string, env?: Record<string, string | undefined>}} [options]
 */
export function findPlaces(home = homedir(), { platform = process.platform, env = process.env } = {}) {
  const formFolder = joinPath(platform, home, '.form');
  const apps = platform === 'darwin'
    ? env.FORM_APPS_FOLDER?.split(delimiter) ?? ['/Applications', joinPath(platform, home, 'Applications')]
    : [];
  return {
    platform,
    formFolder,
    get socket() {
      return socketPath(formFolder);
    },
    wrapper: formWrapperPath(formFolder, platform),
    record: joinPath(platform, formFolder, 'install.json'),
    manifest: nativeManifestPath(home, formFolder, platform, env),
    /** @param {string} id */
    settings: (id) => joinPath(platform, home, AGENTS[id].file),
    skills: {
      shared: joinPath(platform, home, '.agents', 'skills'),
      claude: joinPath(platform, home, '.claude', 'skills'),
    },
    chrome: chromeLocations(home, platform, env),
    chatgpt: apps.map((folder) => joinPath(platform, folder, 'ChatGPT.app')),
  };
}

/** @typedef {ReturnType<typeof findPlaces>} Places */

export { stableNode } from './platform.js';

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
