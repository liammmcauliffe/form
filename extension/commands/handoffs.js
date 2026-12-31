/**
 * Handoffs: applications that wait for the Applicant. The host keeps them; this
 * file ties each one to its tab and shows how many are open on the toolbar button.
 */
import { recordOf } from '../shared/submission.js';
import { employerOf } from '../shared/employers.js';
import { loginSite } from '../shared/login-site.js';
import { fromFormPage } from '../shared/form-pages.js';
import { askHost } from '../shared/host.js';
import { callPage, inTab } from '../shared/page.js';
import { updateRecord } from '../shared/submission.js';
import { openTab, requireTab } from '../shared/tabs.js';
import { loginProgress, waitingLogin } from './logins.js';
import { isWatched } from './view.js';

/** @typedef {import('../../src/store/handoffs.js').Handoff} Handoff */

const SESSION = 'form.session';
const PAGE_ANSWERS_WITHIN_MS = 10_000;

/** @type {Promise<string> | undefined} */
let session;

/** A marker that lasts as long as Chrome's tab numbers do. */
function currentSession() {
  return (session ??= (async () => {
    const saved = /** @type {string | undefined} */ ((await chrome.storage.session.get(SESSION))[SESSION]);
    if (saved) return saved;
    const created = crypto.randomUUID();
    await chrome.storage.session.set({ [SESSION]: created });
    return created;
  })());
}

/** Agreements wait in chat. Only show requests the Applicant can act on here. @param {Handoff} handoff */
export const needsApplicant = ({ reason, chatOnly, answer, result }) => !chatOnly && reason !== 'agreement' && !answer && !result;

/** @returns {Promise<Handoff[]>} */
export const list = () => askHost('handoffs.list');

/** The tab a Handoff waits in, if it's still open. @param {Handoff} handoff */
export async function tabOf(handoff) {
  if (handoff.session !== (await currentSession())) return null;
  return requireTab(handoff.tab).catch(() => null);
}

/** The open tabs that hold a Handoff. */
export async function waitingByTab() {
  const current = await currentSession();
  return new Map((await list()).filter(({ session }) => session === current).map(item => [item.tab, item]));
}

export async function waitingTabs() {
  return new Set((await waitingByTab()).keys());
}

/** The Handoffs waiting now, as last read. @type {Handoff[]} */
let waiting = [];
/** CAPTCHAs and sign-ins the Applicant has done, which the Bot hasn't picked up yet. @type {Set<string>} */
const done = new Set();
/** Handoffs whose application Form is sending. @type {Set<string>} */
const sending = new Set();
/** @type {Set<() => void>} */
const listeners = new Set();
/** @param {() => void} listener runs when something starts or stops waiting */
export const onChange = (listener) => void listeners.add(listener);

/** What the Applicant sees of each, in Form's panel and on their other devices. */
export async function cards() {
  return (await list()).filter((handoff) => needsApplicant(handoff) && !done.has(handoff.id))
    .map(({ id, reason, note, question, choices, employer, job, check, sendWhenSolved }) => ({ id, reason, note, question, choices, employer, job, check, sendWhenSolved }));
}

export async function refreshBadge() {
  waiting = (await list()).filter(needsApplicant);
  for (const id of done) if (!waiting.some((handoff) => handoff.id === id)) done.delete(id);
  const count = waiting.filter(({ id }) => !done.has(id)).length;
  await chrome.action.setBadgeText({ text: count ? String(count) : '' });
  await chrome.action.setTitle({ title: count ? `Form: ${count} waiting for you` : 'Form' });
  watchSolved();
  for (const listener of listeners) listener();
}

const LOOK_MS = 1000;
/** Only a tab in view can change, so the others are looked at just now and then. */
const LOOK_AT_ALL = 15;
const SEND_MS = 150_000;
/** @type {any} */
let watching;
let round = 0;

