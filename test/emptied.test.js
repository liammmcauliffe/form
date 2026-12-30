import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, closeServer, listen, startForm } from './harness.js';

/** How long the page takes to empty the first answer, which is longer than Form waits after filling. */
const LATE_MS = 1500;
/** The applications that were sent, by address. @type {Record<string, string[]>} */
const sent = {};

const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? '', 'http://localhost').pathname;
  let body = '';
  for await (const part of request) body += part;
  response.setHeader('content-type', 'text/html; charset=utf-8');
  if (request.method === 'POST') {
    (sent[path] ??= []).push(body);
    return response.end('<!doctype html><title>Thanks</title><main><h1>Thank you for applying</h1></main>');
  }
  const last = !path.endsWith('next');
  response.end(`<!doctype html><title>Apply</title><main><h1>Engineer</h1><form method="post">
    ${path.startsWith('/saving-') ? '<p role="status">Saving draft…</p><p hidden aria-live="polite">Saving…</p>' : ''}
    <p><label>Name <input name="name"></label></p><p><label>Notes <input name="notes"></label></p>
    <p><label><input type="checkbox" name="remote"> I can work remotely</label></p>
    ${path === '/more' ? '<button type="button" id="more">Add another</button>' : ''}
    <button ${last ? '' : 'type="button" id="next"'}>${last ? 'Submit application' : 'Next'}</button></form></main><script>
    const form = document.querySelector('form');
    const notes = document.querySelector('[name=notes]');
    let isEmptied = false;
    if (['/next', '/submit', '/twice'].includes(location.pathname)) form.addEventListener('change', () => {
      if (!notes.value || isEmptied) return;
      isEmptied = true;
      setTimeout(() => { notes.value = ''; document.title = 'Emptied'; }, ${LATE_MS});
    });
    document.querySelector('#more')?.addEventListener('click', () => { notes.value = ''; form.insertAdjacentHTML('afterbegin', '<p>Saved.</p>'); });
    document.querySelector('#next')?.addEventListener('click', () => {
      if (location.pathname === '/detached-next') {
        const review = document.createElement('form');
        review.method = 'post';
        review.innerHTML = '<h2>Review</h2><button type="button">Back</button><button>Submit application</button>';
        review.querySelector('button').onclick = () => review.replaceWith(form);
        review.onsubmit = () => review.append(...form.querySelectorAll('input'));
        form.replaceWith(review);
        // A delayed draft still updates the first step after the site has taken it off screen.
        window.restoreDraft = () => { notes.value = ''; form.elements.remote.checked = false; };
        return;
      }
      if (location.pathname.startsWith('/review-')) {
        const next = document.querySelector('#next');
        next.outerHTML = '<button>Submit application</button>';
        form.insertAdjacentHTML('afterbegin', '<h2>Review your answers</h2>');
        if (location.pathname === '/review-hidden-next') notes.parentElement.hidden = true;
        setTimeout(() => { notes.value = ''; }, 50);
        return;
      }
      document.querySelector('main').innerHTML = '<h1>More</h1><p><label>City <input></label></p><button>Next</button>';
    });
  </script>`);
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let url = '';
before(async () => {
  url = await listen(server);
  form = await startForm({ autoSubmit: true });
});
after(async () => {
  await form?.close();
  closeServer(server);
});

const ANSWERS = { Name: 'Ada', Notes: 'Six months', 'I can work remotely': true };


/** Opens a page and fills it in, then waits until the page has emptied an answer. @param {string} path */
async function openEmptied(path) {
  const page = await form.call('open_application', { url: url + path });
  const { results } = await form.fill(page, ANSWERS);
  assert.deepEqual(results.map((/** @type {any} */ { status }) => status), ['filled', 'filled', 'filled']);
  await form.page(path).waitForFunction(() => document.title === 'Emptied');
  return page;
}
const submit = (/** @type {any} */ page) => form.call('submit_application', { tab: page.tab });
const press = (/** @type {any} */ page, /** @type {string} */ label) =>
  form.call('press_button', { tab: page.tab, button: page.buttons.find((/** @type {any} */ button) => button.label === label).id });

test('Next waits when the page has emptied an answer since it was filled', async () => {
  const page = await openEmptied('/next');
  const held = await press(page, 'Next');
  assert.equal(held.status, 'rejected');
  assert.match(held.message, /emptied since: "Notes"\./);
  await form.fill(page, { Notes: 'Six months' });
  const moved = await press(page, 'Next');
  assert.equal(moved.status, 'pressed');
  assert.ok(field(moved.form, 'City'));
});

test('an application is not sent without an answer the page emptied, and is sent once that is filled again', async () => {
  const page = await openEmptied('/submit');
  const held = await submit(page);
  assert.equal(held.status, 'rejected');
  assert.match(held.message, /emptied since: "Notes"\./);
  assert.equal(sent['/submit'], undefined);
  await form.fill(page, { Notes: 'Six months' });
  assert.equal((await submit(page)).status, 'submitted');
  assert.deepEqual(sent['/submit'], ['name=Ada&notes=Six+months&remote=on']);
});

test('repeating submit cannot bypass an emptied answer', async () => {
  const page = await openEmptied('/twice');
  assert.equal((await submit(page)).status, 'rejected');
  assert.equal((await submit(page)).status, 'rejected');
  assert.equal(sent['/twice'], undefined);
  await form.fill(page, { Notes: '' });
  assert.equal((await submit(page)).status, 'submitted');
  assert.deepEqual(sent['/twice'], ['name=Ada&notes=&remote=on']);
});

