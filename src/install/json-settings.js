/** Edits to the settings files that list tools as JSON, under "mcpServers". */
import { isDeepStrictEqual } from 'node:util';
import { FormError } from '../../extension/shared/peer.js';

/** @param {unknown} value @returns {value is Record<string, any>} */
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** @param {string} text @returns {Record<string, any>} */
function parse(text) {
  if (text.trim() === '') return {};
  let settings;
  try {
    settings = JSON.parse(text);
  } catch {
    // It may be a mistake, or comments, which would be lost if Form rewrote the file.
  }
  if (!isObject(settings) || (settings.mcpServers !== undefined && !isObject(settings.mcpServers))) {
    throw new FormError('settings_unusual', "Your agent's settings file is written in a way Form can't safely change.");
  }
  return settings;
}

/** Writes the settings back with the spacing they had. @param {string} text @param {Record<string, any>} settings */
function print(text, settings) {
  const indent = text.trim() === '' ? 2 : (text.match(/^\s*\{\r?\n([ \t]+)/)?.[1] ?? (text.includes('\n') ? 2 : 0));
  return JSON.stringify(settings, null, indent) + (text === '' || text.endsWith('\n') ? '\n' : '');
}

/** @param {Record<string, any>} extra what this agent needs besides the command */
export const settingsWith = (extra) => ({
  /** @param {string} text @param {{command: string, args: string[]}} entry */
  add(text, entry) {
    const settings = parse(text);
    const current = settings.mcpServers?.form;
    const form = { ...extra, ...current, ...entry };
    if (isDeepStrictEqual(current, form)) return text;
    return print(text, { ...settings, mcpServers: { ...settings.mcpServers, form } });
  },

  /** @param {string} text */
  read(text) {
    const form = parse(text).mcpServers?.form;
    if (form === undefined) return null;
    return {
      command: String(form?.command ?? ''),
      args: Array.isArray(form?.args) ? form.args.map(String) : [],
      enabled: form?.disabled !== true,
    };
  },

  /** @param {string} text */
  remove(text) {
    const { mcpServers, ...rest } = parse(text);
    if (mcpServers?.form === undefined) return text;
    const { form, ...others } = mcpServers;
    const settings = Object.keys(others).length ? { ...parse(text), mcpServers: others } : rest;
    return Object.keys(settings).length ? print(text, settings) : '';
  },
});
