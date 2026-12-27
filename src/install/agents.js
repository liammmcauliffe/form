/** The agents setup can connect Form to, and how each one keeps its list of tools. */
import { FormError } from '../../extension/shared/peer.js';
import * as json from './json-settings.js';
import * as toml from './settings.js';

/**
 * `folder` is which skills folder the agent reads.
 *
 * @typedef {{command: string, args: string[]}} Entry
 * @typedef {{
 *   name: string,
 *   file: string,
 *   folder: 'shared' | 'claude',
 *   add: (text: string, entry: Entry) => string,
 *   read: (text: string) => {command: string, args: string[], enabled: boolean} | null,
 *   remove: (text: string) => string,
 *   restart: string,
 * }} Agent
 */

/** @type {Record<string, Agent>} */
export const AGENTS = {
  chatgpt: {
    name: 'ChatGPT', file: '.codex/config.toml', folder: 'shared',
    add: toml.addServer, read: toml.readServer, remove: toml.removeServer,
    restart: 'Quit ChatGPT and open it again.',
  },
  claude: {
    name: 'Claude Code', file: '.claude.json', folder: 'claude', ...json.settingsWith({ type: 'stdio' }),
    restart: 'Quit Claude Code and start it again.',
  },
  cursor: {
    name: 'Cursor', file: '.cursor/mcp.json', folder: 'shared', ...json.settingsWith({}),
    restart: 'Quit Cursor and open it again.',
  },
  gemini: {
    name: 'Gemini CLI', file: '.gemini/settings.json', folder: 'shared', ...json.settingsWith({ timeout: 180_000 }),
    restart: 'Quit Gemini CLI and start it again.',
  },
};

/** For an agent that isn't on the list. Its owner adds Form to its settings themselves. */
export const OTHER = 'other';

/**
 * The name people see for an agent on this platform. ChatGPT's app is Mac-only,
 * while Codex uses the same settings everywhere.
 *
 * @param {string} id
 * @param {string} [platform]
 */
export function agentName(id, platform = process.platform) {
  const canonical = id === 'codex' ? 'chatgpt' : id;
  if (canonical === 'chatgpt' && platform !== 'darwin') return 'Codex';
  return AGENTS[canonical]?.name ?? id;
}

/** @param {string} id @param {string} [platform] */
export function agentRestart(id, platform = process.platform) {
  const canonical = id === 'codex' ? 'chatgpt' : id;
  if (canonical === 'chatgpt' && platform !== 'darwin') return 'Restart Codex.';
  return AGENTS[canonical]?.restart ?? 'Restart your agent.';
}

/** @param {string} id @returns {string} */
export function agentNamed(id) {
  const canonical = id === 'codex' ? 'chatgpt' : id;
  if (canonical !== OTHER && !Object.hasOwn(AGENTS, canonical)) {
    throw new FormError('unknown_agent', `Setup doesn't know an agent called "${id}". Use one of these: ${[...Object.keys(AGENTS), OTHER].join(', ')}.`);
  }
  return canonical;
}
