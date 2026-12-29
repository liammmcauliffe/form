import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startForm } from './harness.js';

/** A page can have a picture or a tracker whose server never answers. Chrome then says it's loading for as long as it's open. */
const server = createServer((request, response) => {
  if (request.url === '/never.png') return;
  response.setHeader('content-type', 'text/html');
  if (request.url === '/slow.js') return void setTimeout(() => response.end("document.querySelector('#late').innerHTML = '<label>Last name <input></label>'"), 4000);
  response.end(request.url === '/next'
    ? '<!doctype html><title>Next</title><form><label>City <input></label><div id="late"></div></form><script defer src="/slow.js"></script>'
    : '<!doctype html><title>Apply</title><form><label>First name <input></label><button type="button" onclick="location.href=\'/next\'">Next</button></form><img src="/never.png">');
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

test('a page that never finishes loading is only waited out once, and the page after it gets the full wait', async () => {
  const page = await form.call('open_application', { url: `${url}/job` });
  assert.deepEqual(labels(page), ['First name']);
  const started = performance.now();
  assert.deepEqual(labels(await form.call('read_form', { tab: page.tab })), ['First name']);
  const took = performance.now() - started;
  assert.ok(took < 12_000, `reading it again took ${Math.round(took)} ms`);

  const next = await form.call('press_button', { tab: page.tab, button: page.buttons.find((/** @type {any} */ { label }) => label === 'Next').id });
  assert.deepEqual(labels(next.form), ['City', 'Last name']);
});
