/**
 * Requests the host answers itself instead of passing to the Extension.
 *
 * Each group maps a method name to a handler. `context.from` says who is asking:
 * 'bot' (through the MCP server) or 'extension' (Form's own pages). Methods that
 * only the Applicant may use must check it. `context.extension` asks the Extension.
 *
 * @typedef {{from: 'bot' | 'extension', extension: (method: string, params?: any) => Promise<any>}} HostContext
 * @typedef {Record<string, (params: any, context: HostContext) => any>} HostMethods
 */

import { maySendCode } from '../code-requests.js';
import { emailMethods } from './email.js';
import { handoffMethods } from './handoffs.js';
import { liveMethods } from './live.js';
import { loginMethods } from './logins.js';
import { memoryMethods } from './memory.js';
import { reportMethods } from './reports.js';
import { submitMethods } from './submit.js';

/** @type {HostMethods} */
const core = {
  'host.ping': () => ({ ok: true, pid: process.pid }),
};

/** @type {HostMethods} */
export const hostMethods = {
  ...core,
  ...emailMethods,
  ...handoffMethods,
  ...liveMethods,
  ...loginMethods,
  ...memoryMethods,
  ...reportMethods,
  ...submitMethods,
  'application.submit': maySendCode(submitMethods['application.submit']),
  'login.signIn': maySendCode(loginMethods['login.signIn']),
};
