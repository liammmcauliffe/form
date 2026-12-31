import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Link } from '../src/mcp/link.js';
import { markSensitive } from '../src/mcp/sensitive.js';
import { CATALOGUE } from '../extension/shared/catalogue.js';
import { eventually, startForm } from './harness.js';
import { startUploads } from './practice/uploads.js';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startUploads>>} */
let practice;
before(async () => {
  [form, practice] = await Promise.all([startForm(), startUploads()]);
});
after(async () => {
  await form?.close();
  await practice?.close();
});

const fact = async (/** @type {string} */ key) =>
  (await form.call('get_memory')).facts.find((/** @type {any} */ saved) => saved.key === key);

const memoryPage = async () => {
  const page = await form.formPage('memory.html');
  await page.locator('#sections:not([disabled])').waitFor();
  return page;
};

/** Chooses a question from the list of what Form doesn't know. */
const add = async (/** @type {import('playwright').Page} */ page, /** @type {string} */ label) => {
  await page.locator('#unknown details').evaluate((list) => list.setAttribute('open', ''));
  await page.locator('#unknown').getByRole('button', { name: label, exact: true }).click();
};

test('the memory page opens by itself the first time, and says how to begin', async () => {
  await eventually(() => assert.ok(form.browser.pages().some((page) => page.url().endsWith('/memory.html'))));
  const page = form.page('memory.html');
  await eventually(async () => assert.equal(await page.locator('#blank').isVisible(), true));
  assert.equal(await page.locator('#count').innerText(), '0 things it remembers about you');
  assert.equal(await page.locator('.row:visible').count(), 0);
  await page.locator('nav').getByRole('button', { name: 'Questions' }).click();
  assert.equal(await page.locator('#unknown details').evaluate((node) => node.hasAttribute('open')), true);
  assert.equal(await page.locator('#unknown').getByRole('button').count(), CATALOGUE.length);
  assert.match((await page.locator('header').textContent()) ?? '', /Your agent’s provider can see answers your agent uses/);
});

test('the Bot learns what setup still needs', async () => {
  const { setup } = await form.call('form_status');
  assert.equal(setup.complete, false);
  assert.deepEqual(setup.missing.slice(0, 3), ['Résumé', 'First name', 'Last name']);
  assert.ok(!setup.missing.includes('GitHub'));
  const memory = await form.call('get_memory');
  assert.deepEqual(memory.facts, []);
  assert.equal(memory.resume, null);
  assert.deepEqual(memory.missing.find((/** @type {any} */ f) => f.key === 'sponsorship_now'), {
    key: 'sponsorship_now', question: 'Do you need an employer to sponsor a work visa for you now?', sensitive: true, optional: false, choices: ['No', 'Yes'],
  });
});

test('answers on the memory page save as they are given and reach the Bot', async () => {
  const page = await memoryPage();
  const errors = /** @type {string[]} */ ([]);
  page.on('pageerror', (error) => errors.push(error.message));
  await add(page, 'First name');
  await page.locator('#unknown').getByLabel('First name', { exact: true }).fill('Ada');
  await add(page, 'Do you need a visa sponsor now?');
  await page.locator('#unknown').getByLabel('Do you need a visa sponsor now?', { exact: true }).selectOption('No');
  await add(page, 'Which countries can you legally work in?');
  await page.getByLabel('Which countries can you legally work in?', { exact: true }).fill('Canada');
  await page.getByLabel('Which countries can you legally work in?', { exact: true }).blur();
  await eventually(async () => assert.equal(await page.locator('.state.on', { hasText: 'Saved' }).count(), 3));
  assert.deepEqual(await fact('first_name'), { key: 'first_name', question: 'What is your legal first name?', value: 'Ada', sensitive: false, source: 'applicant' });
  assert.equal((await fact('sponsorship_now')).value, 'No');
  assert.equal((await fact('work_authorization')).value, 'Canada');

  assert.equal(await page.locator('#unknown .row:visible').count(), 3);
  assert.deepEqual(errors, []);
  await page.locator('#unknown summary').click();
  await page.locator('[data-group=contact] #fact-first_name').waitFor();

  await page.reload();
  await eventually(async () => assert.equal(await page.getByLabel('First name', { exact: true }).inputValue(), 'Ada'));
  await page.getByLabel('First name', { exact: true }).fill('');
  await eventually(async () => assert.equal(await fact('first_name'), undefined));
  // It stays while they're in it, in case they're about to type something else.
  assert.equal(await page.getByLabel('First name', { exact: true }).isVisible(), true);
  await page.getByLabel('First name', { exact: true }).blur();
  await page.locator('#unknown').getByRole('button', { name: 'First name', exact: true }).waitFor();
  await page.close();
});

