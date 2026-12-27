import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { shorten } from '../src/mcp/replies.js';
import { field, startForm } from './harness.js';

const COUNTRIES = Array.from({ length: 180 }, (_, index) => `Country number ${index + 1}`);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const HELP = 'We ask everyone this question so we can report on it, and your answer is never shown to the people who decide.';

const text = (/** @type {string} */ id, /** @type {string} */ label) => `<p><label for="${id}">${label} *</label><input id="${id}" required></p>`;
const select = (/** @type {string} */ id, /** @type {string} */ label, /** @type {string[]} */ options, help = '') => `<p><label for="${id}">${label}</label>
  ${help && `<span id="${id}-help">${help}</span>`}<select id="${id}" aria-describedby="${id}-help"><option value="">Select…</option>${options.map((option) => `<option>${option}</option>`).join('')}</select></p>`;

/** The kind of page that makes replies long: the same long lists and the same help, again and again. */
const page = `<!doctype html><meta charset="utf-8"><title>Long at Practice Co</title><main><form>
${text('name', 'Name')}${select('country', 'Country', COUNTRIES)}${select('citizen', 'Country of birth', COUNTRIES)}
${select('from', 'Start month', MONTHS)}${select('to', 'End month', MONTHS)}
${select('office', 'Near an office?', ['Yes', 'No'], HELP)}${select('team', 'Team', ['Bread', 'Cake'], HELP)}
<div id="more"></div><button>Submit application</button></form></main>
<script>
  document.querySelector('#office').onchange = () => { document.querySelector('#more').innerHTML = ${JSON.stringify(select('left', 'Month you left', MONTHS))}; };
  document.querySelector('#team').onchange = () => { document.querySelector('#to').innerHTML = '<option value="">Select…</option>' + ${JSON.stringify(MONTHS.slice(3))}.map((month) => '<option>' + month + '</option>').join(''); };
</script>`;

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
const server = createServer((_request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(page);
});
let url = '';
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {any} */ (server.address()).port}/`;
  form = await startForm();
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

const fill = (/** @type {any} */ opened, /** @type {Record<string, string>} */ answers) =>
  form.call('fill_form', { tab: opened.tab, answers: Object.entries(answers).map(([label, value]) => ({ field: field(opened, label).id, value })) });
const size = (/** @type {any} */ reply) => JSON.stringify(reply).length;

test('a list or help text that a form repeats is given once', async () => {
  const opened = await form.call('open_application', { url });
  const country = field(opened, 'Country');
  assert.deepEqual([country.options.length, country.optionsTotal], [100, 180]);
  const birth = field(opened, 'Country of birth');
  assert.deepEqual([birth.options, birth.optionsTotal, birth.optionsSameAs], [undefined, 180, country.id]);
  assert.deepEqual(field(opened, 'Start month').options, MONTHS);
  assert.equal(field(opened, 'End month').optionsSameAs, field(opened, 'Start month').id);
  assert.deepEqual(field(opened, 'Near an office?').options, ['Yes', 'No']);
  assert.equal(field(opened, 'Near an office?').description, HELP);
  assert.match(field(opened, 'Team').description, /^We ask everyone this question.*…$/);
  assert.deepEqual([opened.checks, opened.login, opened.uploads], [[], undefined, undefined]);
});

test('filling returns every field, without the long lists the Bot already has', async () => {
  const opened = await form.call('open_application', { url });
  const filled = await fill(opened, { Name: 'Ada', Country: 'Country number 7' });
  assert.ok(size(filled) < size(opened) / 2, `${size(filled)} is not much shorter than ${size(opened)}`);
  const full = await form.call('read_form', { tab: opened.tab });
  const facts = (/** @type {any} */ page) => page.fields.map((/** @type {any} */ { options, optionsTotal, optionsSameAs, description, ...rest }) => rest);
  assert.deepEqual(facts(filled.form), facts(full));
  assert.deepEqual(filled.form.buttons, full.buttons);
  assert.equal(field(filled, 'Country').value, 'Country number 7');
  assert.deepEqual([field(filled, 'Country').options, field(filled, 'Country').optionsTotal], [undefined, 180]);
  assert.deepEqual([field(filled, 'Start month').options, field(filled, 'Start month').optionsTotal], [undefined, 12]);
  assert.deepEqual(field(filled, 'Near an office?').options, ['Yes', 'No']);
  // Asking for the form gives the lists again.
  assert.equal(field(full, 'Country').options.length, 100);
  assert.deepEqual(field(full, 'Start month').options, MONTHS);
  const { options } = await form.call('search_options', { tab: opened.tab, field: field(filled, 'Country').id, query: 'number 150' });
  assert.deepEqual(options, ['Country number 150']);
});

test('options that change, and questions that appear, are still given', async () => {
  const opened = await form.call('open_application', { url });
  const filled = await fill(opened, { 'Near an office?': 'No', Team: 'Cake' });
  assert.deepEqual(field(filled, 'End month').options, MONTHS.slice(3));
  const left = field(filled, 'Month you left');
  assert.deepEqual(filled.appeared, [left.id]);
  assert.deepEqual([left.optionsTotal, left.optionsSameAs], [12, field(opened, 'Start month').id]);
});

test('an answer that matches nothing gets its options once', async () => {
  const opened = await form.call('open_application', { url });
  const { results, form: now } = await fill(opened, { 'Start month': 'Smarch' });
  assert.deepEqual([results[0].status, results[0].options, results[0].before], ['no_match', MONTHS, undefined]);
  assert.equal(field(now, 'Start month').options, undefined);
});

/** A reply as the Bot gets it. @param {any} result */
const sent = (result) => JSON.parse(JSON.stringify(shorten(result)));

test('a field with an error comes back in full, and other results are left alone', () => {
  const month = { id: '0-a1', label: 'Month', type: 'choice', required: true, value: '', options: MONTHS, description: HELP };
  const reply = (/** @type {any} */ more) => ({ status: 'rejected', form: { tab: 1, fields: [{ ...month, ...more }] } });
  assert.deepEqual(sent(reply({})), reply({}));
  assert.equal(sent(reply({})).form.fields[0].options, undefined);
  assert.deepEqual(sent(reply({ error: 'This is required.' })), reply({ error: 'This is required.' }));
  // Another tab hasn't been listed yet.
  const other = { status: 'pressed', form: { tab: 2, fields: [month] } };
  assert.deepEqual(sent(other), other);
  for (const result of [{ connected: true }, { tabs: [] }, { status: 'refused', message: 'No' }]) assert.deepEqual(sent(result), result);
});

test('an unmatched answer retains the field options when the result has none', () => {
  const form = { tab: 777, fields: [{ id: 'source', options: MONTHS }] };
  sent(form);
  const result = sent({ form, results: [{ field: 'source', status: 'no_match' }] });
  assert.deepEqual(result.form.fields[0].options, MONTHS);
});
