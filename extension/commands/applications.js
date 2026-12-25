import { callPage, inTab } from '../shared/page.js';
import { noteApplication } from '../shared/submission.js';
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
    return { status: 'not_understood', message: 'Something on the page got in the way of this field. Ask the Applicant to fill it.' };
  }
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
  const form = await noteApplication({ tab, url, title, fields: [], ...sections });
  if (form.submitted === true) await clearHandoff(tab);
  return form;
}

/** Waits for every frame to load and stop changing. @param {number} tab */
async function settle(tab) {
  const loaded = await waitForLoad(tab);
  await callPage(tab, 'settle');
  if (!loaded || (await requireTab(tab)).status === 'complete') return;
  // The page added a frame, which may be the application itself.
  await waitForLoad(tab);
  await callPage(tab, 'settle');
}

/** Reads the whole page. Call it inside inTab. @param {number} tab */
export async function readForm(tab) {
  await settle(tab);
  return snapshot(tab);
}

/** Reads a page that has just opened. Many sites fetch their questions after loading. @param {number} tab */
async function readNewForm(tab) {
  const deadline = Date.now() + 6000;
  for (;;) {
    const form = await readForm(tab);
    const isReady = ['fields', 'uploads', 'login'].some((name) => form[name]?.length)
      || form.checks?.some((/** @type {any} */ check) => check.kind === 'bot_check')
      || form.buttons.some((/** @type {any} */ button) => button.kind === 'start');
    if (isReady || Date.now() > deadline) return form;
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
    await followHandoff(url, tab);
    return inTab(tab, () => readNewForm(tab));
  },

  'form.read': ({ tab }) => inTab(tab, () => readForm(tab)),

  'form.fill': ({ tab, answers }) =>
    inTab(tab, async () => {
      await requireTab(tab);
      const before = await fieldIds(tab);
      const outcomes = [];
      for (const { field, value } of answers) {
        outcomes.push((await callField(tab, field, 'fill', value)) ?? GONE);
      }
      // A later answer can change an earlier one, so only trust what's there at the end.
      await settle(tab);
      const results = [];
      for (const [index, { field, value }] of answers.entries()) {
        const outcome = outcomes[index];
        results.push({ field, ...(outcome.status === 'filled' ? ((await callField(tab, field, 'check', value, outcome)) ?? GONE) : outcome) });
      }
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
