/**
 * Shares what's waiting with the Applicant's phone or another computer, through their private link.
 * It's on only while something is waiting for them.
 */
import { isSecret } from '../live/room.js';
import { fromFormPage } from '../shared/form-pages.js';
import { askHost } from '../shared/host.js';
import { cards, list, lookNow, onChange, tabOf } from './handoffs.js';
import { press, type, unwatch, watch } from './view.js';

const PAGE = 'live/share.html';
const LINK = /^https:\/\/applywithform\.com\/live\/?#([\w-]{43})$/;

/** @type {chrome.runtime.Port | undefined} */
let port;
/** @type {Set<string>} */
const devices = new Set();
/** @type {any} */
let details = { on: false };

/** @param {string} id @param {any} message */
const send = (id, message) => port?.postMessage({ type: 'send', id, message });

/** @param {string} [only] */
async function sendCards(only) {
  const now = { type: 'cards', computer: details.name, cards: await cards() };
  for (const id of only ? [only] : devices) send(id, now);
}

/** @param {string} device @param {any} message what another device asked for */
async function answer(device, message) {
  if (message?.type === 'list') return sendCards(device);
  if (message?.type === 'pointer') return press(device, message);
  if (message?.type === 'text') return type(device, message.text);
  if (message?.type === 'unwatch') return unwatch(device);
  if (message?.type === 'answer') {
    try {
      await askHost('handoffs.answer', { id: message.id, answer: message.answer });
      send(device, { type: 'answered', id: message.id, request: message.request });
    } catch (/** @type {any} */ error) {
      send(device, { type: 'answered', id: message.id, request: message.request, problem: error.message });
    }
    return;
  }
  if (message?.type !== 'watch') return;
  const handoff = (await list()).find(({ id }) => id === message.id);
  const tab = handoff?.reason === 'captcha' ? await tabOf(handoff) : null;
  if (!handoff || !tab) return send(device, { type: 'view', id: message.id, state: 'failed', message: 'That page isn’t open any more. Your agent will open it again.' });
  watch(device, handoff.id, handoff.tab, send, () => void lookNow(handoff.id));
}

/** Tells the hidden page which link to answer, and waits until it does. @param {any} next */
function change(next) {
  const current = port;
  if (!current) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      current.onMessage.removeListener(hear);
      resolve(undefined);
    };
    const hear = (/** @type {any} */ message) => message.type === 'changed' && finish();
    const timer = setTimeout(finish, 3000);
    current.onMessage.addListener(hear);
    current.postMessage({ type: 'change', details: next });
  });
}

/** @type {Promise<void>} */
let settling = Promise.resolve();
/** Opens or closes the connection to match what's waiting. */
export function settle() {
  return (settling = settling.then(async () => {
    details = await askHost('live.read');
    void rememberForMyChromes().catch(() => {});
    const isOpen = await chrome.offscreen.hasDocument();
    const isWanted = details.on && (devices.size > 0 || (await cards()).length > 0);
    if (isWanted && !isOpen) {
      await chrome.offscreen.createDocument({ url: PAGE, reasons: [chrome.offscreen.Reason.WEB_RTC], justification: 'Connects to your own phone or computer, so you can answer what your agent is waiting for.' });
    } else if (isWanted) await change(details);
    else if (isOpen) {
      // It says goodbye first, so the other devices don't wait for this one.
      await change(null);
      await chrome.offscreen.closeDocument();
      for (const id of devices) unwatch(id);
      devices.clear();
    }
    if (devices.size) await sendCards();
  }).catch(() => {}));
}

/** Chrome keeps this in step between browsers signed in to the same Google account, so they're linked already. */
async function rememberForMyChromes() {
  if (!details.computer) return;
  const key = `live.${details.computer}`;
  const saved = (await chrome.storage.sync.get(key))[key];
  if (!details.on) return void (saved && (await chrome.storage.sync.remove(key)));
  if (/** @type {any} */ (saved)?.secret !== details.secret) await chrome.storage.sync.set({ [key]: { secret: details.secret, name: details.name } });
}

/** The agents' computers this Chrome knows about, other than itself. @returns {Promise<{secret: string, name?: string}[]>} */
export async function otherComputers() {
  const mine = await askHost('live.read').catch(() => ({}));
  const synced = Object.entries(await chrome.storage.sync.get(null).catch(() => ({}))).flatMap(([key, value]) => (key.startsWith('live.') ? [value] : []));
  const { opened = [] } = /** @type {any} */ (await chrome.storage.local.get('opened'));
  const found = new Map();
  for (const item of /** @type {any[]} */ ([...synced, ...opened])) if (isSecret(item?.secret) && item.secret !== mine.secret) found.set(item.secret, item);
  return [...found.values()].slice(-4);
}

/** Forgets a computer whose link was opened here. @param {string} secret */
async function forget(secret) {
  const { opened = [] } = /** @type {any} */ (await chrome.storage.local.get('opened'));
  await chrome.storage.local.set({ opened: opened.filter((/** @type {any} */ item) => item.secret !== secret) });
  for (const [key, value] of Object.entries(await chrome.storage.sync.get(null))) {
    if (key.startsWith('live.') && /** @type {any} */ (value)?.secret === secret) await chrome.storage.sync.remove(key);
  }
}

export function watchLive() {
  onChange(() => void settle());

  chrome.runtime.onConnect.addListener((connected) => {
    if (connected.name !== 'form.share' || !connected.sender || !fromFormPage(connected.sender)) return;
    port = connected;
    devices.clear();
    connected.onDisconnect.addListener(() => {
      if (port === connected) port = undefined;
    });
    connected.onMessage.addListener(({ type: kind, id, message }) => {
      if (kind === 'join') {
        devices.add(id);
        void sendCards(id);
      } else if (kind === 'leave') {
        devices.delete(id);
        unwatch(id);
        void settle();
      } else if (kind === 'message') void answer(id, message).catch(() => {});
    });
    void askHost('live.read').then((now) => {
      details = now;
      if (now.on) connected.postMessage({ type: 'change', details: now });
    }).catch(() => {});
  });

  // Opening the link once in a Chrome that has Form links the two.
  chrome.tabs.onUpdated.addListener(async (_tab, { url }) => {
    const secret = url?.match(LINK)?.[1];
    if (!secret) return;
    const { opened = [] } = /** @type {any} */ (await chrome.storage.local.get('opened'));
    if (!opened.some((/** @type {any} */ item) => item.secret === secret)) await chrome.storage.local.set({ opened: [...opened, { secret }].slice(-4) });
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (!['form.other_computers', 'form.forget_computer'].includes(message?.type) || !fromFormPage(sender)) return false;
    (message.type === 'form.other_computers' ? otherComputers() : forget(message.secret)).then((result) => reply({ result }), () => reply({ result: [] }));
    return true;
  });
}

/** @type {import('./index.js').Commands} */
export const liveCommands = {
  async 'live.settle'() {
    await settle();
    return true;
  },
};
