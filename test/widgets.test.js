/** Pages whose questions are kept in ways Form once missed: SmartRecruiters, Taleo and Phenom. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { field, startForm } from './harness.js';
import { dropzonePage, easyApplyPage, popupPage, screeningPage } from './practice/widgets.js';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {import('node:http').Server} */
let server;
let url = '';
const experience = `<!doctype html><meta charset="utf-8"><main>
  <spl-input label="Title" required></spl-input><spl-input label="Company"></spl-input>
  <spl-input label="Description"></spl-input>
  <spl-date-picker label="From" precision="month"></spl-date-picker>
  <label>To<input placeholder="MM/YYYY" value="05/2026"></label>
  <label>Full date<input placeholder="MM/DD/YYYY" value="2026-05-21"></label>
  <section><p>I agree to electronic paystubs and at-will employment.</p>
    <label>Acknowledgement<select required><option value="">Choose</option><option>I Understand</option></select></label>
  </section></main><script>
  customElements.define('spl-input', class extends HTMLElement {
    connectedCallback() {
      this.style.display = 'block';
      const root = this.attachShadow({mode:'open'});
      if (this.getAttribute('label') === 'Description') {
        root.innerHTML = '<textarea></textarea><div class="validation-error"></div>';
        root.querySelector('textarea').oninput = e => root.querySelector('div').textContent = e.target.value.includes(',') ? 'The field cannot contain following characters: ,' : '';
      } else root.innerHTML = '<input role="combobox" aria-autocomplete="both">';
    }
  });
  customElements.define('spl-date-picker', class extends HTMLElement {
    connectedCallback() {
      this.style.display = 'block';
      const root = this.attachShadow({mode:'open'});
      root.innerHTML = '<input type="text" value="2026-01-01">';
      root.querySelector('input').onchange = e => {if (e.target.value.length === 7) e.target.value += '-01';};
    }
  });
  </script>`;
const PAGES = /** @type {Record<string, string>} */ ({ '/ApplicationMethods': '<button>From Device</button><span>Copy &amp; Paste</span><input type=file hidden><button>Without Resume</button>', '/experience': experience, '/screening': screeningPage, '/easy': easyApplyPage, '/complaint': easyApplyPage.replace('label="City" remote', 'label="City" remote complaint'), '/popup': popupPage, '/dropzone': dropzonePage });

