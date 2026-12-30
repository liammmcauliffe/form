import { FormError } from './peer.js';
import { isFormTab } from './tabs.js';

/** Scripts that make up the page engine, in load order. */
const ENGINE = [
  'page/engine.js', 'page/dom.js', 'page/moving.js', 'page/lists.js', 'page/finders.js', 'page/calendar.js', 'page/fields.js', 'page/fill.js',
  'page/upload.js', 'page/buttons.js', 'page/login.js', 'page/checks.js', 'page/report.js',
];

/** How long a page may take over one call. Sites can take a while to accept a file. */
const ANSWER_MS = 45_000;
const UPLOAD_MS = 110_000;
/** For a page that has already left a script that does nothing unanswered for all of ANSWER_MS. */
const ANSWER_AGAIN_MS = 2000;

/**
 * Lets a page keep drawing while its tab is in the background, where Form's tabs are. Chrome
 * gives those tabs no animation frames. ADP draws its whole page in them, so without this it
 * stays blank. It runs in the page's own world, and does nothing while the tab is in view.
 */
function keepDrawing() {
  const page = /** @type {any} */ (window);
  const mark = Symbol.for('form.drawing');
  if (page[mark]) return;
  Object.defineProperty(page, mark, { value: true });

  /** As many frames a second as a tab in view gets, so an endless animation can't use up the Mac. */
  const MOST = 60;
  const ask = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  /** @type {Map<number, FrameRequestCallback>} */
  const waiting = new Map();
  // Chrome slows a hidden page's timers to one a second, but not its messages.
  const { port1, port2 } = new MessageChannel();
  let isComing = false;
  let second = 0;
  let drawn = 0;

  const draw = () => {
    isComing = false;
    if (!document.hidden) return; // Chrome's own frames are back.
    drawn++;
    const now = performance.now();
    for (const [id, callback] of [...waiting]) {
      if (!waiting.delete(id)) continue; // An earlier one cancelled it.
      cancel(id);
      try {
        callback(now);
      } catch (error) {
        reportError(error);
      }
    }
  };
  const drawSoon = () => {
    if (isComing || !waiting.size || !document.hidden) return;
    isComing = true;
    if (performance.now() - second >= 1000) {
      second = performance.now();
      drawn = 0;
    }
    if (drawn < MOST) port2.postMessage(null);
    else setTimeout(draw, 1000);
  };
  port1.onmessage = draw;
  document.addEventListener('visibilitychange', drawSoon);

  window.requestAnimationFrame = (callback) => {
    const id = ask((now) => {
      if (waiting.delete(id)) callback(now);
    });
    waiting.set(id, callback);
    drawSoon();
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    waiting.delete(id);
    cancel(id);
  };
}

// This has to reach a page before its own scripts ask for a frame, because one asked for earlier never comes.
chrome.webNavigation.onCommitted.addListener(async ({ tabId, documentId }) => {
  if (!documentId || !(await isFormTab(tabId))) return;
  await chrome.scripting
    .executeScript({ target: { tabId, documentIds: [documentId] }, world: 'MAIN', injectImmediately: true, func: keepDrawing })
    .catch(() => {}); // The page has gone, or is one Form can't enter.
});

/** How often to check on a page that's taking a while. */
const CHECK_MS = 1500;

/**
 * Wakes a tab Chrome has frozen. It freezes busy tabs in the background when the battery is
 * low, and a frozen page answers nothing. Only showing the tab wakes it, so this shows it for
 * a moment and then goes back to the one the Applicant was on.
 * @param {number} tab
 */
async function wake(tab) {
  const { frozen, windowId, active } = /** @type {any} */ (await chrome.tabs.get(tab).catch(() => ({})));
  if (!frozen || active) return;
  const [current] = await chrome.tabs.query({ active: true, windowId });
  await chrome.tabs.update(tab, { active: true });
  for (let tries = 0; tries < 20; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (!(/** @type {any} */ (await chrome.tabs.get(tab).catch(() => ({}))).frozen)) break;
  }
  // Unless the Applicant has moved to another tab in the meantime.
  const [now] = await chrome.tabs.query({ active: true, windowId });
  if (now?.id === tab && current?.id !== undefined) await chrome.tabs.update(current.id, { active: true }).catch(() => {});
}

/**
 * Keeps a tab awake while a page is working, and notices if the page stops answering meanwhile.
 * @template T @param {number} tab @param {chrome.scripting.InjectionTarget} target @param {Promise<T>} work @returns {Promise<T>}
 */
