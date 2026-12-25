/** Dropdowns from real applications that Form once got wrong. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

const HEAD = '<!doctype html><meta charset="utf-8"><title>Apply</title><h1>Apply</h1><label for="n">First Name</label><input id="n">';

/** Lenovo's currencies: a button opens a list that gets 100 rows at a time as it's scrolled. `searchable` has a search box in the popup. */
const currencies = (/** @type {boolean} */ searchable) => `${HEAD}
<p id="q">Salary Expectation - Currency *</p><span id="open" role="combobox" tabindex="0" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="q" style="display:block">Select an option</span>
<script>
const all = [...Array.from({ length: 250 }, (_, index) => 'Coin ' + String(index + 1).padStart(3, '0')), 'US Dollar', 'US Dollar (Next day)', 'Yen'];
const open = document.querySelector('#open');
let popup;
const close = () => { popup?.remove(); popup = undefined; open.setAttribute('aria-expanded', 'false'); };
open.onclick = () => {
  if (popup) return close();
  popup = document.createElement('div');
  popup.innerHTML = '${searchable ? '<input type="search">' : ''}<ul role="listbox" id="list" style="height:120px;overflow-y:auto"></ul>';
  document.body.append(popup);
  open.setAttribute('aria-expanded', 'true');
  const list = popup.querySelector('ul');
  let found = all;
  let busy = false;
  const more = () => {
    const from = list.children.length;
    if (busy || from >= found.length) return;
    busy = true;
    setTimeout(() => {
      busy = false;
      for (const name of found.slice(from, from + 100)) {
        const row = document.createElement('li');
        row.setAttribute('role', 'option'); row.textContent = name;
        row.onclick = () => { open.textContent = name; close(); };
        list.append(row);
      }
    }, 60);
  };
  more();
  list.onscroll = () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 50) more(); };
  const box = popup.querySelector('input');
  if (box) box.oninput = () => { found = all.filter((name) => name.toLowerCase().includes(box.value.toLowerCase())); list.innerHTML = ''; busy = false; more(); };
};
</script>`;

/** Camping World's Workday page: the question itself says "confirm". */
const veteran = `${HEAD}<div><label for="v">Please confirm your veteran status:<abbr>*</abbr></label>
<button type="button" id="v" aria-haspopup="listbox" aria-label="Please confirm your veteran status: Select One Required">Select One</button></div><div id="popup"></div>
<button type="button">Save and Continue</button><script>
const button = document.querySelector('#v');
button.onclick = () => {
  const popup = document.querySelector('#popup');
  if (popup.innerHTML) { popup.innerHTML = ''; return; }
  popup.innerHTML = '<ul role="listbox"><li role="option">I am a Veteran.</li><li role="option">I am not a Veteran.</li></ul>';
  for (const row of popup.querySelectorAll('li')) row.onclick = () => { button.textContent = row.textContent; button.setAttribute('aria-label', 'Please confirm your veteran status: ' + row.textContent + ' Required'); popup.innerHTML = ''; };
};
button.onblur = () => setTimeout(() => { document.querySelector('#popup').innerHTML = ''; }, 20);</script>`;

/** ADP's questionnaire: Yes and No are kept inside each radio button. */
const questionnaire = `${HEAD}<ol>${['Have you ever been employed by Practice Co?', 'Are you 18 years of age or older?'].map((question) => `<li><div>${question} *</div><div><sdf-radio-button></sdf-radio-button><sdf-radio-button></sdf-radio-button></div></li>`).join('')}</ol>
<label for="s">State / Territory *</label><input id="s"><button type="button" id="next">Next</button><script>
customElements.define('sdf-radio-button', class extends HTMLElement {
  connectedCallback() {
    const isYes = !this.previousElementSibling;
    this.setAttribute('role', 'radio'); this.setAttribute('aria-checked', 'false');
    this.attachShadow({ mode: 'open' }).innerHTML = '<div style="width:20px;height:20px"></div><label>' + (isYes ? 'Yes' : 'No') + '</label>';
    this.onclick = () => { for (const other of this.parentElement.children) other.setAttribute('aria-checked', String(other === this)); };
  }
});
document.querySelector('#next').onclick = () => { document.querySelector('[for=s]').textContent = 'State / Territory is required *'; };
</script>`;

/** @type {Record<string, string>} */
const pages = { '/searchable': currencies(true), '/scrolling': currencies(false), '/veteran': veteran, '/questionnaire': questionnaire };

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(pages[request.url ?? ''] ?? '');
});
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

const open = (/** @type {string} */ path) => form.call('open_application', { url: url + path });
const answer = (/** @type {any} */ page, /** @type {string} */ label, /** @type {any} */ value) =>
  form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, label).id, value }] });

for (const path of ['/searchable', '/scrolling']) {
  test(`an option past the first hundred is found and chosen: ${path}`, async () => {
    const label = 'Salary Expectation - Currency';
    const page = await open(path);
    assert.equal(field(page, label).type, path === '/searchable' ? 'search' : 'choice');
    const { options } = await form.call('search_options', { tab: page.tab, field: field(page, label).id, query: 'US Dollar' });
    assert.deepEqual(options, ['US Dollar', 'US Dollar (Next day)']);
    const filled = await answer(page, label, 'US Dollar');
    assert.equal(filled.results[0].status, 'filled', JSON.stringify(filled.results[0]));
    assert.equal(field(filled, label).value, 'US Dollar');
    assert.equal((await answer(page, label, 'Doubloon')).results[0].status, 'no_match');
  });
}

test('a dropdown is not a submit button because its question says "confirm"', async () => {
  const page = await open('/veteran');
  assert.ok(page.buttons.every((/** @type {any} */ { kind }) => kind !== 'submit'), JSON.stringify(page.buttons));
  const filled = await answer(page, 'Please confirm your veteran status:', 'I am not a Veteran.');
  assert.equal(filled.results[0].status, 'filled', JSON.stringify(filled.results[0]));
  assert.equal(field(filled, 'Please confirm your veteran status:').value, 'I am not a Veteran.');
});

test('Yes and No kept inside each button are read, and a question keeps its id once it has been missed', async () => {
  const page = await open('/questionnaire');
  const label = 'Have you ever been employed by Practice Co?';
  assert.deepEqual([field(page, label).type, field(page, label).options, field(page, label).required], ['yes_no', ['Yes', 'No'], true]);
  assert.equal(field(await answer(page, label, 'No'), label).value, 'No');
  const next = page.buttons.find((/** @type {any} */ button) => button.label === 'Next');
  const missed = await form.call('press_button', { tab: page.tab, button: next.id });
  assert.equal(field(missed, 'State / Territory').id, field(page, 'State / Territory').id);
  assert.equal(field(missed, 'State / Territory').required, true);
});
