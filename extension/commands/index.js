import { applicationCommands } from './applications.js';
import { emailCommands } from './email.js';
import { handoffCommands } from './handoffs.js';
import { liveCommands } from './live.js';
import { loginCommands } from './logins.js';
import { memoryCommands } from './memory.js';
import { reportCommands } from './report.js';
import { submitCommands } from './submit.js';
import { tabCommands } from './tabs.js';
import { uploadCommands } from './upload.js';

/** @typedef {Record<string, (params: any) => any>} Commands */

/** @type {Commands} */
export const commands = {
  'extension.ping': () => ({ ok: true }),
  ...applicationCommands,
  ...emailCommands,
  ...handoffCommands,
  ...liveCommands,
  ...loginCommands,
  ...memoryCommands,
  ...reportCommands,
  ...submitCommands,
  ...tabCommands,
  ...uploadCommands,
};
