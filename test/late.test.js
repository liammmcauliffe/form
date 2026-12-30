import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { closeServer, listen, startForm } from './harness.js';

/** Acts on an answer only after a while, as a page does that asks its server first. */
const server = createServer((_request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(`<!doctype html><title>Apply</title><form>${Array.from({ length: 30 }, (_, index) => `<p><label>Project detail ${index + 1} <input></label></p>`).join('')}</form><script>
    const boxes = [...document.querySelectorAll('input')];
    let answers = 0;
    addEventListener('change', () => {
      answers++;
      const seen = boxes.map((box) => box.value);
      // Draws what it knew when the second answer came in, once.
      if (location.pathname === '/forgets' && answers === 2) setTimeout(() => boxes.forEach((box, index) => { box.value = seen[index]; }), 200);
      if (location.pathname === '/refuses') setTimeout(() => { boxes[0].value = ''; }, 600);
    });
  </script>`);
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let url = '';
before(async () => {
  url = await listen(server);
  form = await startForm();
});
after(async () => {
  await form?.close();
  closeServer(server);
});

/** @param {string} path */
async function fillAll(path) {
  const { tab, fields } = await form.call('open_application', { url: url + path });
  const { results } = await form.call('fill_form', { tab, answers: fields.map((/** @type {any} */ { id }) => ({ field: id, value: 'Six months' })) });
  await new Promise((resolve) => setTimeout(resolve, 700));
  const held = await form.page(path).evaluate(() => [...document.querySelectorAll('input')].map(({ value }) => value));
  return { said: results.map((/** @type {any} */ { status }) => status), held };
}

test('answers lost when the page draws itself again are filled once more', async () => {
  const { said, held } = await fillAll('/forgets');
  assert.deepEqual([said, held], [Array(30).fill('filled'), Array(30).fill('Six months')]);
});

test('an answer that the page undoes a moment later is not reported as filled', async () => {
  const { said, held } = await fillAll('/refuses');
  assert.deepEqual([said[0], held[0]], ['empty', '']);
  assert.deepEqual(said.slice(1), Array(29).fill('filled'));
  assert.deepEqual(held.slice(1), Array(29).fill('Six months'));
});
