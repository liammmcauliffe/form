import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

/** A page that shows alert() runs nothing until someone closes it. One that works without a pause looks the same, but only for a while. */
const server = createServer((_request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(`<!doctype html><title>Apply</title><form><label>First name <input></label><button type="button">Next</button></form><script>
    presses = 0;
    work = (ms) => { const end = performance.now() + ms; while (performance.now() < end); };
    ask = () => { alert('Please check your answers'); setTimeout(work, 300, 5000); };
    document.querySelector('button').onclick = () => { presses++; ask(); };
  </script>`);
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let port = 0;
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  port = /** @type {any} */ (server.address()).port;
  form = await startForm();
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

/** Opens the page on a host of its own, so the other test's pop-up can't hold it up. @param {string} name */
async function open(name) {
  const page = await form.call('open_application', { url: `http://${name}.localhost:${port}/` });
  const site = form.page(`${name}.localhost`);
  return { page, site, dialog: site.waitForEvent('dialog') };
}
const read = (/** @type {any} */ page) => form.call('read_form', { tab: page.tab });
const isBusy = (/** @type {any} */ error) => error.code === 'page_busy';

/** Every wait for a page that doesn't answer was 45 s. @param {any} page */
async function isToldSoon(page) {
  const started = performance.now();
  await assert.rejects(read(page), isBusy);
  const took = performance.now() - started;
  assert.ok(took < 20_000, `the next command took ${Math.round(took)} ms`);
}

/** Closing the message starts 5 s of solid work, which is longer than a blocked page gets. @param {any} page @param {any} site @param {any} dialog */
async function worksOnceClosed(page, site, dialog) {
  await dialog.accept();
  await site.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 290); }));
  assert.equal(field(await read(page), 'First name').value, '');
  const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'First name').id, value: 'Ada' }] });
  assert.equal(filled.results[0].status, 'filled');
}

describe('a page that shows a pop-up message', { concurrency: true, timeout: 180_000 }, () => {
  test('is waited out once, not for every command, and gets the full wait again once it answers', async () => {
    const { page, site, dialog } = await open('shown');
    await site.evaluate('void setTimeout(ask)');
    const shown = await dialog;
    await assert.rejects(read(page), isBusy);
    await isToldSoon(page);
    await worksOnceClosed(page, site, shown);
  });

  test('after a press is reported before the Bot’s app gives up at 60 s, and isn’t pressed again', async () => {
    const { page, site, dialog } = await open('pressed');
    const pressed = form.call('press_button', { tab: page.tab, button: page.buttons[0].id });
    const shown = await dialog;
    await assert.rejects(pressed, isBusy);
    await isToldSoon(page);
    await worksOnceClosed(page, site, shown);
    assert.equal(await site.evaluate('presses'), 1);
  });
});