/** Notices when a CAPTCHA is solved or a sign-in is pressed, and sends what was only waiting for that. */
function watchSolved() {
  const isNeeded = waiting.some(({ reason, check }) => check && (reason === 'captcha' || reason === 'sign_in'));
  if (!isNeeded) {
    clearInterval(watching);
    watching = undefined;
    return;
  }
  watching ??= setInterval(() => {
    const all = ++round % LOOK_AT_ALL === 0;
    for (const { id } of waiting) void lookNow(id, all).catch(() => {});
  }, LOOK_MS);
}

/** @type {Set<string>} */
const looking = new Set();
/** @param {string} id @param {boolean} [always] even if nobody can see its tab */
export async function lookNow(id, always = false) {
  const handoff = waiting.find((candidate) => candidate.id === id);
  if (!handoff?.check || looking.has(id) || sending.has(id) || !['captcha', 'sign_in'].includes(handoff.reason)) return;
  looking.add(id);
  try {
    const tab = await tabOf(handoff);
    if (!tab || !(always || tab.active || isWatched(handoff.tab))) return;
    const isDone = handoff.reason === 'captcha' ? await captchaSolved(handoff) : await signInDone(handoff);
    if (isDone === null || isDone === done.has(id)) return;
    if (isDone) done.add(id);
    else done.delete(id);
    if (isDone && handoff.sendWhenSolved) void send(handoff);
    await refreshBadge();
  } finally {
    looking.delete(id);
  }
}

/** Sends an application that only waited for its CAPTCHA. The host decides whether Form may. @param {Handoff} handoff */
async function send({ id }) {
  sending.add(id);
  try {
    await askHost('handoffs.send', { id }, SEND_MS);
  } catch (error) {
    console.warn("Form couldn't send an application after its CAPTCHA", error);
  }
  sending.delete(id);
  await refreshBadge().catch(() => {});
}

/** The checks on show in a tab. @param {number} tab @returns {Promise<{id: string, kind: 'captcha' | 'bot_check', name: string, solved: boolean}[]>} */
export async function readChecks(tab) {
  const frames = await callPage(tab, 'checks');
  return frames.flatMap(({ frame, result }) => result.map((/** @type {any} */ check) => ({ ...check, id: `${frame}-${check.id}` })));
}

/** Keeps a waiting tab in memory. Chrome otherwise unloads idle tabs, which empties the form. @param {number} tab */
export async function keepLoaded(tab) {
  // The Applicant may finish a Handoff in Chrome or via the Private Link. Even
  // if the tab becomes discardable again, never restart it automatically.
  await updateRecord(tab, { firstAccess: undefined });
  await chrome.tabs.update(tab, { autoDiscardable: false });
}

/**
 * Takes a tab's Handoff off the list, once its Application is submitted. It never
 * throws: the Application went through whether or not the list could be updated.
 * @param {number} tab
 */
export async function clearHandoff(tab) {
  try {
    const current = await currentSession();
    const handoff = (await list()).find((candidate) => candidate.tab === tab && candidate.session === current);
    // When Form sent it by itself, the Bot still has to hear about it.
    if (handoff && !sending.has(handoff.id)) await askHost('handoffs.remove', { id: handoff.id });
  } catch (error) {
    console.warn("Form couldn't clear a Handoff", error);
  }
}

/**
 * When an application whose tab was lost is opened again, its Handoff follows it
 * to the new tab. @param {string} url @param {number} tab
 */
export async function followHandoff(url, tab) {
  try {
    const { href } = new URL(url);
    for (const handoff of await list()) {
      if (handoff.url !== href || (await tabOf(handoff))) continue;
      await move(handoff, tab);
      return;
    }
  } catch (error) {
    console.warn("Form couldn't update a Handoff", error);
  }
}

/** @param {Handoff} handoff @param {number} tab */
async function move(handoff, tab) {
  await askHost('handoffs.move', { id: handoff.id, tab, session: await currentSession() });
  await inTab(tab, () => keepLoaded(tab));
}

