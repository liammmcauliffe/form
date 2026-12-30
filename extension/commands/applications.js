import { employerOf } from '../shared/employers.js';
import { isBlank, noteFilled } from '../shared/filled.js';
import { callPage, inTab } from '../shared/page.js';
import { noteApplication, recordOf, updateRecord } from '../shared/submission.js';
import { clearHandoff, followHandoff } from './handoffs.js';
import { FormError } from '../shared/peer.js';
import { isEmptied, openAgain, openTab, requirePage, requireTab, waitForLoad } from '../shared/tabs.js';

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

/** The longest a page gets to act on answers that were quick to fill, such as while its server has a look. */
const REACT_MS = 1000;

/**
 * Fills some answers, then checks all of them: a later answer can change an earlier one, so only
 * what's there at the end counts.
 * @param {number} tab @param {Filled[]} answers the ones to fill @param {Filled[]} all
 * @param {boolean} [isAgain] whether the page has already undone these once, which may take it as long the next time
 */
async function fillAll(tab, answers, all, isAgain = false) {
  const started = Date.now();
  for (const answer of answers) answer.filled = (await callField(tab, answer.field, 'fill', answer.value)) ?? GONE;
  // Filling is quick, so without this the page would be checked before it has acted on the first answers.
  const react = Math.min(REACT_MS - SETTLE_MS, isAgain ? REACT_MS : answers.reduce((sum, { filled }) => sum + (filled.quick ?? 0), 0));
  const early = react - (Date.now() - started);
  if (early > 0) await new Promise((resolve) => setTimeout(resolve, early));
  await settle(tab);
  return checkFields(tab, all.filter((answer) => answer.filled.status === 'filled'));
}

