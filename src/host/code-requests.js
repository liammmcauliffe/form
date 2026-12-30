import { readSettings } from '../store/settings.js';
import { FRESH_MS, mailService } from './email.js';

/** @typedef {{tab: number, at: number, since: number | null, busy: boolean}} Request */
/** @type {Map<string, Request>} */
const requests = new Map();
/** Remember message ids, never the codes. A new message can repeat the same digits.
 * @type {Map<string, {tab: number, at: number, used: boolean}>} */
const given = new Map();

function forgetOld() {
  const cutoff = Date.now() - FRESH_MS;
  for (const [service, request] of requests) if (!request.busy && request.at <= cutoff) requests.delete(service);
  for (const [id, message] of given) if (message.at <= cutoff) given.delete(id);
}

/**
 * Reserve before pressing. Never queue a press that could run after the Bot has given up.
 * @param {import('./methods/index.js').HostMethods[string]} run
 * @returns {import('./methods/index.js').HostMethods[string]}
 */
export function maySendCode(run) {
  return async (params, context) => {
    const { tab } = params;
    const tabs = readSettings().readEmail ? (await context.extension('tabs.list')).tabs : [];
    const page = tabs.find((/** @type {{tab: number}} */ item) => item.tab === tab)?.url;
    if (!page || !URL.canParse(page)) {
      const { codeRequestedAt, ...answer } = await run(params, context);
      return answer;
    }
    forgetOld();
    const service = mailService(page);
    const previous = requests.get(service);
    if (previous && (previous.busy || previous.tab !== tab)) {
      return { status: 'wait_turn', message: 'Nothing was pressed. Finish the other request for a code from this site first, then try again. Meanwhile carry on with a different site.' };
    }
    // Asking again while the same box is up must not invalidate mail already in flight.
    const at = Date.now();
    const request = previous ?? { tab, at, since: at, busy: false };
    request.busy = true;
    requests.set(service, request);
    try {
      const { codeRequestedAt, ...answer } = await run(params, context);
      if (answer.status !== 'code_needed') requests.delete(service);
      else if (!previous && codeRequestedAt !== undefined) request.since = codeRequestedAt;
      return answer;
    } catch (error) {
      if (!previous) requests.delete(service);
      throw error;
    } finally {
      request.busy = false;
    }
  };
}

/** @param {number} tab @param {string} result @param {number} [resentAt] */
export function codeResult(tab, result, resentAt) {
  if (!['accepted', 'sign_in_next', 'entered', 'code_rejected', 'not_taken', 'site_error'].includes(result)) return;
  for (const message of given.values()) if (message.tab === tab) message.used = true;
  for (const [service, request] of requests) {
    if (request.tab !== tab) continue;
    if (resentAt !== undefined) request.since = request.at = resentAt;
    else if (['accepted', 'sign_in_next', 'entered'].includes(result)) requests.delete(service);
  }
}

/** For equal timestamps, check a replacement before the message we already used.
 * @param {import('./email.js').Message} a @param {import('./email.js').Message} b */
export function newestUnused(a, b) {
  return b.at - a.at || Number(Boolean(given.get(a.id)?.used)) - Number(Boolean(given.get(b.id)?.used));
}

/** Opening another job's message can take it out of the unread feed.
 * @param {number} tab @param {string} page */
export function waitingElsewhere(tab, page) {
  forgetOld();
  const request = requests.get(mailService(page));
  return request && (request.tab !== tab || request.busy);
}

/** Check again after any await to open the body. No fallback to an older code.
 * @param {number} tab @param {string} page @param {import('./email.js').Message} message
 * @param {import('./email.js').Message[]} candidates
 */
export function claimCode(tab, page, message, candidates) {
  if (waitingElsewhere(tab, page)) return false;
  const request = requests.get(mailService(page));
  const owner = given.get(message.id);
  if (owner && (owner.used || owner.tab !== tab)) return false;
  // Gmail can give only whole seconds. Keep millisecond precision when available.
  const since = request?.since;
  const current = (/** @type {number} */ at) => since == null ? at === message.at
    : at >= since || (at % 1000 === 0 && since - at < 1000);
  if (!current(message.at)) return false;
  const others = candidates.filter(other => other.id !== message.id && current(other.at) && !given.get(other.id)?.used);
  if (others.length) {
    // A later check may see just one of the two. That still doesn't tell us which job it was for.
    for (const item of [message, ...others]) given.set(item.id, { tab, at: item.at, used: true });
    return false;
  }
  given.set(message.id, { tab, at: message.at, used: false });
  return true;
}
