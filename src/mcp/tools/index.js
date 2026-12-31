import { batchTools } from './batch.js';
import { applicationTools } from './applications.js';
import { emailTools } from './email.js';
import { handoffTools } from './handoffs.js';
import { jobTools } from './jobs.js';
import { logTools } from './log.js';
import { loginTools } from './logins.js';
import { memoryTools } from './memory.js';
import { reportTools } from './reports.js';
import { statusTools } from './status.js';
import { submitTools } from './submit.js';
import { tabTools } from './tabs.js';

/** A native agreement prompt, narrowed to the only answers that count. @typedef {(question: string) => Promise<'Yes' | 'No' | undefined>} ConfirmAgreement */

/**
 * Everything the Bot can ask Form to do.
 *
 * @typedef {{
 *   name: string,
 *   title: string,
 *   description: string,
 *   input: import('zod').ZodRawShape,
 *   readOnly?: boolean,
 *   run: (input: any, link: import('../link.js').Link, confirmAgreement?: ConfirmAgreement) => Promise<object>,
 * }} Tool
 */

/** @type {Tool[]} */
export const tools = [
  ...statusTools, ...memoryTools, ...logTools, ...jobTools, ...applicationTools, ...batchTools, ...loginTools, ...emailTools, ...submitTools, ...handoffTools, ...tabTools, ...reportTools,
];
