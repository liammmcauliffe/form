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
const PAGES = /** @type {Record<string, string>} */ ({ '/screening': screeningPage, '/easy': easyApplyPage, '/popup': popupPage, '/dropzone': dropzonePage });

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
const fill = (/** @type {any} */ page, /** @type {Record<string, any>} */ answers) =>
  form.call('fill_form', { tab: page.tab, answers: Object.entries(answers).map(([label, value]) => ({ field: field(page, label).id, value })) });
const statuses = (/** @type {any} */ { results }) => results.map((/** @type {any} */ { status, message }) => (message ? `${status}: ${message}` : status));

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
  const filled = await fill(page, answers);
  assert.deepEqual(statuses(filled), ['filled', 'filled', 'filled', 'filled', 'filled']);
  const now = await form.call('read_form', { tab: page.tab });
  assert.deepEqual(now.fields.map((/** @type {any} */ { value }) => value), Object.values(answers));
  const missed = await fill(page, { 'Which degree are you studying for?': 'Diploma' });
  assert.equal(missed.results[0].status, 'no_match', missed.results[0].message);
  assert.equal(field(missed, 'Which degree are you studying for?').value, 'Master’s');
});

test('SmartRecruiters’ first page has its city, and tells its two uploads apart', async () => {
  const page = await open('/easy');
  assert.deepEqual(page.fields.map((/** @type {any} */ { label, type, required }) => [label, type, required]), [['First name', 'text', true], ['City', 'search', true]]);
  assert.deepEqual(page.uploads.map((/** @type {any} */ { label, required }) => [label, required]), [['Easy Apply', false], ['Resume', true]]);
  const { options } = await form.call('search_options', { tab: page.tab, field: field(page, 'City').id, query: 'aus' });
  assert.deepEqual(options, ['Austin, TX, United States']);
  assert.deepEqual(statuses(await fill(page, { City: 'Austin, TX, United States' })), ['filled']);
  assert.equal((await fill(page, { City: 'Narnia' })).results[0].status, 'no_match');
  const sent = await form.call('attach_resume', { tab: page.tab, field: page.uploads[1].id });
  assert.equal(sent.status, 'attached', sent.message);
  assert.deepEqual(sent.form.uploads.map((/** @type {any} */ { file }) => file), [null, 'Ada.pdf']);
  assert.equal(field(sent, 'City').value, 'Austin, TX, United States');
});

test('Taleo’s pop-up lists are read and saved as choices, not typed into', async () => {
  const page = await open('/popup');
  assert.deepEqual(page.fields.map((/** @type {any} */ { label, type, options }) => [label, type, options]), [
    ['Name', 'text', undefined],
    ['What is your work authorization?', 'multi_choice', ['US Citizen', 'Permanent Resident', 'Student Visa']],
    ['Veteran/Disability', 'multi_choice', ['None', 'Disabled Veterans', 'Other Protected Veterans']],
  ]);
  const filled = await fill(page, { 'What is your work authorization?': 'US Citizen', 'Veteran/Disability': ['Disabled Veterans', 'Other Protected Veterans'] });
  assert.deepEqual(statuses(filled), ['filled', 'filled']);
  const site = form.page('/popup');
  assert.equal(await site.locator('#work').inputValue(), 'US Citizen');
  assert.equal(await site.locator('#veteran').inputValue(), 'Disabled Veterans, Other Protected Veterans');
  const changed = await fill(page, { 'Veteran/Disability': ['None'] });
  assert.deepEqual(field(changed, 'Veteran/Disability').value, ['None']);
  assert.equal(await site.locator('#veteran').inputValue(), 'None');
  assert.equal((await fill(page, { 'What is your work authorization?': 'Martian' })).results[0].status, 'no_match');
  assert.equal(await site.locator('#work').inputValue(), 'US Citizen');
});

test('Phenom’s upload is found by its button, and its thanks counts as a confirmation', async () => {
  const page = await open('/dropzone');
  assert.deepEqual(page.uploads.map((/** @type {any} */ { label, file }) => [label, file]), [['Upload Resume', null]]);
  const sent = await form.call('attach_resume', { tab: page.tab, field: page.uploads[0].id });
  assert.equal(sent.status, 'attached', sent.message);
  assert.deepEqual(sent.form.uploads.map((/** @type {any} */ { file }) => file), ['Ada.pdf']);
  await fill(page, { Name: 'Ada' });
  const done = await form.call('submit_application', { tab: page.tab });
  assert.equal(done.status, 'submitted', done.message);
  assert.match(done.evidence, /all of the information we need/);
  assert.equal((await form.call('close_tabs', { tabs: [page.tab] })).results[0].status, 'closed');
});