before(async () => {
  server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(PAGES[request.url ?? ''] ?? '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  form = await startForm({ autoSubmit: true });
  const resume = join(form.formHome, '..', 'Ada.pdf');
  writeFileSync(resume, '%PDF-1.4 practice');
  await form.call('save_resume', { path: resume });
});
after(async () => {
  await form?.close();
  server?.closeAllConnections();
  server?.close();
});

const open = (/** @type {string} */ path) => form.call('open_application', { url: url + path });
const statuses = (/** @type {any} */ { results }) => results.map((/** @type {any} */ { status, message }) => (message ? `${status}: ${message}` : status));

test('a file selection alone does not confirm an application method upload', async () => {
  const page = await open('/ApplicationMethods');
  assert.equal(page.uploads[0].label, 'Resume from device');
  assert.deepEqual(page.buttons.map((/** @type {any} */ button) => button.kind), ['other', 'start']);
  const result = await form.call('attach_resume', { tab: page.tab, field: page.uploads[0].id });
  assert.equal(result.status, 'not_confirmed');
});

test('experience fields preserve ISO dates, distinguish months and surface custom validation', async () => {
  const page = await open('/experience');
  assert.equal(field(page, 'Title').required, true);
  assert.equal(field(page, 'Company').type, 'text');
  assert.equal(field(page, 'From').value, '2026-01');
  assert.equal(field(page, 'To').value, '2026-05');
  assert.match(field(page, 'From').description, /Use YYYY-MM/);
  assert.equal(field(page, 'Full date').value, '2026-05-21');
  assert.match(field(page, 'Acknowledgement').description, /electronic paystubs/);
  const result = await form.fill(page, { Title: 'Intern', Company: 'Example', From: '2025-06', To: '2026-02', Description: 'Test, entry' });
  assert.deepEqual(result.results.map((/** @type {any} */ r) => r.status), ['filled', 'filled', 'filled', 'filled', 'rejected']);
  assert.match(result.results[4].message, /cannot contain/);
  assert.equal(field(result, 'From').value, '2025-06');
  assert.equal(field(result, 'To').value, '2026-02');
  assert.equal((await form.fill(page, { From: '2026-13' })).results[0].status, 'rejected');
  assert.equal((await form.fill(page, { 'Full date': '2026-05' })).results[0].status, 'rejected');
});

test('SmartRecruiters’ screening questions are all read, with their choices, and filled', async () => {
  const page = await open('/screening');
  assert.deepEqual(page.fields.map((/** @type {any} */ { label, type, required, options }) => [label, type, required, options]), [
    ['Are you authorized to work in the job’s location?', 'yes_no', true, ['Yes', 'No']],
    ['Will you need sponsorship?', 'yes_no', false, ['Yes', 'No']],
    ['When could you start and finish? (MM/YY)', 'text', true, undefined],
    ['Which degree are you studying for?', 'choice', true, ['Bachelor’s', 'Master’s', 'PhD']],
    ['I certify that I am at least 18 years of age', 'checkbox', true, undefined],
  ]);
  const answers = {
    'Are you authorized to work in the job’s location?': 'Yes', 'Will you need sponsorship?': 'No',
    'When could you start and finish? (MM/YY)': '05/27 to 08/27', 'Which degree are you studying for?': 'Master’s',
    'I certify that I am at least 18 years of age': true,
  };
  const filled = await form.fill(page, answers);
  assert.deepEqual(statuses(filled), ['filled', 'filled', 'filled', 'filled', 'filled']);
  const now = await form.call('read_form', { tab: page.tab });
  assert.deepEqual(now.fields.map((/** @type {any} */ { value }) => value), Object.values(answers));
  const missed = await form.fill(page, { 'Which degree are you studying for?': 'Diploma' });
  assert.equal(missed.results[0].status, 'no_match', missed.results[0].message);
  assert.equal(field(missed, 'Which degree are you studying for?').value, 'Master’s');
});

test('SmartRecruiters’ first page has its city, and tells its two uploads apart', async () => {
  const page = await open('/easy');
  assert.deepEqual(page.fields.map((/** @type {any} */ { label, type, required }) => [label, type, required]), [['First name', 'text', true], ['City', 'search', true]]);
  assert.equal(field(page, 'City').error, undefined);
  assert.deepEqual(page.uploads.map((/** @type {any} */ { label, required }) => [label, required]), [['Easy Apply', false], ['Resume', true]]);
  const { options } = await form.call('search_options', { tab: page.tab, field: field(page, 'City').id, query: 'aus' });
  assert.deepEqual(options, ['Austin, TX, United States']);
  assert.deepEqual(statuses(await form.fill(page, { City: 'Austin, TX, United States' })), ['filled']);
  assert.equal((await form.fill(page, { City: 'Narnia' })).results[0].status, 'no_match');
  const sent = await form.call('attach_resume', { tab: page.tab, field: page.uploads[1].id });
  assert.equal(sent.status, 'attached', sent.message);
  assert.deepEqual(sent.form.uploads.map((/** @type {any} */ { file }) => file), [null, 'Ada.pdf']);
  assert.equal(field(sent, 'City').value, 'Austin, TX, United States');
});

test('SmartRecruiters shows real errors inside the City control and accepts a complete saved location', async () => {
  assert.equal(field(await open('/complaint'), 'City').error, 'City is required');
  for (const [key, value] of Object.entries({ city: 'Austin', state_region: 'TX', country: 'United States' }))
    await form.call('save_fact', { key, question: key, value, source: 'applicant' });
  const page = await open('/easy');
  const result = await form.call('autofill', { tab: page.tab });
  assert.equal(result.filled.find((/** @type {any} */ item) => item.question === 'City')?.value, 'Austin, TX, United States', JSON.stringify(result.results));
});

test('a city search matches the full saved state and country even when abbreviated', async () => {
  const page = await open('/easy');
  const result = await form.fill(page, { City: 'Gainesville, Florida, United States' });
  assert.deepEqual(statuses(result), ['filled']);
  assert.equal(field(result, 'City').value, 'Gainesville, FL, US');
});

test('Taleo’s pop-up lists are read and saved as choices, not typed into', async () => {
  const page = await open('/popup');
  assert.deepEqual(page.fields.map((/** @type {any} */ { label, type, options }) => [label, type, options]), [
    ['Name', 'text', undefined],
    ['What is your work authorization?', 'multi_choice', ['US Citizen', 'Permanent Resident', 'Student Visa']],
    ['Veteran/Disability', 'multi_choice', ['None', 'Disabled Veterans', 'Other Protected Veterans']],
  ]);
  const filled = await form.fill(page, { 'What is your work authorization?': 'US Citizen', 'Veteran/Disability': ['Disabled Veterans', 'Other Protected Veterans'] });
  assert.deepEqual(statuses(filled), ['filled', 'filled']);
  const site = form.page('/popup');
  assert.equal(await site.locator('#work').inputValue(), 'US Citizen');
  assert.equal(await site.locator('#veteran').inputValue(), 'Disabled Veterans, Other Protected Veterans');
  const changed = await form.fill(page, { 'Veteran/Disability': ['None'] });
  assert.deepEqual(field(changed, 'Veteran/Disability').value, ['None']);
  assert.equal(await site.locator('#veteran').inputValue(), 'None');
  assert.equal((await form.fill(page, { 'What is your work authorization?': 'Martian' })).results[0].status, 'no_match');
  assert.equal(await site.locator('#work').inputValue(), 'US Citizen');
});

test('Phenom’s upload is found by its button, and its thanks counts as a confirmation', async () => {
  const page = await open('/dropzone');
  assert.deepEqual(page.uploads.map((/** @type {any} */ { label, file }) => [label, file]), [['Upload Resume', null]]);
  const sent = await form.call('attach_resume', { tab: page.tab, field: page.uploads[0].id });
  assert.equal(sent.status, 'attached', sent.message);
  assert.deepEqual(sent.form.uploads.map((/** @type {any} */ { file }) => file), ['Ada.pdf']);
  await form.fill(page, { Name: 'Ada' });
  const done = await form.call('submit_application', { tab: page.tab });
  assert.equal(done.status, 'submitted', done.message);
  assert.match(done.evidence, /all of the information we need/);
  assert.equal((await form.call('close_tabs', { tabs: [page.tab] })).results[0].status, 'closed');
});

test('a city finder that ignores paste and clicks accepts a verified keyboard selection', async () => {
  PAGES['/keyboard-city'] = easyApplyPage
    .replace('const query = input.value.toLowerCase();', `if (input.value.length > 1 && !host.dataset.typed) return;
      if (input.value.length === 1) host.dataset.typed = 'yes';
      const query = input.value.toLowerCase();`)
    .replace('option.onclick =', "option.id = 'city-' + menu.children.length; option.choose =")
    .replace("if (event.key === 'Escape')", `if (event.key === 'ArrowDown' && menu.firstElementChild) input.setAttribute('aria-activedescendant', menu.firstElementChild.id);
      if (event.key === 'Enter') menu.firstElementChild.choose();
      if (event.key === 'Escape')`);
  const page = await open('/keyboard-city');
  const search = (/** @type {string} */ query) => form.call('search_options', { tab: page.tab, field: field(page, 'City').id, query });
  assert.deepEqual((await search('aus')).options, ['Austin, TX, United States']);
  assert.equal((await search('Narnia')).reason, 'no_match');
  const result = await form.fill(page, { City: 'Austin, TX, United States' });
  assert.deepEqual(statuses(result), ['filled']);
  assert.equal(field(result, 'City').value, 'Austin, TX, United States');
});

test('navigation inside a screening form exposes both actions', async () => {
  PAGES['/navigation'] = `<sr-screening-form></sr-screening-form><script>
    document.querySelector('sr-screening-form').attachShadow({mode:'open'}).innerHTML =
      '<label>Name<input required></label><button type="button">Back</button><button type="button">Next</button>';
  </script>`;
  const page = await open('/navigation');
  assert.deepEqual(page.buttons.map((/** @type {any} */ button) => button.label), ['Back', 'Next']);
});
