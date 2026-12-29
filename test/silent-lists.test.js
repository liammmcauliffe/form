/** Dropdowns that load their options when they're opened, from a site that may never send them. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

/** The pages whose site has started to answer. @type {Set<string>} */
const answering = new Set();
/** @param {string} path @param {(string | number)[]} lists how long each list takes to load, or "never" */
const page = (path, lists) => `<!doctype html><title>Apply</title><form><p><label>First name <input id="name"></label></p>
  ${lists.map((_, i) => `<p><span id="l${i}">Question ${i + 1}</span><button type="button" id="b${i}" aria-haspopup="listbox" aria-expanded="false" aria-required="true" aria-labelledby="l${i}"><span data-placeholder>Select</span></button></p>`).join('')}
  </form><div id="popup"></div><script>
  const popup = document.getElementById('popup');
  const buttons = [...document.querySelectorAll('[aria-haspopup]')];
  let request;
  const close = () => { request?.abort(); popup.innerHTML = ''; for (const button of buttons) button.setAttribute('aria-expanded', 'false'); };
  for (const [index, button] of buttons.entries()) button.onclick = async () => {
    if (button.getAttribute('aria-expanded') === 'true') return close();
    close();
    button.setAttribute('aria-expanded', 'true');
    popup.innerHTML = '<div role="listbox" aria-busy="true">Loading…</div>';
    const { signal } = request = new AbortController();
    const names = await fetch('${path}/options?wait=' + ${JSON.stringify(lists)}[index], { signal }).then((reply) => reply.json()).catch(() => undefined);
    if (!names || signal.aborted) return;
    popup.innerHTML = '<div role="listbox">' + names.map((name) => '<div role="option">' + name + '</div>').join('') + '</div>';
    for (const option of popup.querySelectorAll('[role=option]')) option.onclick = () => { button.textContent = option.textContent; close(); };
  };
  addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
</script>`;

const pages = { '/some': ['never', 50, 'never'], '/slow': ['never', 3000], '/late': ['never'], '/ten': Array(10).fill('never') };
const server = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url ?? '', 'http://localhost');
  const path = pathname.replace(/\/options$/, '');
  if (path === pathname) {
    response.setHeader('content-type', 'text/html');
    return void response.end(page(path, pages[/** @type {keyof typeof pages} */ (path)] ?? []));
  }
  const wait = searchParams.get('wait');
  if (wait === 'never' && !answering.has(path)) return;
  setTimeout(() => response.end('["Red","Blue"]'), path === '/late' ? 1500 : Number(wait) || 0);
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

// Each has a host of its own, because Chrome only makes six connections to one.
const open = (/** @type {string} */ name) => form.call('open_application', { url: `http://${name}.localhost:${port}/${name}` });
const fill = (/** @type {any} */ page, /** @type {string} */ label, /** @type {string} */ value) =>
  form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, label).id, value }] });
const seen = (/** @type {any} */ page) => (page.form ?? page).fields.slice(1).map((/** @type {any} */ item) => item.options?.join() ?? (item.optionsUnread ? 'unread' : 'none'));

// They mostly wait, so they run at the same time.
void describe('dropdowns that load when opened', { concurrency: true }, () => {
  test('one that never loads is waited for once, and looked in again when the site is back', async () => {
    const page = await open('some');
    assert.deepEqual(seen(page), ['unread', 'Red,Blue', 'unread']);

    const start = Date.now();
    const named = await fill(page, 'First name', 'Ada');
    assert.ok(Date.now() - start < 4000, `typing a name took ${Date.now() - start} ms`);
    assert.deepEqual(seen(named), ['unread', 'Red,Blue', 'unread']);

    const search = () => form.call('search_options', { tab: page.tab, field: field(page, 'Question 1').id, query: '' });
    assert.match((await search()).message, /still loading/);
    answering.add('/some');
    assert.deepEqual(seen(await fill(page, 'First name', 'Bea')), ['Red,Blue', 'Red,Blue', 'Red,Blue'], 'one that answers gives the others another chance');
  });

  test('a slow one is still learned, and a choice looks in a silent one again', async () => {
    const page = await open('slow');
    assert.deepEqual(seen(page), ['unread', 'Red,Blue']);
    answering.add('/slow');
    const reply = await fill(page, 'Question 2', 'Blue');
    assert.equal(reply.results[0].status, 'filled');
    assert.deepEqual(seen(reply)[0], 'Red,Blue');
  });

  test("only the read after the Bot's own answers is quick", async () => {
    const page = await open('late');
    const filled = await form.call('autofill', { tab: page.tab });
    assert.match(filled.results.find((/** @type {any} */ { question }) => question === 'Question 1').message, /search_options/);
    answering.add('/late');
    assert.deepEqual(seen(await fill(page, 'First name', 'Ada')), ['unread'], 'it answers too late for a quick read');
    assert.deepEqual(seen(await form.call('read_form', { tab: page.tab })), ['Red,Blue']);
  });

  test('a page full of them can still be read', async () => {
    const page = await open('ten');
    assert.deepEqual(seen(page), Array(10).fill('unread'));
  });
});
