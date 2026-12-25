import { applicationTools } from './applications.js';
import { handoffTools } from './handoffs.js';
import { loginTools } from './logins.js';
import { memoryTools } from './memory.js';
import { statusTools } from './status.js';
import { submitTools } from './submit.js';
import { tabTools } from './tabs.js';

/**
 * Everything the Bot can ask Form to do.
 *
 * @typedef {{
 *   name: string,
 *   title: string,
 *   description: string,
 *   input: import('zod').ZodRawShape,
 *   readOnly?: boolean,
 *   run: (input: any, link: import('../link.js').Link) => Promise<object>,
 * }} Tool
 */

/** @type {Tool[]} */
export const tools = [
  ...statusTools, ...memoryTools, ...applicationTools, ...loginTools, ...submitTools, ...handoffTools, ...tabTools,
];
