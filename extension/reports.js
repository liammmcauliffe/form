/** Problem reports on the memory page: look at one, send it or delete it. */
import { ask } from './shared/ask.js';
import { make } from './live/cards.js';

const ISSUES = 'https://github.com/liammmcauliffe/form/issues/new';
const section = /** @type {HTMLElement} */ (document.querySelector('#reports'));
const list = /** @type {HTMLElement} */ (section.querySelector('ul'));
const state = /** @type {HTMLElement} */ (document.querySelector('#reports-state'));

/** @typedef {{id: string, createdAt: string, version: string, system: string, browser: string, what: string, url: string}} Summary */

/** @param {Summary} report */
async function download({ id }) {
  let text = '';
  for (let start = /** @type {number | null} */ (0); start !== null;) {
    const { part, next } = await ask('reports.read', { id, start });
    text += part;
    start = next;
  }
  const address = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  make('a', { href: address, download: `form-report-${id}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(address), 10_000);
}

/** Opens GitHub's own form, filled in. Nothing is posted until the Applicant presses its button there. @param {Summary} report */
function send({ id, what, url, version, system, browser }) {
  const chrome = browser.match(/Chrome\/([\d.]+)/)?.[1] ?? 'unknown';
  const query = new URLSearchParams({
    title: `Problem on ${new URL(url).hostname}: ${what.slice(0, 80)}`,
    body: `${what.slice(0, 1000)}\n\n- Page: ${url}\n- Form ${version}, Chrome ${chrome}, ${system}\n\n**Drag \`form-report-${id}.json\` from your Downloads here.** It shows how the page is built.\n`,
  });
  window.open(`${ISSUES}?${query}`, '_blank', 'noopener');
}

async function load() {
  /** @type {Summary[]} */
  const reports = await ask('reports.list');
  section.hidden = !reports.length;
  list.replaceChildren(...reports.map((report) => {
    const button = (/** @type {string} */ label, /** @type {() => Promise<void> | void} */ work) => {
      const element = make('button', { type: 'button' }, label);
      element.addEventListener('click', async () => {
        state.textContent = '';
        try {
          await work();
        } catch (/** @type {any} */ error) {
          state.textContent = error.message;
        }
      });
      return element;
    };
    return make('li', {},
      make('p', {}, make('strong', {}, new URL(report.url).hostname), ` ${new Date(report.createdAt).toLocaleDateString()}`),
      make('p', {}, report.what),
      make('p', { className: 'report-tools' },
        button('Look at the file', () => download(report)),
        button('Send as a bug report', async () => {
          await download(report);
          send(report);
          state.textContent = 'The file is in your Downloads. Drag it into the page that opened, then press the button there to send it.';
        }),
        button('Delete', async () => {
          await ask('reports.remove', { id: report.id });
          await load();
        })));
  }));
}

void load().catch(() => {});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void load().catch(() => {});
});
