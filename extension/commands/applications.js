import { employerOf } from '../shared/employers.js';
import { callPage, inTab } from '../shared/page.js';
import { noteApplication, updateRecord } from '../shared/submission.js';
import { clearHandoff, followHandoff } from './handoffs.js';
import { FormError } from '../shared/peer.js';
import { openTab, requireTab, waitForLoad } from '../shared/tabs.js';

/**
 * Field ids look like "0-k3f12": the frame, then the field within it.
 * @param {string} id
 */
export function splitId(id) {
  const match = /^(\d+)-(.+)$/.exec(id);
  return match ? { frame: Number(match[1]), local: match[2] } : null;
}

const IN_THE_WAY = { status: 'not_understood', message: 'Something on the page got in the way of this field. Ask the Applicant to fill it.' };
const GONE = { status: 'not_found', message: 'That field is no longer on the page. Read the form again.' };

/** Calls a page engine function for one field. @param {number} tab @param {string} field @param {string} name @param {any[]} args */
async function callField(tab, field, name, ...args) {
  const id = splitId(field);
  if (!id) return undefined;
  try {
    return (await callPage(tab, name, [id.local, ...args], id.frame))[0]?.result ?? undefined;
  } catch (/** @type {any} */ error) {
    if (error.code === 'page_busy') throw error;
    // Anything else means the frame has gone, and the field with it.
    if (error.code !== 'page_error') return undefined;
    return IN_THE_WAY;
  }
}

/**
 * What the page holds for each answer Form filled in. Asking about them together lets the page
 * go over its questions once instead of once for each.
 * @typedef {{field: string, value: any, filled: any}} Filled
 * @param {number} tab @param {Filled[]} answers @returns {Promise<Map<Filled, any>>}
 */
async function checkFields(tab, answers) {
  /** @type {Map<number, Filled[]>} */
  const byFrame = new Map();
  for (const answer of answers) {
    const id = splitId(answer.field);
    if (id) byFrame.set(id.frame, [...(byFrame.get(id.frame) ?? []), answer]);
  }
  const held = new Map();
  for (const [frame, asked] of byFrame) {
    let results;
    try {
      results = (await callPage(tab, 'checkAll', [asked.map(({ field, value, filled }) => ({ id: splitId(field)?.local, value, filled }))], frame))[0]?.result ?? [];
    } catch (/** @type {any} */ error) {
      if (error.code === 'page_busy') throw error;
      results = error.code === 'page_error' ? asked.map(() => null) : []; // Otherwise the frame has gone.
    }
    results.forEach((/** @type {any} */ result, /** @type {number} */ index) => held.set(asked[index], result ?? IN_THE_WAY));
  }
  return held;
}

/** What's on the page right now. @param {number} tab */
async function snapshot(tab) {
  let frames = await callPage(tab, 'read');
  if (!frames.some(({ frame }) => frame === 0)) {
    // The page moved on while Form was reading it, as a bot check does when it passes by itself.
    await settle(tab);
    frames = await callPage(tab, 'read');
  }
  const { url, title } = await requireTab(tab);
  /** @type {Record<string, any[]>} */
  const sections = {};
  for (const { frame, result } of frames) {
    for (const [name, items] of Object.entries(result)) {
      sections[name] ??= [];
      sections[name].push(...items.map((/** @type {any} */ item) => ({ ...item, id: `${frame}-${item.id}` })));
    }
  }
  if (url && /^\/(?:[^/]+\/)?404(?:-page)?\/?$/i.test(new URL(url).pathname)) {
    return { tab, url, title, pageProblem: 'Page not found (404)', fields: [], uploads: [], buttons: [], login: [], checks: [] };
  }
  const form = await noteApplication({ tab, url, title, fields: [], ...sections });
  if (form.submitted === true) await clearHandoff(tab);
  // For the host, which says whether a login is saved.
  const employer = form.login?.length ? await employerOf(tab) : undefined;
  return employer ? { ...form, loginEmployer: employer } : form;
}