test('answers the Bot empties itself, or that its own press takes away, are left alone', async () => {
  const still = await form.call('open_application', { url: `${url}/still` });
  const stillFilled = await form.fill(still, ANSWERS);
  for (const [label, value] of Object.entries(ANSWERS)) assert.equal(field(stillFilled, label).value, value);
  await form.fill(still, { Notes: '', 'I can work remotely': false });
  assert.equal((await submit(still)).status, 'submitted');
  assert.deepEqual(sent['/still'], ['name=Ada&notes=']);

  const more = await form.call('open_application', { url: `${url}/more` });
  const moreFilled = await form.fill(more, ANSWERS);
  for (const [label, value] of Object.entries(ANSWERS)) assert.equal(field(moreFilled, label).value, value);
  assert.equal((await press(more, 'Add another')).status, 'pressed');
  assert.equal((await submit(more)).status, 'submitted');
  assert.deepEqual(sent['/more'], ['name=Ada&notes=&remote=on']);
});

/** Run a page change exactly when a command reaches its frame. @param {number} tab @param {string} method */
async function emptyBefore(tab, method) {
  await form.browser.serviceWorkers()[0].evaluate(async ({ tabId, method }) => {
    await chrome.scripting.executeScript({
      target: { tabId },
      args: [method],
      func: (name) => {
        const engine = /** @type {any} */ (globalThis).__form;
        const original = engine[name];
        engine[name] = (/** @type {any[]} */ ...args) => {
          engine[name] = original;
          /** @type {HTMLInputElement} */ (document.querySelector('[name=notes]')).value = '';
          return original(...args);
        };
      },
    });
  }, { tabId: tab, method });
}

test('an answer lost between checking and reading the form is reported empty', async () => {
  const page = await form.call('open_application', { url: url + '/snapshot' });
  await emptyBefore(page.tab, 'read');
  const reply = await form.fill(page, { Notes: 'Six months' });
  assert.equal(reply.results[0].status, 'empty');
  assert.equal(field(reply.form, 'Notes').value, '');
});

for (const action of ['next', 'submit']) {
  test(`the page empties an answer after the last read but before ${action}`, async () => {
    const path = '/race-' + action;
    const page = await form.call('open_application', { url: url + path });
    await form.fill(page, ANSWERS);
    await emptyBefore(page.tab, 'press');
    const go = () => action === 'next' ? press(page, 'Next') : submit(page);
    const held = await go();
    assert.equal(held.status, 'rejected');
    assert.match(held.message, /emptied since: "Notes"/);
    assert.equal(sent[path], undefined);
    await form.fill(page, { Notes: 'Six months' });
    assert.equal((await go()).status, action === 'next' ? 'pressed' : 'submitted');
    if (action === 'submit') assert.deepEqual(sent[path], ['name=Ada&notes=Six+months&remote=on']);
  });
}

test('a late draft clears an earlier step after Next removed it, and Back lets the Bot repair it', async () => {
  const path = '/detached-next';
  const page = await form.call('open_application', { url: url + path });
  await form.fill(page, ANSWERS);
  assert.equal((await press(page, 'Next')).status, 'pressed');
  await form.page(path).evaluate(() => /** @type {any} */ (window).restoreDraft());
  const held = await submit(page);
  assert.equal(held.status, 'rejected');
  assert.match(held.message, /earlier fields after Next: "Notes"; "I can work remotely".*Back or Edit/);
  assert.equal((await submit(page)).status, 'rejected');
  assert.equal(sent[path], undefined);

  const back = await press(held.form, 'Back');
  assert.equal(back.status, 'pressed');
  await form.fill(back.form, { Notes: 'Six months', 'I can work remotely': true });
  assert.equal((await press(back.form, 'Next')).status, 'pressed');
  assert.equal((await submit(page)).status, 'submitted');
  assert.deepEqual(sent[path], ['name=Ada&notes=Six+months&remote=on']);
});

for (const review of ['visible', 'hidden']) {
  test(`Next clears an answer that is ${review} when the review step opens`, async () => {
    const path = '/review-' + review + '-next';
    const page = await form.call('open_application', { url: url + path });
    await form.fill(page, ANSWERS);
    const moved = await press(page, 'Next');
    assert.equal(moved.status, 'pressed');
    if (review === 'hidden') {
      assert.ok(!moved.form.fields.some((/** @type {any} */ item) => item.label === 'Notes'));
      await form.page(path).locator('[name=notes]').evaluate((input) => input.parentElement?.removeAttribute('hidden'));
    }
    const held = await submit(page);
    assert.equal(held.status, 'rejected');
    assert.match(held.message, /emptied since: "Notes"/);
    assert.equal(sent[path], undefined);
    await form.fill(page, { Notes: 'Six months' });
    assert.equal((await submit(page)).status, 'submitted');
    assert.deepEqual(sent[path], ['name=Ada&notes=Six+months&remote=on']);
  });
}

for (const action of ['next', 'submit']) {
  test(`${action} leaves the questions in place while the site says it's saving a draft`, async () => {
    const path = '/saving-' + action;
    const page = await form.call('open_application', { url: url + path });
    await form.fill(page, ANSWERS);
    const go = () => action === 'next' ? press(page, 'Next') : submit(page);
    const saving = await go();
    assert.equal(saving.status, 'rejected');
    assert.match(saving.message, /still saving/);
    assert.equal(sent[path], undefined);

    // The old draft arrives without the last edit.
    await form.page(path).locator('[name=notes]').fill('');
    await form.page(path).locator('[role=status]').evaluate((status) => { status.textContent = 'Draft saved'; });
    assert.match((await go()).message, /emptied since: "Notes"/);
    await form.fill(page, { Notes: 'Six months' });
    assert.equal((await go()).status, action === 'next' ? 'pressed' : 'submitted');
    if (action === 'submit') assert.deepEqual(sent[path], ['name=Ada&notes=Six+months&remote=on']);
  });
}
