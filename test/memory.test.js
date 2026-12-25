import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Link } from '../src/mcp/link.js';
import { markSensitive } from '../src/mcp/sensitive.js';
import { startForm } from './harness.js';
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

const setupPage = async () => {
  const page = await form.formPage('setup.html');
  await page.locator('#sections:not([disabled])').waitFor();
  return page;
};

const eventually = async (/** @type {() => Promise<void> | void} */ check) => {
  const deadline = Date.now() + 8000;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
};

test('the setup page opens by itself the first time, and says what is needed', async () => {
  await eventually(() => assert.ok(form.browser.pages().some((page) => page.url().endsWith('/setup.html'))));
  const page = form.page('setup.html');
  await eventually(async () => assert.equal(await page.locator('#progress').textContent(), 'Still needed: your résumé and 22 answers'));
  assert.match((await page.locator('header').textContent()) ?? '', /the company that runs it, such as OpenAI for ChatGPT, can see it too/);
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

test('answers on the setup page save as they are given and reach the Bot', async () => {
  const page = await setupPage();
  await page.getByLabel('First name').fill('Ada');
  await page.getByLabel('Do you need a visa sponsor now?').selectOption('No');
  await page.getByLabel('Which countries can you legally work in?').fill('Canada');
  await page.getByLabel('Which countries can you legally work in?').blur();
  await eventually(async () => assert.equal(await page.locator('.state.on', { hasText: 'Saved' }).count(), 3));
  assert.deepEqual(await fact('first_name'), { key: 'first_name', question: 'What is your legal first name?', value: 'Ada', sensitive: false, source: 'applicant' });
  assert.equal((await fact('sponsorship_now')).value, 'No');
  assert.equal((await fact('work_authorization')).value, 'Canada');

  await page.reload();
  await eventually(async () => assert.equal(await page.getByLabel('First name').inputValue(), 'Ada'));
  await page.getByLabel('First name').fill('');
  await eventually(async () => assert.equal(await fact('first_name'), undefined));
  await page.close();
});

test('“Prefer not to say” can answer every remaining question about the Applicant at once', async () => {
  const page = await setupPage();
  await page.getByLabel('Gender', { exact: true }).selectOption('Something else…');
  await page.getByLabel('Gender: your own answer').fill('Agender');
  await eventually(async () => assert.equal((await fact('gender'))?.value, 'Agender'));
  await page.getByRole('button', { name: 'Use “Prefer not to say” for the rest' }).click();
  await eventually(async () => assert.equal((await fact('transgender'))?.value, 'Prefer not to say'));
  assert.equal((await fact('veteran_status')).value, 'Prefer not to say');
  assert.equal((await fact('gender')).value, 'Agender');
  assert.equal(await page.getByRole('button', { name: 'Use “Prefer not to say” for the rest' }).isVisible(), false);
  await page.close();
});

test('a fact the Bot saves is there after a restart, and the Applicant can change it', async () => {
  await form.call('save_fact', { key: 'driving_licence', question: 'Do you have a driving licence?', value: 'Yes', source: 'applicant' });
  await form.restartBot();
  assert.equal((await fact('driving_licence')).value, 'Yes');

  const page = await setupPage();
  await page.getByLabel('Do you have a driving licence?').fill('No, not yet');
  await eventually(async () => assert.equal((await fact('driving_licence')).value, 'No, not yet'));
  await page.close();
});

test('an answer the Bot words differently still shows on the setup page', async () => {
  await form.call('save_fact', { key: 'sponsorship_future', question: 'Visa support later?', value: 'Yes, an H-1B', source: 'applicant' });
  const page = await setupPage();
  assert.equal(await page.getByLabel('Will you need a visa sponsor later?').inputValue(), 'Yes, an H-1B');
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
  const page = await setupPage();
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

test('the setup page keeps one résumé, and Memory is private to this Mac user', async () => {
  const page = await setupPage();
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

test('the Bot can open the setup page, and it opens only once', async () => {
  for (const page of form.browser.pages().filter((open) => open.url().endsWith('/setup.html'))) await page.close();
  assert.equal((await form.call('open_setup')).opened, true);
  await form.call('open_setup');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(form.browser.pages().filter((page) => page.url().endsWith('/setup.html')).length, 1);
});

test('the usual answers are saved only when the Applicant asks, and never over their own', async () => {
  const page = await setupPage();
  const value = async (/** @type {string} */ key) => (await fact(key))?.value;
  assert.equal(await value('background_check'), undefined);
  await page.getByRole('combobox', { name: 'Can you travel or work overtime?' }).selectOption('No');
  await page.getByRole('button', { name: 'Use the usual answers for the rest' }).click();
  await eventually(async () => assert.deepEqual(
    [await value('background_check'), await value('reliable_transportation'), await value('restrictive_employment_agreement'), await value('travel_overtime_availability')],
    ['Yes', 'Yes', 'No', 'No'],
  ));
  // Needing accommodations is personal, so that one is left for them.
  assert.equal(await value('accommodations_needed'), undefined);
  assert.equal(await page.locator('#usual').isVisible(), false);
  await page.close();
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

  const page = await setupPage();
  const askFrom = (/** @type {string} */ method, /** @type {any} */ params) =>
    page.evaluate(([name, input]) => chrome.runtime.sendMessage({ type: 'form.ask', method: name, params: input }), [method, params]);
  assert.deepEqual(await askFrom('settings.read', {}), { result: { autoSubmit: true, passwords: 'random' } });
  assert.deepEqual(await askFrom('settings.save', { autoSubmit: false }), { result: { autoSubmit: false, passwords: 'random' } });
  assert.equal((await askFrom('settings.save', { autoSubmit: 'yes' })).error.code, 'bad_setting');
  const settings = join(form.formHome, 'settings.json');
  const kept = readFileSync(settings);
  writeFileSync(settings, '{"autoSubmit": fal');
  assert.equal((await form.call('form_status')).autoSubmit, false, 'a damaged file never means "send"');
  writeFileSync(settings, kept);
  assert.equal(statSync(join(form.formHome, 'settings.json')).mode & 0o777, 0o600);
  await page.close();

  process.env.FORM_HOME = form.formHome;
  const link = new Link();
  assert.deepEqual(await link.request('settings.read'), { autoSubmit: false, passwords: 'random' });
  await assert.rejects(link.request('settings.save', { autoSubmit: true }), { code: 'not_allowed' });
  await assert.rejects(link.request('memory.save', { key: 'gender', value: 'x' }), { code: 'not_allowed' });
  await assert.rejects(link.request('internal.file.chunk', {}), { code: 'not_allowed' });
});

test('if the connector stops, the setup page says so, keeps the answer and saves it once it can', async () => {
  const page = await setupPage();
  const { result } = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'form.ask', method: 'host.ping' }));
  const wrapper = join(dirname(form.formHome), 'host.sh');
  renameSync(wrapper, `${wrapper}.off`);
  process.kill(result.pid);
  await page.getByLabel('Last name').fill('Lovelace');
  await page.getByText('Form can’t save your answers right now').waitFor();
  assert.match((await page.locator('#offline').textContent()) ?? '', /npm run check/);
  assert.equal(await page.getByLabel('Last name').inputValue(), 'Lovelace');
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
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