test('an answer that isn’t one of the choices can be written in', async () => {
  const page = await memoryPage();
  await add(page, 'Gender');
  await page.getByLabel('Gender', { exact: true }).selectOption('Something else…');
  await page.getByLabel('Gender: your own answer').fill('Agender');
  await eventually(async () => assert.equal((await fact('gender'))?.value, 'Agender'));
  await page.close();
});

test('an answer can be forgotten, brought back, and found by searching', async () => {
  await form.call('save_fact', { key: 'dream_job', question: 'What is your dream job?', value: 'Lighthouse keeper', source: 'applicant' });
  const page = await memoryPage();
  const box = page.getByLabel('What is your dream job?', { exact: true });
  await page.getByRole('button', { name: 'Forget: What is your dream job?' }).click();
  await eventually(async () => assert.equal(await fact('dream_job'), undefined));
  assert.equal(await box.isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Undo');
  await page.keyboard.press('Enter');
  await eventually(async () => assert.equal((await fact('dream_job'))?.value, 'Lighthouse keeper'));
  assert.equal(await box.isVisible(), true);

  await page.getByRole('searchbox').fill('lighthouse');
  assert.equal(await page.locator('.row:visible').count(), 1);
  await page.getByRole('searchbox').fill('nothing like this');
  assert.equal(await page.locator('#nothing').isVisible(), true);
  await page.close();
});

test('a fact the Bot saves is there after a restart, and the Applicant can change it', async () => {
  await form.call('save_fact', { key: 'driving_licence', question: 'Do you have a driving licence?', value: 'Yes', source: 'applicant' });
  await form.restartBot();
  assert.equal((await fact('driving_licence')).value, 'Yes');

  const page = await memoryPage();
  await page.getByLabel('Do you have a driving licence?', { exact: true }).fill('No, not yet');
  await eventually(async () => assert.equal((await fact('driving_licence')).value, 'No, not yet'));
  await page.close();
});

test('an answer the Bot words differently still shows on the memory page', async () => {
  await form.call('save_fact', { key: 'sponsorship_future', question: 'Visa support later?', value: 'Yes, an H-1B', source: 'applicant' });
  const page = await memoryPage();
  assert.equal(await page.getByLabel('Will you need a visa sponsor later?', { exact: true }).inputValue(), 'Yes, an H-1B');
  await page.close();
});

test('a Sensitive Fact is saved only when it came from the Applicant', async () => {
  for (const [key, question] of [
    ['salary_expectation', 'What do you want to earn?'],
    ['notes', 'Have you ever been convicted of a felony?'],
    ['h1b_needed', 'Anything we should know?'],
    ['misc', 'Are you legally permitted to work in the United States?'],
    ['background', 'Do you identify as a protected veteran?'],
    ['rights', 'Do you have unrestricted work rights in Australia?'],
    ['person', 'Are you a U.S. person?'],
    ['money', 'What is your expected CTC?'],
    ['service', 'Have you served in the military?'],
    ['interview', 'Do you require accommodations for the interview?'],
    ['age', 'Are you 18 years of age or older?'],
  ]) {
    await assert.rejects(form.call('save_fact', { key, question, value: 'No', source: 'resume' }), { code: 'sensitive_fact' }, question);
  }
  const { saved } = await form.call('save_fact', { key: 'visa_type', question: 'Which visa do you hold?', value: 'None', source: 'applicant' });
  assert.equal(saved.sensitive, true);
  // Changing the wording afterwards doesn't make it any less sensitive.
  await assert.rejects(form.call('save_fact', { key: 'visa_type', question: 'Type?', value: 'TN', source: 'resume' }), { code: 'sensitive_fact' });
  assert.equal((await fact('visa_type')).value, 'None');
});

test('several facts are saved in one call, and one that can’t be doesn’t stop the rest', async () => {
  await form.call('save_fact', { key: 'preferred_name', question: 'Name?', value: 'Countess', source: 'applicant' });
  const reply = await form.call('save_facts', { facts: [
    { key: 'school', question: 'School?', value: 'University of London', source: 'resume' },
    { key: 'preferred_name', question: 'Name?', value: 'Ada', source: 'resume' },
    { key: 'gender', question: 'Gender?', value: 'Woman', source: 'resume' },
    { key: '../settings', question: 'Q?', value: 'x', source: 'applicant' },
    { key: 'degree', question: 'Degree?', value: 'BSc', source: 'resume' },
  ] });
  assert.deepEqual(reply.saved, ['school', 'degree']);
  assert.deepEqual(reply.problems.map((/** @type {any} */ { key, error }) => [key, error]), [
    ['preferred_name', 'already_answered'], ['gender', 'sensitive_fact'], ['../settings', 'bad_key'],
  ]);
  assert.equal((await fact('degree')).value, 'BSc');
  assert.equal((await fact('preferred_name')).value, 'Countess');
});

test('the résumé never overrides what the Applicant said', async () => {
  await form.call('save_fact', { key: 'phone', question: 'Phone?', value: '555 0100', source: 'resume' });
  await form.call('save_fact', { key: 'phone', question: 'Phone?', value: '555 0199', source: 'applicant' });
  await assert.rejects(form.call('save_fact', { key: 'phone', question: 'Phone?', value: '555 0100', source: 'resume' }), { code: 'already_answered' });
  assert.equal((await fact('phone')).value, '555 0199');
});

test('keys can only name a fact', async () => {
  for (const key of ['../settings', '..', 'a/b', '/etc/passwd', 'Name', '.hidden', 'a.json', '', 'a\u0000b', 'a'.repeat(65)]) {
    await assert.rejects(form.call('save_fact', { key, question: 'Q?', value: 'x', source: 'applicant' }), { code: 'bad_key' }, JSON.stringify(key));
  }
  assert.equal(existsSync(join(form.formHome, 'settings.json')), false);
});

test('answers saved at the same moment are all kept', async () => {
  const page = await memoryPage();
  await add(page, 'City');
  await Promise.all([
    page.getByLabel('City', { exact: true }).fill('Toronto'),
    ...Array.from({ length: 12 }, (_, index) =>
      form.call('save_fact', { key: `skill_${index}`, question: `Skill ${index}?`, value: `Level ${index}`, source: 'applicant' })),
  ]);
  await eventually(async () => assert.equal((await fact('city'))?.value, 'Toronto'));
  const { facts } = await form.call('get_memory');
  assert.equal(facts.filter((/** @type {any} */ f) => f.key.startsWith('skill_')).length, 12);
  await page.close();
});

test('the memory page keeps one résumé, and Memory is private to this Mac user', async () => {
  const page = await memoryPage();
  const file = page.getByLabel('Résumé file');
  await file.setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await page.locator('#resume-state', { hasText: 'Choose a PDF, Word, RTF or plain text file.' }).waitFor();
  await file.setInputFiles({ name: 'First.pdf', mimeType: 'application/pdf', buffer: Buffer.from('first') });
  await page.getByText('First.pdf').waitFor();
  await file.setInputFiles({ name: 'Ada: Résumé.pdf', mimeType: 'application/pdf', buffer: Buffer.from('second') });
  await page.getByText('Ada Résumé.pdf').waitFor();
  await page.close();

  const folder = join(form.formHome, 'resume');
  assert.deepEqual(readdirSync(folder).map((name) => name.normalize('NFC')), ['Ada Résumé.pdf']);
  const { resume } = await form.call('get_memory');
  assert.equal(resume.name, 'Ada Résumé.pdf');
  assert.equal(readFileSync(resume.path, 'utf8'), 'second');
  assert.ok(!(await form.call('form_status')).setup.missing.includes('Résumé'));

  for (const name of ['resume', 'facts']) {
    assert.equal(statSync(join(form.formHome, name)).mode & 0o777, 0o700);
    for (const entry of readdirSync(join(form.formHome, name))) {
      assert.equal(statSync(join(form.formHome, name, entry)).mode & 0o777, 0o600);
      assert.match(entry, /^[^.]/);
    }
  }
});

test('the Bot can open the memory page, and it opens only once', async () => {
  for (const page of form.browser.pages().filter((open) => open.url().endsWith('/memory.html'))) await page.close();
  assert.equal((await form.call('open_memory')).opened, true);
  await form.call('open_memory');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(form.browser.pages().filter((page) => page.url().endsWith('/memory.html')).length, 1);
});

test('questions that need a Sensitive Fact are marked', async () => {
  const opened = await form.call('open_application', { url: `${practice.url}/questions` });
  assert.deepEqual(
    opened.fields.map((/** @type {any} */ f) => [f.label, f.sensitive]),
    [
      ['Why do you want to work here?', undefined],
      ['Will you now or in the future require visa support?', true],
      ['Desired pay rate', true],
      ['Gender', true],
      ['City', undefined],
    ],
  );
  const { form: after } = await form.call('fill_form', { tab: opened.tab, answers: [{ field: opened.fields[4].id, value: 'Toronto' }] });
  assert.equal(after.fields[3].sensitive, true);
});

test("an acknowledgment isn't a question about the Applicant", () => {
  const marked = (/** @type {string} */ label) => Boolean(markSensitive({ fields: [{ label }] }).fields[0].sensitive);
  assert.equal(marked('I understand that any offers of employment may be conditioned upon my satisfactory completion of a pre-employment medical exam.'), false);
  assert.equal(marked('I acknowledge that I may be asked to complete a criminal background check'), false);
  assert.equal(marked('I acknowledge that I have never been convicted of a crime'), true);
  assert.equal(marked('I understand the role, and I do not need a visa'), true);
  assert.equal(marked('Have you ever been convicted of a crime?'), true);
});

test('only Form’s own pages can reach Memory and settings', async () => {
  await form.call('open_application', { url: `${practice.url}/plain` });
  const worker = form.browser.serviceWorkers()[0];
  const fromWebsite = await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: '*://*/plain' });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id ?? 0 },
      func: () => chrome.runtime.sendMessage({ type: 'form.ask', method: 'memory.read' }).then((reply) => reply ?? 'nothing', () => 'nothing'),
    });
    return result;
  });
  assert.equal(fromWebsite, 'nothing');

  const page = await memoryPage();
  const askFrom = (/** @type {string} */ method, /** @type {any} */ params) =>
    page.evaluate(([name, input]) => chrome.runtime.sendMessage({ type: 'form.ask', method: name, params: input }), [method, params]);
  assert.deepEqual(await askFrom('settings.read', {}), { result: { autoSubmit: true, acceptPrivacy: false, coverLetters: true, inferRelatedSkills: false, salaryStrategy: 'saved_target', passwords: 'random', allowRecording: false, allowAI: false, allowBackground: false, phoneLink: true, readEmail: false } });
  assert.deepEqual(await askFrom('settings.save', { autoSubmit: false }), { result: { autoSubmit: false, acceptPrivacy: false, coverLetters: true, inferRelatedSkills: false, salaryStrategy: 'saved_target', passwords: 'random', allowRecording: false, allowAI: false, allowBackground: false, phoneLink: true, readEmail: false } });
  assert.equal((await askFrom('settings.save', { autoSubmit: 'yes' })).error.code, 'bad_setting');
  const letters = page.locator('#cover-letters:not([disabled])');
  assert.equal(await letters.isChecked(), true);
  await letters.uncheck();
  await page.locator('#cover-letters-state', { hasText: 'Saved' }).waitFor();
  assert.equal((await form.call('form_status')).coverLetters, false);
  await letters.check();
  await page.locator('#cover-letters:not([disabled])').waitFor();
  assert.equal((await form.call('form_status')).coverLetters, true);
  const settings = join(form.formHome, 'settings.json');
  const kept = readFileSync(settings);
  assert.deepEqual(JSON.parse(String(kept)), { autoSubmit: false, coverLetters: true }, 'only what was chosen is saved');
  writeFileSync(settings, '{"autoSubmit": fal');
  const damaged = await form.call('form_status');
  assert.equal(damaged.salaryStrategy, 'ask_every_time');
  assert.equal(damaged.inferRelatedSkills, false);
  assert.equal(damaged.autoSubmit, false, 'a damaged file never means "send"');
  assert.equal(damaged.readEmail, false, 'or "read my email"');
  writeFileSync(settings, kept);
  assert.equal(statSync(join(form.formHome, 'settings.json')).mode & 0o777, 0o600);
  await page.close();

  process.env.FORM_HOME = form.formHome;
  const link = new Link();
  assert.deepEqual(await link.request('settings.read'), { autoSubmit: false, acceptPrivacy: false, coverLetters: true, inferRelatedSkills: false, salaryStrategy: 'saved_target', passwords: 'random', allowRecording: false, allowAI: false, allowBackground: false, phoneLink: true, readEmail: false });
  await assert.rejects(link.request('settings.save', { autoSubmit: true }), { code: 'not_allowed' });
  await assert.rejects(link.request('memory.save', { key: 'gender', value: 'x' }), { code: 'not_allowed' });
  await assert.rejects(link.request('document.save', { name: 'x.pdf', data: 'eA==' }), { code: 'not_allowed' });
  await assert.rejects(link.request('document.sort', { name: 'x.pdf', kind: 'other' }), { code: 'not_allowed' });
  await assert.rejects(link.request('document.remove', { name: 'x.pdf' }), { code: 'not_allowed' });
  await assert.rejects(link.request('internal.file.chunk', {}), { code: 'not_allowed' });
});

