import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { field, startForm } from './harness.js';

let sent = 0;
const server = createServer((request, response) => {
  request.resume();
  response.setHeader('content-type', 'text/html');
  if (request.method === 'POST') {
    sent++;
    return void setTimeout(() => response.end('<!doctype html><h1>Thank you for applying</h1><p>Your application was submitted.</p>'), 1000);
  }
  response.end('<!doctype html><title>Job</title><h1>Apply</h1><form method="post"><label>First name * <input name="first" required></label><button>Submit application</button></form>');
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let url = '';
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {any} */ (server.address()).port}`;
  form = await startForm({ autoSubmit: true });
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

/** Stops the Extension's service worker as a crash does: nothing in Chrome starts it again by itself. Its host goes with it. */
async function stopWorker() {
  const host = connect(join(form.formHome, 'form.sock'));
  const isGone = once(host, 'close');
  const chrome = await form.browser.newCDPSession(form.browser.pages()[0]);
  await chrome.send('ServiceWorker.enable');
  await chrome.send('ServiceWorker.stopAllWorkers');
  await isGone;
}

test("Form's tabs start its worker again when it stops, so the next command only waits a moment", async () => {
  const page = await form.call('open_application', { url: `${url}/job` });
  await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'First name').id, value: 'Ada' }] });
  // More than once, because the tab has to notice every time.
  for (let times = 0; times < 2; times++) {
    await stopWorker();
    // The Bot's side can take a few milliseconds longer to notice, and a call in between is told so.
    const read = () => form.call('read_form', { tab: page.tab });
    const now = await read().catch((error) => (error.code === 'disconnected' ? read() : Promise.reject(error)));
    assert.equal(field(now, 'First name').value, 'Ada');
  }
});

test('an application is sent once, though the worker stops just after submit is pressed', async () => {
  const page = await form.call('open_application', { url: `${url}/send` });
  await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'First name').id, value: 'Ada' }] });
  const first = form.call('submit_application', { tab: page.tab }).catch((error) => error);
  while (!sent) await new Promise((resolve) => setTimeout(resolve, 10));
  await stopWorker();
  assert.equal((await first).code, 'disconnected');
  assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'submitted');
  assert.equal(sent, 1);
});

test('each tab holds one connection, whatever pages it goes through', async () => {
  const page = await form.call('open_application', { url: `${url}/one` });
  const worker = form.browser.serviceWorkers()[0] ?? (await form.browser.waitForEvent('serviceworker'));
  await worker.evaluate(() => {
    const open = /** @type {any} */ (globalThis).open = new Set();
    chrome.runtime.onConnect.addListener((port) => {
      if (port.sender?.url?.includes('/one')) open.add(port);
      port.onDisconnect.addListener(() => open.delete(port));
    });
  });
  for (let times = 0; times < 3; times++) {
    await form.page('/one').goto(`${url}/one?${times}`);
    await form.call('read_form', { tab: page.tab });
  }
  assert.equal(await worker.evaluate(() => /** @type {any} */ (globalThis).open.size), 1);
});
