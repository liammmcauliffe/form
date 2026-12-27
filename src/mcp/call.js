/** Form's tools as commands, for an agent whose app hasn't loaded them yet. */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { FormError } from '../../extension/shared/peer.js';
import { Link } from './link.js';
import { runTool } from './run-tool.js';
import { tools } from './tools/index.js';

/** @param {string} [name] */
export function describeTools(name) {
  if (!name) return tools.map((tool) => `${tool.name}: ${tool.title}`).join('\n');
  const tool = toolNamed(name);
  return `${tool.name}: ${tool.description}\n\n${JSON.stringify(z.toJSONSchema(z.object(tool.input), { io: 'input' }), null, 2)}`;
}

/** @param {string} [name] */
function toolNamed(name) {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new FormError('unknown_tool', `Form has no "${name ?? ''}" tool. It has:\n${describeTools()}`);
  return tool;
}

/** @param {string} [given] JSON, "-" for stdin, or "@" and a file */
function readInput(given = '{}') {
  let text;
  try {
    text = given === '-' ? readFileSync(0, 'utf8') : given.startsWith('@') ? readFileSync(given.slice(1), 'utf8') : given;
  } catch {
    throw new FormError('bad_input', `Form couldn't read ${given === '-' ? 'the input' : given.slice(1)}.`);
  }
  try {
    return JSON.parse(text.replace(/^\ufeff/, '').trim() || '{}');
  } catch {
    throw new FormError('bad_input', 'The input has to be JSON, such as \'{"tab": 12}\'. Use - to send it on stdin, or @file.json to read it from a file.');
  }
}

/** @param {string} [name] @param {string} [given] */
export async function callTool(name, given) {
  const tool = toolNamed(name);
  const input = z.object(tool.input).safeParse(readInput(given));
  if (!input.success) throw new FormError('bad_input', z.prettifyError(input.error));
  return runTool(tool, input.data, new Link());
}
