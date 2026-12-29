import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(`<!doctype html><title>Apply</title><form><label>First name <input id="name"></label><div id="more"></div><button type="button" id="add">Add another</button></form><script>
    window.change = () => {
      let count = 0;
      const timer = setInterval(() => {
        document.querySelector('#more').textContent = 'Change ' + ++count;
        if (count < 10) return;
        clearInterval(timer);
        document.querySelector('#more').innerHTML = '<label>Last name <input></label>';
      }, 100);
    };
    document.querySelector('#add').onclick = () => setTimeout(() => { document.querySelector('#more').innerHTML = '<label>Middle name <input></label>'; }, 200);
  </script>`);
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

const labels = (/** @type {any} */ page) => page.fields.map((/** @type {any} */ { label }) => label);

test('a page that stopped changing a while ago is read straight away', async () => {
  const { tab } = await form.call('open_application', { url: `${url}/quiet` });
  let fastest = Infinity;
  for (let tries = 0; tries < 8; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const started = performance.now();
    assert.deepEqual(labels(await form.call('read_form', { tab })), ['First name']);
    fastest = Math.min(fastest, performance.now() - started);
  }
  // Watching it for 300 ms first, as Form does after changing something, can't take less than that.
  assert.ok(fastest < 250, `the fastest of 8 took ${Math.round(fastest)} ms`);
});

test('a page that is still changing is read once it stops', async () => {
  const { tab } = await form.call('open_application', { url: `${url}/changing` });
  await form.page('/changing').evaluate(() => /** @type {any} */ (window).change());
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.deepEqual(labels(await form.call('read_form', { tab })), ['First name', 'Last name']);
});

test('what a press or an answer sets off is still waited for', async () => {
  const page = await form.call('open_application', { url: `${url}/press` });
  await new Promise((resolve) => setTimeout(resolve, 500));
  await form.page('/press').evaluate(() => {
    const input = /** @type {HTMLInputElement} */ (document.querySelector('#name'));
    input.onchange = () => setTimeout(() => /** @type {HTMLElement} */ (document.querySelector('#add')).click(), 0);
  });
  const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'First name').id, value: 'Ada' }] });
  assert.deepEqual(labels(filled.form), ['First name', 'Middle name']);
  const again = await form.call('open_application', { url: `${url}/press-again` });
  const pressed = await form.call('press_button', { tab: again.tab, button: again.buttons.find((/** @type {any} */ { label }) => label === 'Add another').id });
  assert.ok(labels(pressed.form).includes('Middle name'));
});
