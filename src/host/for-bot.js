/** The last stop before anything reaches the Bot. */
import { loginSite } from '../../extension/shared/login-site.js';
import { FormError } from '../../extension/shared/peer.js';
import { findLogin } from '../store/logins.js';

/** Every password used since the host started, in the forms a page or address might repeat it. @type {Set<string>} */
const used = new Set();

/** @param {string} password */
export function keepFromBot(password) {
  used.add(password);
  used.add(encodeURIComponent(password));
  used.add(new URLSearchParams({ p: password }).toString().slice(2));
}

/** @param {string} text */
function hide(text) {
  let result = text;
  for (const password of [...used].sort((a, b) => b.length - a.length)) result = result.replaceAll(password, '[password hidden]');
  return result;
}

/** @param {any} value @returns {any} */
function hideAll(value) {
  if (typeof value === 'string') return hide(value);
  if (Array.isArray(value)) return value.map(hideAll);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, hideAll(item)]));
  return value;
}

/** Says whether Form has a login with an account behind it for each sign-in form on the page. @param {any} result */
function addSaved(result) {
  for (const form of [result, result?.form]) {
    if (!Array.isArray(form?.login) || !URL.canParse(form.url)) continue;
    const site = loginSite(form.url, form.loginEmployer);
    delete form.loginEmployer;
    const login = site ? findLogin(site) : undefined;
    const saved = Boolean(login?.worked || login?.status === 'created');
    for (const item of form.login) if (item.kind !== 'code') item.saved = saved;
  }
  return result;
}

/**
 * Runs one of the Bot's commands. A page can repeat a password in its text or its
 * address, so results and errors are searched for any that Form has used.
 * @param {() => any} work
 */
export async function forBot(work) {
  try {
    const result = addSaved(await work());
    return used.size ? hideAll(result) : result;
  } catch (/** @type {any} */ error) {
    throw new FormError(error?.code ?? 'internal', hide(String(error?.message ?? error)));
  }
}
