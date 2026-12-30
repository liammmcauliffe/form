import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(`<!doctype html><title>Apply</title><form>
    <p><label>First name <input id="name"></label></p><p><label>Zip code <input id="zip"></label></p>
    ${['office', 'team'].map((id) => `<p><span id="${id}-label">Which ${id}?</span><button type="button" id="${id}" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="${id}-label"><span data-placeholder>Select</span></button></p>`).join('')}
    </form><div id="popup"></div><script>
    window.opened = { office: 0, team: 0 };
    const $ = (id) => document.getElementById(id);
    const offered = { office: () => $('zip').value ? ['Gainesville'] : ['Berlin', 'London'], team: () => $('office').textContent === 'London' ? ['Sales'] : ['Design', 'Research'] };
    const close = () => { $('popup').innerHTML = ''; for (const id in opened) $(id).setAttribute('aria-expanded', 'false'); };
    for (const id in opened) $(id).onclick = () => {
      if ($(id).getAttribute('aria-expanded') === 'true') return close();
      close();
      opened[id]++;
      $(id).setAttribute('aria-expanded', 'true');
      $('popup').innerHTML = '<div role="listbox">' + offered[id]().map((text) => '<div role="option">' + text + '</div>').join('') + '</div>';
      for (const option of $('popup').querySelectorAll('[role=option]')) option.onclick = () => { $(id).textContent = option.textContent; close(); };
    };
    addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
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

const opened = () => form.page('/job').evaluate(() => ({ .../** @type {any} */ (window).opened }));

test('dropdowns are only looked in again after an answer that could change them', async () => {
  let page = await form.call('open_application', { url: `${url}/job` });
  const options = (/** @type {string} */ label) => field(page, label).options;
  const fill = async (/** @type {string} */ label, /** @type {string} */ value) => {
    const reply = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, label).id, value }] });
    assert.equal(reply.results[0].status, 'filled');
    page = reply.form;
  };
  assert.deepEqual([options('Which office?'), options('Which team?')], [['Berlin', 'London'], ['Design', 'Research']]);
  const before = await opened();

  await fill('First name', 'Ada');
  assert.deepEqual(await opened(), before, 'a name opens nothing again');
  assert.deepEqual([options('Which office?'), options('Which team?')], [['Berlin', 'London'], ['Design', 'Research']]);

  await fill('Which office?', 'London');
  assert.deepEqual(options('Which team?'), ['Sales'], 'a choice can change another dropdown');
});

test('a zip code can change what a dropdown offers', async () => {
  const page = await form.call('open_application', { url: `${url}/zip` });
  const { form: now } = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'Zip code').id, value: '32605' }] });
  assert.deepEqual(field(now, 'Which office?').options, ['Gainesville']);
});

test('a dropdown answered along with the one it depends on shows what it offers now', async () => {
  let page = await form.call('open_application', { url: `${url}/both` });
  const fill = async (/** @type {Record<string, string>} */ sent) => {
    const answers = Object.entries(sent).map(([label, value]) => ({ field: field(page, label).id, value }));
    const reply = await form.call('fill_form', { tab: page.tab, answers });
    assert.deepEqual(reply.results.map((/** @type {any} */ { status }) => status), answers.map(() => 'filled'));
    page = reply.form;
  };
  await fill({ 'Which office?': 'London', 'Which team?': 'Sales' });
  assert.deepEqual(field(page, 'Which team?').options, ['Sales']);
  const before = await form.page('/both').evaluate(() => ({ .../** @type {any} */ (window).opened }));

  // The page empties the team when the office changes.
  await form.page('/both').evaluate(() => document.querySelector('#office')?.addEventListener('click', () => { /** @type {any} */ (document.querySelector('#team')).innerHTML = '<span data-placeholder>Select</span>'; }));
  await fill({ 'Which office?': 'Berlin' });
  assert.deepEqual(field(page, 'Which team?').options, ['Design', 'Research']);
  assert.ok((await form.page('/both').evaluate(() => /** @type {any} */ (window).opened.team)) > before.team);
});