/** Waits for every frame to load and stop changing. @param {number} tab @param {boolean} [already] whether a page that stopped a while ago needs no more waiting */
async function settle(tab, already = false) {
  const loaded = await waitForLoad(tab);
  await callPage(tab, 'settle', already ? [300, 8000, true] : []);
  if (!loaded || (await requireTab(tab)).status === 'complete') return;
  // The page added a frame, which may be the application itself.
  await waitForLoad(tab);
  await callPage(tab, 'settle');
}

/** Reads the whole page. Call it inside inTab. @param {number} tab @param {boolean} [already] see settle(). Only for a page Form hasn't just done something to. */
export async function readForm(tab, already = false) {
  await settle(tab, already);
  const page = await snapshot(tab);
  if (!page.fields.length && !page.login?.length && !page.submitted && !page.pageProblem &&
      (page.buttons.some((/** @type {any} */ item) => item.disabled && /^(save and continue|next)$/i.test(item.label)) ||
       /\/apply(?:Manually\b|\/?(?:[?#]|$))/i.test(page.url) && !page.buttons.some((/** @type {any} */ item) => !item.disabled && ['start', 'next', 'submit', 'sign_in'].includes(item.kind)))) {
    page.loading = true;
  }
  return page;
}

const READY_MS = 6000;
/** Phenom, which RTX and others use, can draw a job's Apply button long after the rest of the page. */
const APPLY_MS = 15_000;
const REVEAL_MS = 1500;

/** Whether this is a job's own page that shows no way to apply yet. @param {any} page */
const lacksApply = (page) =>
  /\/jobs?\/[^/]+/i.test(new URL(page.url).pathname) && !page.pageProblem && !page.submitted && !page.login?.length && !page.fields.length && !page.uploads?.length &&
  !page.checks?.some((/** @type {any} */ check) => check.kind === 'bot_check') &&
  !page.buttons.some((/** @type {any} */ button) => ['start', 'submit', 'next'].includes(button.kind));

/** Whether there's nothing to answer or press yet, as on a page that's still drawing itself. @param {any} page */
const offersNothing = (page) =>
  !page.fields.length && !page.uploads?.length && !page.login?.length && !page.checks?.length && !page.submitted && !page.pageProblem &&
  !page.buttons.some((/** @type {any} */ item) => !item.disabled && ['start', 'next', 'submit', 'sign_in'].includes(item.kind));

/** Whether there's something to go on with, so there's no need to wait for more. @param {any} form */
const isReady = (form) =>
  form.pageProblem || form.submitted || form.login?.length || form.fields?.length
  || form.uploads?.some((/** @type {any} */ upload) => upload.file || upload.required || upload.label !== 'File upload')
  || form.checks?.some((/** @type {any} */ check) => check.kind === 'bot_check')
  || form.buttons.some((/** @type {any} */ button) => button.kind === 'start' || button.kind === 'sign_in' && !button.disabled || button.privacy);

/** What the Bot would see on a page, to tell whether anything came of waiting. @param {any} page */
const seenOn = ({ loading, ...page }) => JSON.stringify(page);

/**
 * Reads again a page that Form has already waited out, without waiting for it once more.
 * @param {number} tab @param {any} page what it holds now
 * @returns {Promise<any>} nothing if something has happened on the page since, so it deserves the full wait
 */
async function readWaitedOut(tab, page) {
  const seen = seenOn(page);
  const frames = await callPage(tab, 'isWaitedOut', [seen]);
  // A frame that's new since then hasn't been waited for.
  if (!frames.some(({ frame }) => frame === 0) || !frames.every(({ result }) => result)) return undefined;
  // The page may only now be ready to draw what it shows on scrolling.
  await callPage(tab, 'revealPosting', [], 0);
  const now = await readForm(tab, true);
  if (seenOn(now) !== seen) return undefined;
  await callPage(tab, 'noteWaitedOut', [seen]);
  const { loading, ...rest } = now;
  return { ...rest, unchanged: true };
}

/**
 * Reads a page that has just opened. Many sites fetch their questions after loading.
 * @param {number} tab @param {boolean} [isOpening] whether the job was only just opened, so its Apply button may still be on the way
 */
export async function readNewForm(tab, isOpening = false) {
  const started = Date.now();
  let revealed = 0;
  for (;;) {
    const form = await readForm(tab);
    if (isReady(form)) return form;
    // Once isn't enough: the part that holds Apply may not have been there to scroll to.
    if (/\/jobs?\//i.test(form.url) && Date.now() - revealed > REVEAL_MS) {
      revealed = Date.now();
      await callPage(tab, 'revealPosting', [], 0);
    }
    const waited = Date.now() - started;
    if (isOpening && lacksApply(form)) {
      if (waited > APPLY_MS) return { ...form, loading: true };
    } else if (waited > READY_MS) return form.buttons.length && !form.loading ? form : { ...form, loading: true };
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
}

/** Every field id on the page. @param {number} tab */
async function fieldIds(tab) {
  const frames = await callPage(tab, 'present');
  return new Set(frames.flatMap(({ frame, result }) => result.map((/** @type {string} */ id) => `${frame}-${id}`)));
}

/** @type {import('./index.js').Commands} */
export const applicationCommands = {
  async 'application.open'({ url }) {
    const tab = await openTab(url);
    try {
      const page = await inTab(tab, async () => {
        await updateRecord(tab, { jobUrl: url });
        return readNewForm(tab, true);
      });
      await followHandoff(url, tab);
      if (!page.pageProblem && !page.submitted && !page.login?.length && !page.fields?.length &&
          /\/jobs?\/[^/]+/i.test(new URL(url).pathname) && /^\/(?:careers|lp\/careers-update)?\/?$/i.test(new URL(page.url).pathname) &&
          !page.buttons.some((/** @type {any} */ button) => button.kind === 'start')) {
        return { ...page, pageProblem: 'The job link redirected to a general page with no application.' };
      }
      return page;
    } catch (/** @type {any} */ error) {
      if (error.code === 'page_unavailable') await chrome.tabs.remove(tab).catch(() => {});
      if (error.code === 'page_busy') {
        const current = await chrome.tabs.get(tab).catch(() => null);
        if (current && (!current.url || current.url === 'about:blank') && (!current.pendingUrl || current.pendingUrl === new URL(url).href)) {
          await chrome.tabs.remove(tab).catch(() => {});
          throw new FormError('page_unavailable', 'The site did not load in time. Try opening it again later.');
        }
      }
      throw error;
    }
  },

  /** `isNew` says the tab has only just moved on to this page, whose questions may still be on their way. */
  'form.read': ({ tab, isNew = false }) => inTab(tab, async () => {
    const page = await readForm(tab, !isNew);
    if (!page.loading && !lacksApply(page) && !(isNew && offersNothing(page))) return page;
    // Only a wait that began here counts, not the one on opening: Apply can come after that one.
    const known = isNew ? undefined : await readWaitedOut(tab, page);
    if (known) return known;
    const waited = await readNewForm(tab);
    if (!isNew && !isReady(waited) && seenOn(waited) === seenOn(page)) await callPage(tab, 'noteWaitedOut', [seenOn(page)]);
    return waited;
  }),

  'form.fill': ({ tab, answers }) =>
    inTab(tab, async () => {
      await requireTab(tab);
      const before = await fieldIds(tab);
      /** @type {Filled[]} */
      const filled = [];
      for (const { field, value } of answers) {
        filled.push({ field, value, filled: (await callField(tab, field, 'fill', value)) ?? GONE });
      }
      // A later answer can change an earlier one, so only trust what's there at the end.
      await settle(tab);
      const held = await checkFields(tab, filled.filter((answer) => answer.filled.status === 'filled'));
      const results = filled.map((answer) => ({ field: answer.field, ...(answer.filled.status === 'filled' ? held.get(answer) ?? GONE : answer.filled) }));
      const form = await snapshot(tab);
      const appeared = form.fields.filter((/** @type {any} */ { id }) => !before.has(id)).map((/** @type {any} */ { id }) => id);
      return { results, ...(appeared.length ? { appeared } : {}), form };
    }),

  'form.search': ({ tab, field, query }) =>
    inTab(tab, async () => {
      await requireTab(tab);
      const found = await callField(tab, field, 'search', query);
      if (!found) throw new FormError('not_found', GONE.message);
      return { field, ...found };
    }),
};
