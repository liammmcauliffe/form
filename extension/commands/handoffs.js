/**
 * Handoffs: applications that wait for the Applicant. The host keeps them; this
 * file ties each one to its tab and shows how many are open on the toolbar button.
 */
import { employerOf } from '../shared/employers.js';
import { loginSite } from '../shared/login-site.js';
import { fromFormPage } from '../shared/form-pages.js';
import { askHost } from '../shared/host.js';
import { callPage, inTab } from '../shared/page.js';
import { openTab, requireTab } from '../shared/tabs.js';
import { loginProgress, waitingLogin } from './logins.js';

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

/** @returns {Promise<Handoff[]>} */
const list = () => askHost('handoffs.list');

/** The tab a Handoff waits in, if it's still open. @param {Handoff} handoff */
async function tabOf(handoff) {
  if (handoff.session !== (await currentSession())) return null;
  return requireTab(handoff.tab).catch(() => null);
}

/** The open tabs that hold a Handoff. */
export async function waitingTabs() {
  const current = await currentSession();
  return new Set((await list()).filter(({ session }) => session === current).map(({ tab }) => tab));
}

export async function refreshBadge() {
  const count = (await list()).length;
  await chrome.action.setBadgeText({ text: count ? String(count) : '' });
  await chrome.action.setTitle({ title: count ? `Form: ${count} waiting for you` : 'Form' });
}

/** The checks on show in a tab. @param {number} tab @returns {Promise<{id: string, kind: 'captcha' | 'bot_check', name: string, solved: boolean}[]>} */
export async function readChecks(tab) {
  const frames = await callPage(tab, 'checks');
  return frames.flatMap(({ frame, result }) => result.map((/** @type {any} */ check) => ({ ...check, id: `${frame}-${check.id}` })));
}

/** Keeps a waiting tab in memory. Chrome otherwise unloads idle tabs, which empties the form. @param {number} tab */
export const keepLoaded = (tab) => chrome.tabs.update(tab, { autoDiscardable: false });

/**
 * Takes a tab's Handoff off the list, once its Application is submitted. It never
 * throws: the Application went through whether or not the list could be updated.
 * @param {number} tab
 */
export async function clearHandoff(tab) {
  try {
    const current = await currentSession();
    const handoff = (await list()).find((candidate) => candidate.tab === tab && candidate.session === current);
    if (handoff) await askHost('handoffs.remove', { id: handoff.id });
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
  await keepLoaded(tab);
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
async function captchaSolved({ tab, check }) {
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
  async 'handoff.set_aside'({ tab, reason, note, question, employer, job }) {
    const { url } = await requireTab(tab);
    const checks = reason === 'captcha' ? await readChecks(tab).catch(() => []) : [];
    const login = reason === 'sign_in' ? await waitingLogin(tab).catch(() => null) : null;
    await keepLoaded(tab);
    const handoff = await askHost('handoffs.save', {
      tab, session: await currentSession(), url, reason, note, question, employer, job,
      check: login ?? checks.find((check) => !check.solved)?.name,
    });
    await refreshBadge();
    return { id: handoff.id, tab, message: 'Saved. Tell the Applicant what you need, then carry on with the next job.' };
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