test('if the connector stops, the memory page says so, keeps the answer and saves it once it can', async () => {
  const page = await memoryPage();
  await add(page, 'Last name');
  const { result } = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'form.ask', method: 'host.ping' }));
  const wrapper = join(dirname(form.formHome), 'host.sh');
  renameSync(wrapper, `${wrapper}.off`);
  process.kill(result.pid);
  await page.getByLabel('Last name', { exact: true }).fill('Lovelace');
  await page.getByText('Form can’t save your answers right now').waitFor();
  assert.match((await page.locator('#offline').textContent()) ?? '', /\.\/form check/);
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', { value: async (/** @type {string} */ text) => { document.body.dataset.copied = text; } });
  });
  await page.getByRole('button', { name: 'Copy message for my agent' }).click();
  const message = await page.locator('body').getAttribute('data-copied') ?? '';
  assert.match(message, /turn Form on.*extension command.*reconnects/);
  assert.doesNotMatch(message, /Lovelace/);
  assert.equal(await page.getByLabel('Last name', { exact: true }).inputValue(), 'Lovelace');
  assert.equal(await fact('last_name'), undefined);

  renameSync(`${wrapper}.off`, wrapper);
  await page.locator('#offline').waitFor({ state: 'hidden' });
  await eventually(async () => assert.equal((await fact('last_name'))?.value, 'Lovelace'));
  await page.close();
});