/** What's on the page right now. @param {number} tab @param {boolean} [isQuick] whether not to wait again for dropdowns that stayed silent */
async function snapshot(tab, isQuick = false) {
  let frames = await callPage(tab, 'read', [isQuick]);
  if (!frames.some(({ frame }) => frame === 0)) {
    // The page moved on while Form was reading it, as a bot check does when it passes by itself.
    await settle(tab);
    frames = await callPage(tab, 'read', [isQuick]);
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

/** How long a page has to stay the same before Form believes it has finished. */
const SETTLE_MS = 300;

/** Waits for every frame to load and stop changing. @param {number} tab @param {boolean | 'reread'} [already] whether a page that stopped a while ago needs no more waiting */
async function settle(tab, already = false) {
  const loaded = await waitForLoad(tab);
  await callPage(tab, 'settle', [SETTLE_MS, 8000, already]);
  if (!loaded || (await requireTab(tab)).status === 'complete') return;
  // The page added a frame, which may be the application itself.
  await waitForLoad(tab);
  await callPage(tab, 'settle');
}

/** Reads the whole page. Call it inside inTab. @param {number} tab @param {boolean | 'reread'} [already] see settle(). Only for a page Form hasn't just done something to. */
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

/**
 * Reads a page that has just opened. Many sites fetch their questions after loading.
 * @param {number} tab @param {boolean} [isOpening] whether the job was only just opened, so its Apply button may still be on the way
 */
export async function readNewForm(tab, isOpening = false) {
  const started = Date.now();
  let revealed = 0;
  for (;;) {
    const form = await readForm(tab);
    const isReady = form.pageProblem || form.submitted || form.login?.length || form.fields?.length
      || form.uploads?.some((/** @type {any} */ upload) => upload.file || upload.required || upload.label !== 'File upload')
      || form.checks?.some((/** @type {any} */ check) => check.kind === 'bot_check')
      || form.buttons.some((/** @type {any} */ button) => button.kind === 'start' || button.kind === 'sign_in' && !button.disabled || button.privacy);
    if (isReady) return form;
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

/**
 * What Form can say about a tab that lost its page after submit was pressed, or undefined if it never was.
 * The page isn't opened again, because the Bot could then fill it in and send a second application.
 * @param {number} tab
 */
export async function withoutPage(tab) {
  const { url, title } = await requireTab(tab);
  const { sent, pressedAt, ready } = await recordOf(tab);
  if (!sent && !pressedAt && !ready) return undefined;
  const form = await noteApplication({ tab, url, title, fields: [] });
  return form.submitted ? form : { ...form, message: ready && !sent && !pressedAt
    ? "Chrome unloaded this page while it waited for the Applicant to submit it. Form can't tell whether they did, so it won't open it again. Ask them. If they say it wasn't sent, open it again with open_application and notSent: true."
    : "Form already pressed submit in this tab and couldn't tell whether it worked, and Chrome has unloaded the page since. Form won't open it again. Look for the employer's confirmation with check_email, or ask the Applicant. Only if they say it wasn't sent, open it again with open_application and notSent: true." };
}

/** @param {number} tab */
async function readAgain(tab) {
  const known = await withoutPage(tab);
  if (known) return known;
  const { jobUrl, firstAccess } = await recordOf(tab);
  // Only the original background tab, before any button press or Handoff. Reading
  // again cannot rule out an earlier submission, even if the form still looks blank.
  const now = await requireTab(tab);
  if (!jobUrl || firstAccess == null || now.lastAccessed !== firstAccess || now.active || !now.autoDiscardable ||
      !isEmptied(now) || now.pendingUrl || now.url !== new URL(jobUrl).href) {
    throw new FormError('page_unloaded', "Chrome lost this page. Form can't tell whether the application was sent, so it won't open it again. Ask whether it was sent. Only if the Applicant confirms it wasn't, use open_application.");
  }
  await openAgain(tab, now.url, firstAccess);
  const form = await readNewForm(tab).catch((/** @type {any} */ error) => {
    throw error.code === 'page_unloaded' ? new FormError('page_unavailable', 'This page crashed again as soon as Form opened it. Set the job aside, or try it later.') : error;
  });
  return { ...form, reopened: true, message: "Chrome had unloaded this page, or it crashed, so Form opened it again. Unsaved answers may be gone. Check the job, the current step and any saved answers before filling in what is missing." };
}

/** Every field id on the page. @param {number} tab */
async function fieldIds(tab) {
  const frames = await callPage(tab, 'present');
  return new Set(frames.flatMap(({ frame, result }) => result.map((/** @type {string} */ id) => `${frame}-${id}`)));
}

/** @type {import('./index.js').Commands} */
export const applicationCommands = {
  async 'application.open'({ url }) {
    const openedAt = Date.now();
    const tab = await openTab(url);
    try {
      const page = await inTab(tab, async () => {
        const { active, lastAccessed } = await requireTab(tab);
        await updateRecord(tab, { jobUrl: url, openedAt, firstAccess: active ? undefined : lastAccessed });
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
    const now = await requireTab(tab);
    if (isEmptied(now)) return readAgain(tab);
    const page = await readForm(tab, isNew ? false : 'reread');
    return page.loading || lacksApply(page) || isNew && offersNothing(page) ? readNewForm(tab) : page;
  }),

  /** `isQuick` is for the Bot's own answers, which it often sends a few at a time. Every other read waits for silent dropdowns again. */
  'form.fill': ({ tab, answers, isQuick = false }) =>
    inTab(tab, async () => {
      await requirePage(tab);
      const before = await fieldIds(tab);
      /** @type {Filled[]} */
      const filled = [];
      for (const { field, value } of answers) filled.push({ field, value, filled: GONE });
      let held = await fillAll(tab, filled, filled);
      // A page can answer an early question by drawing itself again without the later ones.
      const lost = filled.filter((answer) => answer.filled.quick && held.get(answer)?.status === 'empty' && held.get(answer).message);
      if (lost.length) held = await fillAll(tab, lost, filled, true);
      const form = await snapshot(tab, isQuick);
      // The page can empty an answer after it was checked and before it was read, so anything that now looks empty is checked again.
      const blank = new Set(form.fields.filter((/** @type {any} */ { value }) => isBlank(value)).map((/** @type {any} */ { id }) => id));
      const doubtful = filled.filter((answer) => held.get(answer)?.status === 'filled' && !isBlank(answer.value) && blank.has(answer.field));
      if (doubtful.length) {
        const checked = await checkFields(tab, doubtful);
        for (const answer of doubtful) held.set(answer, checked.get(answer) ?? GONE);
      }
      const results = filled.map((answer) => ({ field: answer.field, ...(answer.filled.status === 'filled' ? held.get(answer) ?? GONE : answer.filled) }));
      await noteFilled(tab, results, form, filled);
      const appeared = form.fields.filter((/** @type {any} */ { id }) => !before.has(id)).map((/** @type {any} */ { id }) => id);
      return { results, ...(appeared.length ? { appeared } : {}), form };
    }),

  'form.search': ({ tab, field, query }) =>
    inTab(tab, async () => {
      await requirePage(tab);
      const found = await callField(tab, field, 'search', query);
      if (!found) throw new FormError('not_found', GONE.message);
      return { field, ...found };
    }),
};