/** Brings a Handoff's tab to the front, opening the application again if the tab is gone. @param {string} id */
async function showHandoff(id) {
  const handoff = (await list()).find((candidate) => candidate.id === id);
  if (!handoff) return;
  let tab = (await tabOf(handoff))?.id;
  if (tab === undefined) {
    tab = await openTab(handoff.url);
    await move(handoff, tab);
  }
  const shown = await chrome.tabs.update(tab, { active: true });
  if (shown) await chrome.windows.update(shown.windowId, { focused: true });
}

/** Whether the CAPTCHA a Handoff waits for has been solved, or null if Form can't tell. @param {Handoff} handoff */
export async function captchaSolved({ tab, check }) {
  if (!check) return null;
  const answer = callPage(tab, 'checkPassed', [check]).then(
    (frames) => (frames.length ? frames.every(({ result }) => result) : null),
    () => null,
  );
  const tooLong = new Promise((resolve) => setTimeout(resolve, PAGE_ANSWERS_WITHIN_MS, null));
  return Promise.race([answer, tooLong]);
}

/** Whether the Applicant has done their part of a sign-in, or null if Form can't tell. @param {Handoff} handoff */
async function signInDone({ tab, check, url }) {
  if (!check) return null;
  const answer = inTab(tab, () => loginProgress(tab, check)).then(async ({ done, signedIn, created }) => {
    const employer = await employerOf(tab);
    const origin = loginSite(url, employer);
    const now = (await requireTab(tab)).url;
    if ((signedIn || created) && now && origin && loginSite(now, employer) === origin) await askHost('login.worked', { origin, signedIn });
    return done;
  }).catch(() => null);
  const tooLong = new Promise((resolve) => setTimeout(resolve, PAGE_ANSWERS_WITHIN_MS, null));
  return Promise.race([answer, tooLong]);
}

/** Lets the "needs you" list open a tab. The list closes as Chrome moves on, so the work happens here. */
export function watchHandoffs() {
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === 'form.cards' && fromFormPage(sender)) {
      cards().then((result) => reply({ result }), (error) => reply({ error: { code: error.code ?? 'internal', message: error.message } }));
      return true;
    }
    if (message?.type !== 'form.show_handoff' || !fromFormPage(sender)) return false;
    showHandoff(message.id).then(
      () => reply({}),
      (error) => reply({ error: error.message }),
    );
    return true;
  });
}

/** @type {import('./index.js').Commands} */
export const handoffCommands = {
  async 'handoff.set_aside'({ tab, reason, chatOnly, note, question, employer, job, choices, sendWhenSolved }) {
    const { url } = await requireTab(tab);
    const checks = reason === 'captcha' ? await readChecks(tab).catch(() => []) : [];
    const login = reason === 'sign_in' ? await waitingLogin(tab).catch(() => null) : null;
    await inTab(tab, () => keepLoaded(tab));
    const { jobUrl } = await recordOf(tab);
    const handoff = await askHost('handoffs.save', {
      tab, session: await currentSession(), url, jobUrl, reason, chatOnly, note, question, employer, job, choices, sendWhenSolved,
      check: login ?? checks.find((check) => !check.solved)?.name,
    });
    done.delete(handoff.id);
    await refreshBadge();
    return { id: handoff.id, tab, jobUrl, message: 'Saved. Tell the Applicant what you need, then carry on with the next job.' };
  },

  async 'handoff.states'() {
    const states = await Promise.all(
      (await list()).map(async (handoff) => {
        const open = Boolean(await tabOf(handoff));
        const waitsFor = (/** @type {string} */ reason) => open && handoff.reason === reason;
        return [handoff.id, {
          tab_open: open,
          captcha_solved: waitsFor('captcha') ? await captchaSolved(handoff) : null,
          sign_in_done: waitsFor('sign_in') ? await signInDone(handoff) : null,
        }];
      }),
    );
    return Object.fromEntries(states);
  },

  async 'handoff.refresh'() {
    await refreshBadge();
    return true;
  },
};
