import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startForm } from './harness.js';

const OPTIONS = ['None', 'One year', 'Two years', 'Three years', 'Four or more'];
const question = (/** @type {string} */ kind, /** @type {number} */ index) => {
  const label = `Project detail ${index + 1}`;
  if (kind === 'text') return `<p><label>${label} <input></label></p>`;
  if (kind === 'select') return `<p><label>${label} <select><option value="">Select…</option>${OPTIONS.map((text) => `<option>${text}</option>`).join('')}</select></label></p>`;
  return `<fieldset><legend>${label}</legend>${OPTIONS.map((text) => `<label><input type="${kind}" name="q${index}"> ${text}</label>`).join('')}</fieldset>`;
};

/** Two questions whose choices the page draws again after each press, always using the same elements. */
const REUSED = `<form><fieldset><legend></legend></fieldset><fieldset><legend></legend></fieldset></form><script>
  const asked = [{ name: 'Tools you have used', kind: 'checkbox', options: ['Drill', 'Hammer', 'Plane', 'Saw'] }, { name: 'How you travel', kind: 'radio', options: ['Car', 'Train', 'Bus'] }];
  window.chosen = asked.map(() => []);
  const draw = () => asked.forEach(({ name, kind, options }, at) => {
    const box = document.querySelectorAll('fieldset')[at];
    box.firstChild.textContent = name;
    options.forEach((option, index) => {
      if (!box.children[index + 1]) box.insertAdjacentHTML('beforeend', '<label><input type="' + kind + '" name="q' + at + '"><span></span></label>');
      const [input, text] = box.children[index + 1].children;
      text.textContent = option;
      input.checked = chosen[at].includes(option);
      input.onchange = () => {
        chosen[at] = kind === 'radio' ? [option] : input.checked ? [...chosen[at], option] : chosen[at].filter((other) => other !== option);
        options.reverse();
        draw();
      };
    });
  });
  draw();
</script>`;

const server = createServer((request, response) => {
  const [, kind] = (request.url ?? '').split('/');
  response.setHeader('content-type', 'text/html');
  response.end(`<!doctype html><title>Apply</title>${kind === 'reused' ? REUSED : `<form>${Array.from({ length: 12 }, (_, index) => question(kind, index)).join('')}</form>`}`);
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let url = '';
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {any} */ (server.address()).port}`;
  form = await startForm();
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

/** Counts how often Form goes over everything on a page. @param {string} path */
async function counter(path) {
  const page = form.page(path);
  const session = await form.browser.newCDPSession(page);
  /** @type {number[]} */
  const worlds = [];
  session.on('Runtime.executionContextCreated', ({ context }) => void worlds.push(context.id));
  await session.send('Runtime.enable');
  const run = async (/** @type {number} */ contextId, /** @type {string} */ expression) => (await session.send('Runtime.evaluate', { contextId, expression })).result.value;
  for (const world of worlds) {
    if (!(await run(world, 'Boolean(globalThis.__form)'))) continue;
    await run(world, `globalThis.looks = 0; { const all = Document.prototype.querySelectorAll; Document.prototype.querySelectorAll = function (what) { if (what === '*') looks++; return all.call(this, what); }; }`);
    return () => run(world, 'looks');
  }
  throw new Error('Form is not on this page');
}

/** How often each answer makes Form go over the page, without what it does once for all of them. @param {string} kind @param {any} value */
async function looksPerAnswer(kind, value) {
  const { tab, fields } = await form.call('open_application', { url: `${url}/${kind}` });
  const looks = await counter(`/${kind}`);
  const fill = async (/** @type {number} */ from, /** @type {number} */ to) => {
    const before = await looks();
    const answers = fields.slice(from, to).map((/** @type {any} */ { id }) => ({ field: id, value }));
    const { results } = await form.call('fill_form', { tab, answers });
    assert.deepEqual(new Set(results.map((/** @type {any} */ { status }) => status)), new Set(['filled']));
    return (await looks()) - before;
  };
  await fill(0, 1);
  const few = await fill(1, 3);
  return ((await fill(3, 12)) - few) / 7;
}

test('an answer makes Form go over the page once, however many choices the question has', async () => {
  assert.deepEqual(
    [await looksPerAnswer('text', 'Six months'), await looksPerAnswer('select', 'Two years'), await looksPerAnswer('radio', 'Three years')],
    [1, 1, 1],
  );
});

test('a question that takes several answers is looked at again only after a press', async () => {
  assert.equal(await looksPerAnswer('checkbox', ['One year', 'Three years']), 3);
});

test('an element that the page has used for another choice is not pressed again', async () => {
  const { tab, fields } = await form.call('open_application', { url: `${url}/reused` });
  const answers = [['Drill', 'Plane'], 'Car'].map((value, index) => ({ field: fields[index].id, value }));
  const { results } = await form.call('fill_form', { tab, answers });
  const chosen = await form.page('/reused').evaluate(() => /** @type {any} */ (window).chosen);
  assert.deepEqual(chosen.map((/** @type {string[]} */ texts) => [...texts].sort()), [['Drill', 'Plane'], ['Car']]);
  assert.deepEqual(results.map((/** @type {any} */ { status }) => status), ['filled', 'filled']);
});
