import { FormError } from './peer.js';

/**
 * Form only touches tabs it opened, and tabs those pages opened. The list lives
 * in session storage because Chrome can restart the service worker.
 */
const KEY = 'form.tabs';

/** @type {Promise<unknown>} */
let queue = Promise.resolve();

/** Tabs the Applicant opened from one of Form's. Form may read them, but never lists or closes them. */
const THEIRS = 'form.their_tabs';
const PRESS_OPENS_WITHIN_MS = 10_000;

/** When Form last pressed something in each tab. @type {Map<number, number>} */
const pressed = new Map();

/** @param {number} id */
export const notePress = (id) => void pressed.set(id, Date.now());

/** @returns {Promise<number[]>} */
const theirTabs = async () => /** @type {number[]} */ ((await chrome.storage.session.get(THEIRS))[THEIRS] ?? []);

/** The tabs Form itself opened. */
export async function ownTabs() {
  const theirs = await theirTabs();
  return (await formTabs()).filter((id) => !theirs.includes(id));
}

/** @returns {Promise<number[]>} */
export async function formTabs() {
  return /** @type {number[]} */ ((await chrome.storage.session.get(KEY))[KEY] ?? []);
}

/** @param {(ids: number[]) => number[]} change */
function update(change) {
  const next = queue.then(async () => chrome.storage.session.set({ [KEY]: change(await formTabs()) }));
  queue = next.catch(() => {});
  return next;
}

/** The newest tab each of Form's tabs opened. @type {Map<number, number>} */
const opened = new Map();

/** @param {number} id */
export const newestTabFrom = (id) => opened.get(id);

/** Tabs whose page Form already waited for, and which still says it's loading. @type {Set<number>} */
const neverLoaded = new Set();

export function watchTabs() {
  // A tab that's on its way to another page deserves the full wait again.
  chrome.webNavigation.onBeforeNavigate.addListener(({ tabId, frameId }) => void (frameId === 0 && neverLoaded.delete(tabId)));
  // A new tab's openerTabId is whichever tab was in front, even one the Applicant opened by hand.
  chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, tabId }) => {
    if (!(await formTabs()).includes(sourceTabId)) return;
    if (Date.now() - (pressed.get(sourceTabId) ?? 0) > PRESS_OPENS_WITHIN_MS) {
      await chrome.storage.session.set({ [THEIRS]: [...(await theirTabs()), tabId] });
    }
    await update((ids) => [...ids, tabId]);
    opened.set(sourceTabId, tabId);
  });
  chrome.tabs.onRemoved.addListener((id) => {
    neverLoaded.delete(id);
    void update((ids) => ids.filter((other) => other !== id));
  });
}

/** Opens a tab, and a window for it if Chrome has none, which is common on a Mac. @param {string} url @param {boolean} active */
export async function createTab(url, active) {
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  if (windows.length) return chrome.tabs.create({ url, active });
  return (await chrome.windows.create({ url, focused: active }))?.tabs?.[0];
}

/** Tabs Form is opening that may not be on its list yet. @type {Set<Promise<number | undefined>>} */
const opening = new Set();

/**
 * Whether a tab is one of Form's. A page can start loading before its tab is on the list, so this
 * also looks at the tabs still being opened. @param {number} id
 */
export async function isFormTab(id) {
  // Read before the list, so a tab that's added to it in the meantime isn't missed.
  const soon = [...opening];
  if ((await formTabs()).includes(id)) return true;
  return (await Promise.all(soon)).includes(id);
}

/** @param {string} url @returns {Promise<number>} */
export async function openTab(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new FormError('bad_url', `"${url}" isn't a web address.`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new FormError('bad_url', 'Form can only open http and https addresses.');
  }
  const creating = createTab(parsed.href, false);
  const number = creating.then((tab) => tab?.id, () => undefined);
  opening.add(number);
  try {
    const id = (await creating)?.id;
    if (id == null) throw new FormError('internal', "Chrome didn't open the tab.");
    await update((ids) => [...ids, id]);
    return id;
  } finally {
    opening.delete(number);
  }
}

/** @param {number} id @returns {Promise<chrome.tabs.Tab>} */
export async function requireTab(id) {
  const tab = (await formTabs()).includes(id) ? await chrome.tabs.get(id).catch(() => null) : null;
  if (!tab) {
    throw new FormError('tab_gone', `Tab ${id} isn't an open Form tab. Open the application again.`);
  }
  return tab;
}

/**
 * Whether a tab has lost its page. Chrome unloads tabs to save memory, and a page can crash. Neither
 * loads again until somebody looks at the tab. @param {chrome.tabs.Tab} tab
 */
export const isEmptied = ({ status, url }) => status === 'unloaded' && /^https?:/.test(url ?? '');

/** @param {number} id @returns {Promise<chrome.tabs.Tab>} the tab, if its page is still there */
export async function requirePage(id) {
  return checkPage(await requireTab(id));
}

/** @param {chrome.tabs.Tab} tab */
export function checkPage(tab) {
  if (isEmptied(tab)) {
    throw new FormError('page_unloaded', 'Chrome unloaded this page to save memory, or it crashed, so the answers in it are gone. Call read_form to check whether Form can safely open it again.');
  }
  return tab;
}

/** Opens an emptied tab's address again. Never by reloading, which could send a form a second time. @param {number} id @param {string} url @param {number} firstAccess */
export async function openAgain(id, url, firstAccess) {
  if (url.includes('#')) {
    // Chrome would only look for that part of the empty page, and load nothing.
    await chrome.tabs.update(id, { url: 'about:blank' });
    for (let tries = 0; tries < 20 && (await requireTab(id)).url === url; tries++) await new Promise((resolve) => setTimeout(resolve, 50));
    const blank = await requireTab(id);
    if (blank.url !== 'about:blank' || blank.active || blank.lastAccessed !== firstAccess || blank.pendingUrl) {
      throw new FormError('page_unloaded', 'The tab changed while Form was opening it again. Check the tab before continuing.');
    }
  }
  await chrome.tabs.update(id, { url });
}

const LOAD_MS = 20_000;
/** For a page that has already used up the full wait. Every command would wait it out again otherwise. */
const LOAD_AGAIN_MS = 2000;

/** Waits for the page to finish loading. @param {number} id @returns {Promise<boolean>} whether it did */
export async function waitForLoad(id) {
  const started = Date.now();
  // Asked every time, because the tab can leave for another page meanwhile.
  while (Date.now() - started < (neverLoaded.has(id) ? LOAD_AGAIN_MS : LOAD_MS)) {
    const tab = await requirePage(id);
    if (tab.status === 'complete') {
      neverLoaded.delete(id);
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // Slow trackers can keep a usable page "loading", so carry on and read what's there.
  neverLoaded.add(id);
  return false;
}
