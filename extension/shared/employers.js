import { employerAfter } from './login-site.js';

/**
 * Remembers whose jobs each tab came from, going by Chrome and not the page, so a sign-in page
 * that every employer shares can keep a login for each. It lasts as long as the tab.
 */
const keyOf = (/** @type {number} */ tab) => `form.employer.${tab}`;

/** @type {Promise<unknown>} */
let queue = Promise.resolve();
const inTurn = (/** @type {() => Promise<unknown>} */ work) => { queue = queue.then(work).catch(() => {}); };

/** @param {number} tab @returns {Promise<string | undefined>} */
const recall = async (tab) => /** @type {string | undefined} */ ((await chrome.storage.session.get(keyOf(tab)))[keyOf(tab)]);

/** @param {number} tab */
export async function employerOf(tab) {
  await queue;
  return recall(tab);
}

export function watchEmployers() {
  chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, url }) => {
    if (frameId !== 0) return;
    inTurn(async () => {
      const before = await recall(tabId);
      const now = employerAfter(before, url);
      if (now === before) return;
      if (now) await chrome.storage.session.set({ [keyOf(tabId)]: now });
      else await chrome.storage.session.remove(keyOf(tabId));
    });
  });
  // Sign-in can open in a tab of its own.
  chrome.webNavigation.onCreatedNavigationTarget.addListener(({ sourceTabId, tabId, url }) => inTurn(async () => {
    const employer = employerAfter(await recall(sourceTabId), url);
    if (employer) await chrome.storage.session.set({ [keyOf(tabId)]: employer });
  }));
  chrome.tabs.onRemoved.addListener((tab) => inTurn(() => chrome.storage.session.remove(keyOf(tab))));
}
