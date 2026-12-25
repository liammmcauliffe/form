import { applicationCommands } from './applications.js';
import { handoffCommands } from './handoffs.js';
import { loginCommands } from './logins.js';
import { setupCommands } from './setup.js';
import { submitCommands } from './submit.js';
import { tabCommands } from './tabs.js';
import { uploadCommands } from './upload.js';

/** @typedef {Record<string, (params: any) => any>} Commands */

/** @type {Commands} */
export const commands = {
  'extension.ping': () => ({ ok: true }),
  ...applicationCommands,
  ...handoffCommands,
  ...loginCommands,
  ...setupCommands,
  ...submitCommands,
  ...tabCommands,
  ...uploadCommands,
};