async function awake(tab, target, work) {
  const check = setInterval(() => {
    // Chrome can freeze the page partway through, and picks up where it left off once it wakes.
    void wake(tab).catch(() => {});
    // Work that takes long says nothing by itself: it may be waiting for the site.
    if (!silentSince.has(tab)) void findEngine(tab, target).catch(() => {});
  }, CHECK_MS);
  try {
    return await work;
  } finally {
    clearInterval(check);
  }
}

/** A page that's showing a pop-up message runs nothing until someone closes it. @template T @param {Promise<T>} work @param {number} limitMs @returns {Promise<T>} */
function inTime(work, limitMs) {
  /** @type {any} */
  let timer;
  const tooLong = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new FormError('page_busy', "The page isn't answering. It may be showing a pop-up message. Set this job aside and ask the Applicant to look at the tab.")), limitMs);
  });
  return /** @type {Promise<T>} */ (Promise.race([work, tooLong])).finally(() => clearTimeout(timer));
}

/** @type {Map<number, Promise<unknown>>} */
const lanes = new Map();

/**
 * Runs work on one tab at a time, so commands never overlap on a page.
 * @template T @param {number} tab @param {() => Promise<T>} work @returns {Promise<T>}
 */
export function inTab(tab, work) {
  const run = (lanes.get(tab) ?? Promise.resolve()).then(work, work);
  const settled = run.catch(() => {});
  lanes.set(tab, settled);
  void settled.then(() => {
    if (lanes.get(tab) === settled) lanes.delete(tab);
  });
  return run;
}

/**
 * When each tab was first asked something it hasn't answered since. One pop-up message can hold
 * up many commands, and this lets them share one long wait. The script stays in the page's queue
 * after Form gives up on it, so a page that was only busy answers it, and gets the full wait again.
 * @type {Map<number, number>}
 */
const silentSince = new Map();
chrome.webNavigation.onCommitted.addListener(({ tabId, frameId }) => void (frameId === 0 && silentSince.delete(tabId)));
chrome.tabs.onRemoved.addListener((tab) => void silentSince.delete(tab));

/** How long a page may still take to answer a script that does nothing. @param {number} tab */
const patience = (tab) => Math.max(ANSWER_AGAIN_MS, ANSWER_MS - (performance.now() - (silentSince.get(tab) ?? performance.now())));

/**
 * Which frames have the page engine. It takes a page no time, so one that doesn't answer isn't running anything.
 * @param {number} tab @param {chrome.scripting.InjectionTarget} target
 */
async function findEngine(tab, target) {
  const asked = performance.now();
  if (!silentSince.has(tab)) silentSince.set(tab, asked);
  try {
    // `copyPage` comes from the last file, so a frame that only got some of them gets them all again.
    const frames = await chrome.scripting.executeScript({ target, injectImmediately: true, func: () => Boolean(globalThis.__form?.copyPage) });
    silentSince.delete(tab);
    return frames;
  } catch (error) {
    // Chrome refused, so the page was never asked.
    if (silentSince.get(tab) === asked) silentSince.delete(tab);
    throw error;
  }
}

/**
 * Puts the page engine in the frames that don't have it yet. Loading its files again changes
 * nothing, but it takes the page longer than most calls do, and filling a form makes dozens.
 * @param {number} tab @param {{documentId: string, result?: boolean}[]} frames
 */
async function addEngine(tab, frames) {
  const without = frames.filter(({ result }) => !result).map(({ documentId }) => documentId);
  await Promise.all(without.map((id) =>
    chrome.scripting.executeScript({ target: { tabId: tab, documentIds: [id] }, files: ENGINE, injectImmediately: true }).catch((error) => {
      // That frame has moved on since. callPage() finds it without an engine, and starts again there.
      if (!/^No document with id/i.test(error.message)) throw error;
    })));
}

/** @typedef {{frameId: number, documentId: string}} Asked */

/** Told when a tab may have gone to another page. @type {Set<(tab: number) => void>} */
const leaving = new Set();
/** @param {{tabId: number, frameId: number}} details */
const mayHaveLeft = ({ tabId, frameId }) => {
  if (frameId === 0) for (const tell of leaving) tell(tabId);
};
chrome.webNavigation.onCommitted.addListener(mayHaveLeft);
// The only news of a page that couldn't be reached, which replaces the old one as well.
chrome.webNavigation.onErrorOccurred.addListener(mayHaveLeft);

