/**
 * Reads the Applicant's Gmail in the Chrome they're already signed in to. Only the host asks
 * for this, only while the Applicant has it turned on, and it decides what the Bot may see.
 */
import { recordOf } from '../shared/submission.js';
import { createTab, requireTab } from '../shared/tabs.js';

const GMAIL = 'https://mail.google.com/mail';
/** How many signed-in Google accounts to look through. */
const ACCOUNTS = 6;
const OPEN_MS = 25_000;

/** Gmail ignores dots and anything after a plus sign. @param {string} email */
function inbox(email) {
  const [name, domain = ''] = email.trim().toLowerCase().split('@');
  if (!['gmail.com', 'googlemail.com'].includes(domain)) return `${name}@${domain}`;
  return `${name.replace(/\+.*$/, '').replaceAll('.', '')}@gmail.com`;
}

/** Gmail's own list of unread messages, for the account with this address. @param {string} email */
async function findInbox(email) {
  for (let account = 0; account < ACCOUNTS; account++) {
    const reply = await fetch(`${GMAIL}/u/${account}/feed/atom`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!reply?.ok) return null;
    const feed = await reply.text();
    const owner = /<title>[^<]*?([^\s<>]+@[^\s<>]+)[^<]*<\/title>/.exec(feed)?.[1];
    if (!owner) return null;
    if (inbox(owner) === inbox(email)) return { account, feed };
  }
  return null;
}

/** Runs in Gmail's page. @param {string} id */
function readMessage(id) {
  const bodies = [...document.querySelectorAll(`[data-legacy-message-id="${id}"] .a3s`)];
  const body = /** @type {HTMLElement | undefined} */ (bodies.at(-1));
  if (!body?.innerText.trim()) return null;
  return {
    text: body.innerText.slice(0, 20_000),
    links: [...body.querySelectorAll('a')].map((link) => link.href).filter((href) => href.length <= 4000).slice(0, 100),
  };
}

/** @type {import('./index.js').Commands} */
export const emailCommands = {
  async 'internal.email.list'({ email, tab }) {
    const page = tab === undefined ? undefined : (await requireTab(tab)).url;
    // What the host needs to look for a confirmation, once a submission in this tab has no clear end.
    const { sent, pressedAt, openedAt, addresses } = tab === undefined ? /** @type {import('../shared/submission.js').TabRecord} */ ({}) : await recordOf(tab);
    const unsettled = sent && sent !== 'submitted' && pressedAt ? { pressedAt, addresses: addresses ?? [] } : undefined;
    return { page, unsettled, askedAt: pressedAt ?? openedAt, inbox: await findInbox(email) };
  },

  /**
   * Opens one message in a tab of its own, reads it and closes the tab. The Bot can't use that tab.
   * With `waitingTab`, it stops once the application that wants the message is closed.
   */
  async 'internal.email.open'({ account, id, waitingTab }) {
    const isWanted = async () => waitingTab === undefined || Boolean(await chrome.tabs.get(waitingTab).catch(() => null));
    if (!(await isWanted())) return null;
    const tab = await createTab(`${GMAIL}/u/${Number(account)}/#all/${encodeURIComponent(id)}`, false);
    if (tab?.id == null) return null;
    const target = { tabId: tab.id };
    try {
      const deadline = Date.now() + OPEN_MS;
      while (Date.now() < deadline && await isWanted()) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        const [answer] = await chrome.scripting.executeScript({ target, func: readMessage, args: [String(id)] }).catch(() => []);
        if (answer?.result) return answer.result;
      }
      return null;
    } finally {
      await chrome.tabs.remove(tab.id).catch(() => {});
    }
  },
};