test('Memory works while Chrome is closed', async () => {
  await form.browser.close();
  await form.call('save_fact', { key: 'notice_reason', question: 'Why are you leaving?', value: 'Moving city', source: 'applicant' });
  assert.equal((await fact('notice_reason')).value, 'Moving city');
  const status = await form.call('form_status');
  assert.equal(status.connected, false);
  assert.equal(status.setup.complete, false);
});

test('the Bot can save the résumé it was given, but nothing that could hold secrets', async () => {
  const folder = mkdtempSync('/tmp/form-resume-');
  try {
    const path = (/** @type {string} */ name) => join(folder, name);
    mkdirSync(path('.hidden'));
    for (const name of ['Ada Lovelace.pdf', 'keys.txt', '.hidden/cv.pdf']) writeFileSync(path(name), '%PDF-1.7 Ada');
    symlinkSync(path('.hidden/cv.pdf'), path('link.pdf'));
    const { saved } = await form.call('save_resume', { path: path('Ada Lovelace.pdf') });
    assert.equal(saved.name, 'Ada Lovelace.pdf');
    for (const name of ['keys.txt', '.hidden/cv.pdf', 'link.pdf', 'gone.pdf']) {
      await assert.rejects(form.call('save_resume', { path: path(name) }), { code: 'bad_file' }, name);
    }
    assert.equal((await form.call('get_memory')).resume.name, 'Ada Lovelace.pdf');

    // The same goes for any other document.
    writeFileSync(path('Grades.pdf'), '%PDF-1.7 grades');
    assert.deepEqual(await form.call('save_document', { path: path('Grades.pdf'), kind: 'transcript' }), { saved: { name: 'Grades.pdf', kind: 'transcript' } });
    for (const name of ['keys.txt', '.hidden/cv.pdf', 'link.pdf']) {
      await assert.rejects(form.call('save_document', { path: path(name) }), { code: 'bad_file' }, name);
    }
    assert.deepEqual((await form.call('get_memory')).documents, [{ name: 'Grades.pdf', kind: 'transcript' }]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
