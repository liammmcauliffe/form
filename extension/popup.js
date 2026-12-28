/** The "needs you" list: every application waiting for the Applicant. */
import { drawBrain } from './brain.js';
import { openMemory } from './commands/memory.js';
import { CATALOGUE, looksSensitive } from './shared/catalogue.js';
import { ask } from './shared/ask.js';
import { needsInstall, showInstall } from './shared/install.js';

/** @typedef {import('../src/store/handoffs.js').Handoff} Handoff */

const REFRESH_MS = 1500;

/** @template {HTMLElement} [T=HTMLElement] @param {string} selector */
const find = (selector) => /** @type {T} */ (document.querySelector(selector));

/** @param {string} tag @param {Record<string, any>} properties @param {(Node | string)[]} children @returns {any} */
const make = (tag, properties, ...children) => {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
};

/** @param {Handoff} handoff */
const reasonOf = ({ reason, question, note }) => (reason === 'captcha' ? 'Solve a CAPTCHA' : (question ?? note));

/** What the Applicant does after dealing with these. @param {Handoff[]} handoffs */
function nextStep(handoffs) {
  const has = (/** @type {Handoff['reason']} */ reason) => handoffs.some((handoff) => handoff.reason === reason);
  return [
    (has('question') || has('agreement')) && 'Answer questions in your agent’s chat.',
    has('captcha') && 'After you solve a CAPTCHA, tell your agent right away, because it can expire.',
    has('sign_in') && 'Form has filled in each sign-in. Press its button. If your agent has stopped by then, tell it you’re done.',
    has('other') && !has('captcha') && 'Tell your agent when you’re done.',
  ].filter(Boolean).join(' ');
}

/** @param {string} [text] */
function showProblem(text = '') {
  find('#problem').textContent = text;
  find('#problem').hidden = !text;
}

/** @param {Handoff} handoff */
function row(handoff) {
  const { id, job, employer } = handoff;
  const open = make(
    'button',
    { type: 'button', className: 'open' },
    make('span', { className: 'job' }, job),
    make('span', { className: 'employer' }, employer),
    make('span', { className: 'reason' }, reasonOf(handoff)),
  );
  const dismiss = make('button', { type: 'button', className: 'dismiss' }, 'Dismiss');
  dismiss.setAttribute('aria-label', `Dismiss ${job} at ${employer}`);
  const item = make('li', {}, open, dismiss);

  /** @param {() => Promise<void>} work */
  const run = async (work) => {
    showProblem();
    open.disabled = dismiss.disabled = true;
    try {
      await work();
    } catch (/** @type {any} */ error) {
      showProblem(error.message);
    }
    open.disabled = dismiss.disabled = false;
  };

  open.addEventListener('click', () =>
    run(async () => {
      const reply = await chrome.runtime.sendMessage({ type: 'form.show_handoff', id });
      if (reply?.error) throw new Error(reply.error);
      window.close();
    }),
  );
  dismiss.addEventListener('click', () =>
    run(async () => {
      const neighbour = item.nextElementSibling ?? item.previousElementSibling;
      await ask('handoffs.remove', { id }).catch((error) => {
        if (error.code !== 'handoff_gone') throw error;
      });
      await refresh();
      (neighbour?.querySelector('.dismiss') ?? find('#memory')).focus();
    }),
  );
  return item;
}

/** @type {Map<string, {item: HTMLElement, text: string}>} */
const rows = new Map();

/** Changes only the rows that differ, so the keyboard keeps its place. */
async function refresh() {
  /** @type {Handoff[]} */
  const handoffs = await ask('handoffs.list');
  find('#offline').hidden = true;
  showInstall();
  find('#empty').hidden = handoffs.length > 0;
  find('#title').hidden = find('#list').hidden = find('#next').hidden = handoffs.length === 0;
  find('#title').textContent = handoffs.length === 1 ? '1 job needs you' : `${handoffs.length} jobs need you`;
  find('#next').textContent = nextStep(handoffs);
  for (const [id, { item }] of rows) {
    if (handoffs.some((handoff) => handoff.id === id)) continue;
    item.remove();
    rows.delete(id);
  }
  for (const handoff of handoffs) {
    const text = JSON.stringify([handoff.job, handoff.employer, reasonOf(handoff)]);
    const old = rows.get(handoff.id);
    if (old?.text === text) continue;
    const item = row(handoff);
    if (old) old.item.replaceWith(item);
    else find('#list').append(item);
    rows.set(handoff.id, { item, text });
  }
}

find('#memory').addEventListener('click', () => void openMemory());

/** Draws the brain from what Form remembers. */
async function showMemory() {
  const { facts, resume, documents } = await ask('memory.read');
  const count = facts.length + (resume ? 1 : 0) + documents.length;
  find('#remembers').textContent = count ? `Form remembers ${count} ${count === 1 ? 'thing' : 'things'} about you.` : 'Send your agent “Set up Form” to start.';
  drawBrain(/** @type {HTMLCanvasElement} */ (document.querySelector('.brain'))).show(facts.map((/** @type {import('../src/store/facts.js').SavedFact} */ { key, question, value, sensitive }) => {
    const common = CATALOGUE.find((fact) => fact.key === key);
    const section = common?.section ?? 'other';
    return {
      key,
      group: section === 'background' || section === 'demographics' ? 'personal' : section,
      text: sensitive || looksSensitive(question) ? (common?.label ?? question) : value,
    };
  }));
}
let isDrawn = false;

// Chrome may only just have started the connector, so give it a moment before worrying anyone.
let failures = 0;
for (;;) {
  try {
    await refresh();
    if (!isDrawn) {
      isDrawn = true;
      void showMemory().catch(() => (isDrawn = false));
    }
    failures = 0;
  } catch (error) {
    if (++failures > 1) {
      for (const part of ['#empty', '#title', '#list', '#next']) find(part).hidden = true;
      showInstall(error);
      find('#offline').hidden = needsInstall(error);
    }
  }
  await new Promise((resolve) => setTimeout(resolve, failures === 1 ? 600 : REFRESH_MS));
}