/**
 * Waits for a script for as long as its page is there. Chrome can keep a page that was left, frozen,
 * for the Back button, and a script that was waiting in it then never answers. This gives the answer
 * Chrome gives for a page it doesn't keep.
 * @template T @param {number} tab @param {Asked[]} asked @param {Promise<T[]>} work @returns {Promise<T[]>}
 */
function whileThere(tab, asked, work) {
  const first = asked.find((frame) => frame.frameId === 0) ?? asked[0];
  // Chrome names no document at all if the page left at that very moment.
  if (!first) return work;
  const { frameId, documentId } = first;
  /** @type {(tab: number) => void} */
  let tell = () => {};
  const left = new Promise((resolve, reject) => {
    tell = async (where) => {
      if (where !== tab) return;
      // A download leaves the page where it was, and the news of a page can come after Form's first call to it.
      const now = await chrome.webNavigation.getFrame({ tabId: tab, frameId }).catch(() => null);
      if (now?.documentId === documentId && now.documentLifecycle === 'active') return;
      // The script may have started in the new page instead. Then it answers before anything asked after it.
      await chrome.scripting.executeScript({ target: { tabId: tab }, injectImmediately: true, func: () => {} }).catch(() => {});
      if (frameId === 0) resolve([]);
      else reject(new Error(`Frame with ID ${frameId} was removed.`));
    };
    leaving.add(tell);
  });
  return /** @type {Promise<T[]>} */ (Promise.race([work, left])).finally(() => leaving.delete(tell));
}

/** Page engine functions that only look. */
const READS = new Set(['settle', 'read', 'present', 'lookForLogin']);

/**
 * Calls a page engine function in every frame, or in one.
 * Frames Form can't enter are left out.
 *
 * `frame` is a frame's number, or the id Chrome gave the document in it. A document's
 * id stops working as soon as the frame goes anywhere else.
 *
 * @param {number} tab @param {string} name @param {any[]} [args] @param {number | string} [frame] @param {number} [retries]
 * @returns {Promise<{frame: number, document: string, result: any}[]>}
 */
export async function callPage(tab, name, args = [], frame, retries = 5) {
  const target =
    frame === undefined ? { tabId: tab, allFrames: true }
    : typeof frame === 'string' ? { tabId: tab, documentIds: [frame] }
    : { tabId: tab, frameIds: [frame] };
  let results;
  let started = false;
  try {
    await wake(tab).catch(() => {});
    const frames = await inTime(awake(tab, target, findEngine(tab, target)), patience(tab));
    await inTime(awake(tab, target, addEngine(tab, frames)), ANSWER_MS);
    started = true;
    const running = chrome.scripting.executeScript({
      target,
      injectImmediately: true,
      func: async (/** @type {string} */ fn, /** @type {any[]} */ params) => {
        if (!globalThis.__form) return { moved: true };
        try {
          return { ok: await globalThis.__form[fn](...params) };
        } catch (/** @type {any} */ error) {
          return { failed: String(error?.message ?? error) };
        }
      },
      args: /** @type {[string, any[]]} */ ([name, args]),
    });
    results = await inTime(awake(tab, target, whileThere(tab, frames, running)), name === 'attachFile' ? UPLOAD_MS : ANSWER_MS);
  } catch (/** @type {any} */ error) {
    if (error instanceof FormError) throw error;
    if (/showing error page/i.test(error.message)) {
      throw new FormError('page_unavailable', "The site couldn't be reached. Its address may be wrong or no longer in use, or the site may be down.");
    }
    // The page went somewhere else meanwhile. Only what can't have changed anything is tried again.
    if (/^Frame with ID \d+ was removed/i.test(error.message) && !frame && retries > 0 && (!started || READS.has(name))) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return callPage(tab, name, args, frame, retries - 1);
    }
    throw new FormError('page_unavailable', `Form can't work with this page: ${error.message}`);
  }
  const answers = [];
  for (const { frameId, documentId, result } of results) {
    if (result?.failed) throw new FormError('page_error', result.failed);
    if (result?.moved) {
      // Something meant for one document, such as a password, never follows the frame to the next.
      if (typeof frame === 'string') continue;
      // A frame that loaded a new document after getting the engine needs it again.
      if (!retries) throw new FormError('page_busy', 'This frame keeps navigating. Read the page again.');
      const again = callPage(tab, name, args, frameId, retries - 1).catch((error) => {
        if (error.code === 'page_error' || error.code === 'page_busy') throw error;
        return []; // The frame has gone.
      });
      answers.push(...(await again));
    } else if (result) answers.push({ frame: frameId, document: documentId, result: result.ok });
  }
  return answers;
}
