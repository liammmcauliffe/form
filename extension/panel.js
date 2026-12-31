/** Form's side panel: what needs the Applicant, one thing at a time. */
import { drawBrain } from './brain.js';
import { openMemory } from './commands/memory.js';
import { Deck, make } from './live/cards.js';
import { showRemote } from './live/remote.js';
import { CATALOGUE, looksSensitive } from './shared/catalogue.js';
import { ask } from './shared/ask.js';
import { needsInstall, showInstall } from './shared/install.js';

const REFRESH_MS = 1500;
const LINKS_MS = 10_000;

/** @template {HTMLElement} [T=HTMLElement] @param {string} selector */
const find = (selector) => /** @type {T} */ (document.querySelector(selector));

/** @param {string} type @param {any} [details] */
async function tell(type, details) {
  const reply = await chrome.runtime.sendMessage({ type, ...details });
  if (reply?.error) throw Object.assign(new Error(reply.error.message ?? reply.error), { code: reply.error.code });
  return reply?.result;
}

const clear = /** @type {HTMLButtonElement} */ (find('#clear'));
/** @param {string} id */
async function dismiss(id) {
  await ask('handoffs.remove', { id }).catch((error) => {
    if (error.code !== 'handoff_gone') throw error;
  });
}

const mine = new Deck(find('#mine'), {
  async answer(id, answer) {
    await ask('handoffs.answer', { id, answer });
    await refresh();
  },
  async go(id) {
    await tell('form.show_handoff', { id });
  },
  async remove(id) {
    await dismiss(id);
    await refresh();
  },
});

clear.addEventListener('click', async () => {
  clear.disabled = true;
  try {
    for (const { id } of mine.cards) await dismiss(id);
    await refresh();
  } catch {
    mine.say('Couldn’t clear the list. Try again.');
  } finally {
    clear.disabled = false;
  }
});

/** Agents on other computers, by their link's secret. @type {Map<string, {section: HTMLElement, count: number, close: () => void}>} */
const others = new Map();
const elsewhere = () => [...others.values()].reduce((sum, { count }) => sum + count, 0);

let count = 0;
let isConnected = false;
const showEmpty = () => (find('#empty').hidden = !isConnected || count > 0 || elsewhere() > 0);

async function refresh() {
  const cards = await tell('form.cards');
  find('#offline').hidden = true;
  showInstall();
  isConnected = true;
  count = cards.length;
  clear.hidden = !count;
  mine.show(cards);
  showEmpty();
}

/** Shows the agents linked with this Chrome. They only connect while this panel is open. */
async function link() {
  const known = document.visibilityState === 'visible' ? await tell('form.other_computers') : [];
  for (const [secret, { section, close }] of others) {
    if (known.some((/** @type {any} */ item) => item.secret === secret)) continue;
    close();
    section.remove();
    others.delete(secret);
  }
  for (const { secret, ...options } of known) {
    if (others.has(secret)) continue;
    const name = make('span', { className: 'quiet' });
    const forget = make('button', { type: 'button', className: 'plain' }, 'Unlink');
    const deck = make('section', { className: 'deck', hidden: true });
    const section = make('section', { className: 'computer', hidden: true }, make('div', { className: 'from' }, name, forget), deck);
    const entry = { section, count: 0, close: () => {} };
    others.set(secret, entry);
    find('#others').append(section);
    forget.addEventListener('click', async () => {
      await tell('form.forget_computer', { secret });
      await link();
    });
    const room = await showRemote(deck, { secret, ...options }, (state) => {
      entry.count = state.connected ? state.count : 0;
      section.hidden = !entry.count;
      name.textContent = `On ${state.name || 'your agent’s computer'}`;
      // This Chrome may only be here to help an agent somewhere else.
      if (entry.count) find('#install').hidden = true;
      showEmpty();
    });
    entry.close = () => room.close();
  }
}

find('#memory').addEventListener('click', () => void openMemory());

/** Draws the brain from what Form remembers. */
async function showMemory() {
  const { facts, resume, documents } = await ask('memory.read');
  const total = facts.length + (resume ? 1 : 0) + documents.length;
  find('#remembers').textContent = total ? `${total} saved in Memory` : 'Send your agent “Set up Form” to start.';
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

const progress = /** @type {HTMLDetailsElement} */ (document.querySelector('#progress'));
/** @type {Record<string, string>} */
const states = { filling: 'In progress', paused: 'Needs you', consent: 'Check chat', checking: 'Checking', unclear: 'Unconfirmed', submitted: 'Submitted', ready: 'Review', resume: 'Answered' };
let reading = false;
async function showTabs() {
  if (!progress.open || reading || document.hidden) return;
  reading = true;
  const list = find('#progress ul');
  try {
    const { tabs } = await tell('form.progress');
    list.replaceChildren(...tabs.map((/** @type {any} */ item) =>
      make('li', {}, make('span', {}, item.title || 'Application'), make('b', {}, states[item.state]))));
    if (!tabs.length) list.append(make('li', {}, 'No application tabs open.'));
  } catch {
    list.textContent = 'Couldn’t load open tabs. Retrying…';
  } finally {
    reading = false;
  }
}
progress.addEventListener('toggle', showTabs);
setInterval(showTabs, 5000);

void link().catch(() => {});
setInterval(() => void link().catch(() => {}), LINKS_MS);
document.addEventListener('visibilitychange', () => void link().catch(() => {}));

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
      isConnected = false;
      count = 0;
      clear.hidden = true;
      mine.show([]);
      showEmpty();
      showInstall(elsewhere() ? undefined : error);
      find('#offline').hidden = needsInstall(error);
    }
  }
  await new Promise((resolve) => setTimeout(resolve, failures === 1 ? 600 : REFRESH_MS));
}
