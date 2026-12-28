/** Problem reports: they hold how a page is built, nothing about the Applicant, and can be opened again. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { field, startForm } from './harness.js';
import { serveReport } from './replay.js';

const page = `<!doctype html><meta charset="utf-8"><title>Designer</title><h1>Designer</h1><p>Welcome back, Zelda! Signed in as zelda@quill.test, +1 (415) 555-0199.</p>
<form><label>First name <input name="first" id="question_12345678"></label><label>City <input name="city" value="Rotterdam"></label>
<label>Notes <textarea>my private note</textarea></label>
<label>Country <select name="country"><option>Netherlands</option><option selected>Belgium</option></select></label>
<fieldset><legend>Do you need a visa?</legend><label class="option is-checked"><input type="radio" name="visa" value="Yes" checked> Yes</label><label class="option"><input type="radio" name="visa" value="No"> No</label></fieldset>
<div id="gender">Gender</div><button type="button" aria-haspopup="listbox" aria-labelledby="gender">Female</button>
<input type="hidden" name="token" value="secret-session"><a href="/jobs/42?candidate=zelda-77">Job</a>
<div id="shadow"></div><button>Submit application</button></form>
<script>window.secretInScript = 1; document.querySelector('#shadow').attachShadow({ mode: 'open' }).innerHTML = '<label>Pronouns <input name="pronouns"></label>';</script>`;

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {import('node:http').Server} */
let server;
let url = '';
/** The page as Form first read it. @type {any} */
let original;
before(async () => {
  server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(page);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  form = await startForm();
});
after(async () => {
  await form?.close();
  server?.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const saved = () => readdirSync(join(form.formHome, 'reports')).map((name) => JSON.parse(readFileSync(join(form.formHome, 'reports', name), 'utf8')));

test('a report keeps the questions and leaves out everything about the Applicant', async () => {
  await form.call('save_facts', { facts: [{ key: 'first_name', question: 'What is your first name?', value: 'Zelda', source: 'applicant' }, { key: 'last_name', question: 'What is your last name?', value: 'Quill', source: 'applicant' }, { key: 'city', question: 'Which city do you live in?', value: 'Rotterdam', source: 'applicant' }] });
  const { tab, ...opened } = original = await form.call('open_application', { url: `${url}/jobs/42?candidate=zelda-77` });
  await form.call('fill_form', { tab, answers: [{ field: field(opened, 'First name').id, value: 'Zelda' }] });
  const { id } = await form.call('save_report', { tab, what: 'Zelda Quill could not choose a country' });
  const [report] = saved();
  assert.equal(report.id, id);
  const text = JSON.stringify(report);
  for (const secret of ['Zelda', 'zelda', 'Quill', 'quill.test', '555', 'Rotterdam', 'my private note', 'secret-session', 'secretInScript', 'is-checked', 'Female', 'candidate']) {
    assert.equal(text.includes(secret), false, secret);
  }
  assert.doesNotMatch(text, /<option[^>]* selected|<input[^>]* checked/);
  for (const kept of ['question_12345678', 'Do you need a visa?', 'Netherlands', 'Belgium', 'Pronouns']) assert.ok(text.includes(kept), kept);
  assert.equal(report.what, '[removed] [removed] could not choose a country');
  assert.equal(new URL(report.url).pathname, '/jobs/42');
});

test('opening a report shows Form the same questions', async () => {
  const [report] = saved();
  const replay = await serveReport(report);
  try {
    const { fields } = await form.call('open_application', { url: replay.url });
    const shape = (/** @type {any[]} */ items) => items.map(({ label, type, options }) => ({ label, type, options }));
    // What a list drawn by the page offers is only there while its scripts run.
    const plain = (/** @type {any[]} */ items) => shape(items).filter(({ label }) => label !== 'Gender');
    assert.deepEqual(plain(fields), plain(original.fields));
    assert.ok(fields.length >= 5);
  } finally {
    await replay.close();
  }
});

test('only the Applicant can look at, send or delete a report', async () => {
  const memory = await form.formPage('memory.html');
  await memory.locator('#reports li').waitFor();
  const [file] = await Promise.all([memory.waitForEvent('download'), memory.getByRole('button', { name: 'Look at the file' }).click()]);
  assert.deepEqual(JSON.parse(readFileSync(await file.path(), 'utf8')), saved()[0]);

  await memory.evaluate(() => { window.open = (address) => { document.body.dataset.opened = String(address); return null; }; });
  await memory.getByRole('button', { name: 'Send as a bug report' }).click();
  await memory.getByText('Drag it into the page that opened').waitFor();
  const address = new URL((await memory.locator('body').getAttribute('data-opened')) ?? '');
  assert.equal(address.origin + address.pathname, 'https://github.com/liammmcauliffe/form/issues/new');
  assert.doesNotMatch(address.search, /zelda|quill/i);

  await memory.getByRole('button', { name: 'Delete' }).click();
  await memory.locator('#reports').waitFor({ state: 'hidden' });
  assert.deepEqual(saved(), []);
  await memory.close();
});

// Reports that were fixed. Each says what Form has to see in `expect`: labels and types.
const fixed = new URL('./reports/', import.meta.url);
for (const name of readdirSync(fixed).filter((file) => file.endsWith('.json'))) {
  test(`a reported page still works: ${name}`, async () => {
    const report = JSON.parse(readFileSync(new URL(name, fixed), 'utf8'));
    const replay = await serveReport(report);
    try {
      const { fields } = await form.call('open_application', { url: replay.url });
      for (const [label, type] of Object.entries(report.expect)) assert.equal(field({ fields }, label).type, type, label);
    } finally {
      await replay.close();
    }
  });
}
