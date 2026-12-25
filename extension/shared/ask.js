import { FormError } from './peer.js';

/** Asks the host for something, from one of Form's own pages. @param {string} method @param {any} [params] @returns {Promise<any>} */
export async function ask(method, params) {
  const reply = await chrome.runtime.sendMessage({ type: 'form.ask', method, params });
  if (reply?.error) throw new FormError(reply.error.code, reply.error.message);
  return reply?.result;
}
