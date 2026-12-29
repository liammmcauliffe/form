import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startForm } from './harness.js';

/** The first step of an application that offers nothing to answer or press yet. */
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  if (request.url === '/job/1/sign-in') return void response.end('<!doctype html><title>Baker</title><h1>Baker</h1><button>Sign in</button>');
  response.end('<!doctype html><title>Apply</title><h1>One moment</h1><div id="more"></div><iframe srcdoc="<p>Help</p>"></iframe>');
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

/** Opens a page and reads it once, which waits for more to appear. @param {string} name */
async function openWaitedOut(name) {
  const { tab } = await form.call('open_application', { url: `${url}/${name}/apply` });
  const read = async () => {
    const started = performance.now();
    const { loading, unchanged, fields } = await form.call('read_form', { tab });
    return { loading, unchanged, labels: fields.map((/** @type {any} */ { label }) => label), took: performance.now() - started };
  };
  const first = await read();
  assert.deepEqual([first.loading, first.unchanged], [true, undefined], 'opening it does not count as having waited for the Bot');
  return { read, first, page: form.page(`/${name}/apply`) };
}

test('a page with nothing to answer is waited out by one read, and the next says nothing has changed', async () => {
  const { read, first, page } = await openWaitedOut('empty');
  const again = await read();
  assert.deepEqual([again.loading, again.unchanged], [undefined, true]);
  assert.ok(again.took < first.took / 2, `the first took ${Math.round(first.took)} ms and the second ${Math.round(again.took)} ms`);

  await page.evaluate(() => { /** @type {HTMLElement} */ (document.querySelector('#more')).innerHTML = '<label>First name <input></label>'; });
  const drawn = await read();
  assert.deepEqual([drawn.labels, drawn.unchanged], [['First name'], undefined]);
});

test('anything that happens on a page brings the full wait back', async () => {
  /** @type {Record<string, (page: import('playwright').Page) => Promise<unknown>>} */
  const events = {
    reload: (page) => page.reload(),
    address: (page) => page.evaluate(() => history.pushState({}, '', '/address/apply?step=2')),
    drawing: (page) => page.evaluate(() => { /** @type {HTMLElement} */ (document.querySelector('#more')).innerHTML = '<p>Nearly there</p>'; }),
    frame: (page) => page.evaluate(() => { /** @type {any} */ (document.querySelector('iframe')).contentWindow.location.href = '/part'; }),
  };
  await Promise.all(Object.entries(events).map(async ([name, happen]) => {
    const { read, page } = await openWaitedOut(name);
    await happen(page);
    // Questions that come while it waits are in the answer.
    setTimeout(() => void page.evaluate(() => { /** @type {HTMLElement} */ (document.querySelector('#more')).innerHTML = '<label>First name <input></label>'; }), 2500);
    assert.deepEqual((await read()).labels, ['First name'], name);
  }));
});

test('a job page that only offers a way to sign in is ready, however often it is read', async () => {
  const page = await form.call('open_application', { url: `${url}/job/1/sign-in` });
  for (let tries = 0; tries < 3; tries++) {
    const { buttons, unchanged } = await form.call('read_form', { tab: page.tab });
    assert.deepEqual([buttons[0].kind, unchanged], ['sign_in', undefined]);
  }
});
