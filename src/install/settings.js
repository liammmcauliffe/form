/**
 * Careful edits to ChatGPT's settings file (config.toml).
 *
 * The file is never rewritten as a whole. These functions find where each table
 * and value starts and ends, then change only the text of Form's own entry, so
 * comments, order and everything else stay exactly as they were.
 */
import { FormError } from '../../extension/shared/peer.js';

const AGENT_NAME = process.platform === 'darwin' ? 'ChatGPT' : 'Codex';

/**
 * `start` is the first character of the statement's line and `end` is just past
 * its newline. `path` is the full name, including the table a key belongs to.
 *
 * @typedef {{
 *   kind: 'table' | 'key',
 *   path: string[],
 *   table: string[],
 *   start: number,
 *   end: number,
 *   valueStart: number,
 *   valueEnd: number,
 * }} Statement
 * @typedef {{command: string, args: string[]}} Entry
 */

const FORM = ['mcp_servers', 'form'];

/** Opening a slow application page can take longer than ChatGPT's usual 60 seconds. */
const TOOL_TIMEOUT_SECONDS = 180;

/** @param {string[]} path @param {string[]} prefix */
const startsWith = (path, prefix) => prefix.every((part, index) => path[index] === part);

/** @param {string} text @returns {Statement[]} */
function scan(text) {
  /** @type {Statement[]} */
  const statements = [];
  /** @type {string[]} */
  let table = [];
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let lineStart = at;

  const broken = () => {
    const line = text.slice(0, lineStart).split('\n').length;
    return new FormError('settings_broken', `${AGENT_NAME}'s settings file has a mistake on line ${line}. Fix it in ~/.codex/config.toml, then run this again.`);
  };
  const skipSpaces = () => {
    while (text[at] === ' ' || text[at] === '\t') at++;
  };
  const skipComment = () => {
    if (text[at] === '#') while (at < text.length && text[at] !== '\n') at++;
  };
  const endLine = () => {
    skipSpaces();
    skipComment();
    if (text[at] === '\r') at++;
    if (at < text.length && text[at] !== '\n') throw broken();
    if (at < text.length) at++;
  };

  const skipString = () => {
    const quote = text[at];
    const long = text.startsWith(quote.repeat(3), at);
    const close = long ? quote.repeat(3) : quote;
    at += close.length;
    while (!text.startsWith(close, at)) {
      if (at >= text.length || (!long && text[at] === '\n')) throw broken();
      at += quote === '"' && text[at] === '\\' ? 2 : 1;
    }
    at += close.length;
    // A long string may end with one or two quotes of its own.
    if (long) while (text[at] === quote) at++;
  };

  const readName = () => {
    /** @type {string[]} */
    const parts = [];
    for (;;) {
      skipSpaces();
      const start = at;
      if (text[at] === '"' || text[at] === "'") {
        skipString();
        parts.push(String(parseValue(text.slice(start, at))));
      } else {
        while (/[A-Za-z0-9_-]/.test(text[at] ?? '')) at++;
        if (at === start) throw broken();
        parts.push(text.slice(start, at));
      }
      skipSpaces();
      if (text[at] !== '.') return parts;
      at++;
    }
  };

  const skipValue = () => {
    let depth = 0;
    const start = at;
    let end = at;
    for (; at < text.length; ) {
      const char = text[at];
      if (char === '"' || char === "'") {
        skipString();
        end = at;
        continue;
      }
      if (char === '#') {
        skipComment();
        continue;
      }
      if (char === '\n' && depth === 0) break;
      if (char === '[' || char === '{') depth++;
      if (char === ']' || char === '}') depth--;
      if (depth < 0) throw broken();
      at++;
      if (!/\s/.test(char)) end = at;
    }
    if (depth > 0 || end === start) throw broken();
    at = end;
    return end;
  };

  while (at < text.length) {
    lineStart = at;
    skipSpaces();
    if (at >= text.length || /[#\r\n]/.test(text[at])) {
      endLine();
      continue;
    }
    if (text[at] === '[') {
      const list = text[at + 1] === '[';
      at += list ? 2 : 1;
      table = readName();
      if (!text.startsWith(list ? ']]' : ']', at)) throw broken();
      at += list ? 2 : 1;
      endLine();
      statements.push({ kind: 'table', path: table, table, start: lineStart, end: at, valueStart: 0, valueEnd: 0 });
      continue;
    }
    const name = readName();
    if (text[at] !== '=') throw broken();
    at++;
    skipSpaces();
    const valueStart = at;
    const valueEnd = skipValue();
    endLine();
    statements.push({ kind: 'key', path: [...table, ...name], table, start: lineStart, end: at, valueStart, valueEnd });
  }
  return statements;
}

/** Understands the few kinds of value Form's entry uses. @param {string} source @returns {unknown} */
function parseValue(source) {
  if (source.startsWith("'") && !source.startsWith("''")) return source.slice(1, -1);
  if (source.startsWith('[')) {
    const items = [...source.matchAll(/"(?:\\.|[^"\\])*"|'[^']*'|#.*/g)].map((match) => match[0]);
    return items.filter((item) => !item.startsWith('#')).map(parseValue);
  }
  try {
    return JSON.parse(source);
  } catch {
    return undefined;
  }
}

/** Finds Form's entry, refusing layouts that can't be edited safely. @param {string} text */
function findForm(text) {
  const statements = scan(text);
  const unusual = statements.some(({ kind, path, table }) => {
    if (kind !== 'key' || startsWith(table, FORM)) return false;
    return startsWith(path, FORM) || (path.length === 1 && path[0] === FORM[0]);
  });
  if (unusual) {
    throw new FormError('settings_unusual', `${AGENT_NAME}'s settings file lists its tools in a way Form can't safely change.`);
  }
  const header = statements.find(({ kind, path }) => kind === 'table' && path.length === 2 && startsWith(path, FORM));
  const keys = statements.filter(({ kind, table }) => kind === 'key' && table.length === 2 && startsWith(table, FORM));
  return { statements, header, keys };
}

/**
 * What ChatGPT's settings say about the tool called "form", or null if there isn't one.
 * @param {string} text
 */
export function readServer(text) {
  const { header, keys } = findForm(text);
  if (!header) return null;
  /** @param {string} name */
  const value = (name) => {
    const key = keys.find(({ path }) => path.length === 3 && path[2] === name);
    return key && parseValue(text.slice(key.valueStart, key.valueEnd));
  };
  const args = value('args');
  return {
    command: String(value('command') ?? ''),
    args: Array.isArray(args) ? args.map(String) : [],
    enabled: value('enabled') !== false,
  };
}

/** Adds Form's entry, or corrects the one that's there. @param {string} text @param {Entry} entry */
export function addServer(text, entry) {
  const { header, keys } = findForm(text);
  const wanted = [
    { name: 'command', value: JSON.stringify(entry.command), replace: true },
    { name: 'args', value: `[${entry.args.map((arg) => JSON.stringify(arg)).join(', ')}]`, replace: true },
    { name: 'tool_timeout_sec', value: String(TOOL_TIMEOUT_SECONDS), replace: false },
  ];
  if (!header) {
    const lines = wanted.map(({ name, value }) => `${name} = ${value}\n`).join('');
    const gap = text === '' ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    return `${text}${gap}[mcp_servers.form]\n${lines}`;
  }

  let missing = '';
  let result = text;
  // Later text first, so earlier positions stay correct.
  const changes = [];
  for (const { name, value, replace } of wanted) {
    const key = keys.find(({ path }) => path.length === 3 && path[2] === name);
    if (!key) missing += `${name} = ${value}\n`;
    else if (replace) changes.push({ start: key.valueStart, end: key.valueEnd, value });
  }
  if (missing) {
    const newline = text[header.end - 1] === '\n' ? '' : '\n';
    changes.push({ start: header.end, end: header.end, value: newline + missing });
  }
  changes.sort((a, b) => b.start - a.start);
  for (const { start, end, value } of changes) result = result.slice(0, start) + value + result.slice(end);
  return result;
}

/** Takes out Form's entry and everything under it. @param {string} text */
export function removeServer(text) {
  const { statements } = findForm(text);
  /** @type {{start: number, end: number}[]} */
  const spans = [];
  let inside = false;
  for (const { kind, path, start, end } of statements) {
    if (kind === 'table') {
      inside = startsWith(path, FORM);
      if (inside) spans.push({ start, end });
    } else if (inside) {
      spans[spans.length - 1].end = end;
    }
  }
  let result = text;
  for (const { start, end } of spans.reverse()) {
    // Setup put one blank line above the entry, so that goes too.
    const before = result.slice(0, start).replace(/(^|\n)\r?\n$/, '$1');
    result = before + result.slice(end).replace(before === '' ? /^(\r?\n)+/ : /^/, '');
  }
  return result;
}
