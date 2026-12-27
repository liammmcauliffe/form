import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { field, startForm } from './harness.js';
import { startPractice } from './practice/server.js';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startPractice>>} */
let practice;
before(async () => {
  [form, practice] = await Promise.all([startForm(), startPractice()]);
});
after(async () => {
  await form?.close();
  await practice?.close();
});

const siteState = async (/** @type {string} */ part) =>
  JSON.parse((await form.page(part).locator('#state').textContent()) ?? '');

test('the Bot can tell that Form is connected', async () => {
  assert.equal((await form.call('form_status')).connected, true);
});

test('opening an application returns every question', async () => {
  const opened = await form.call('open_application', { url: `${practice.url}/greenhouse/Designer` });
  assert.equal(opened.title, 'Designer at Practice Co');
  assert.deepEqual(
    opened.fields.map((/** @type {any} */ f) => [f.label, f.type, f.required, f.value]),
    [
      ['First Name', 'text', true, ''],
      ['Last Name', 'text', true, ''],
      ['Email', 'text', true, ''],
      ['Phone', 'text', false, ''],
      ['Why do you want to work here?', 'long_text', false, ''],
    ],
  );
});

test('answers survive in a page that manages its own state', async () => {
  const opened = await form.call('open_application', { url: `${practice.url}/greenhouse/Engineer` });
  const filled = await form.call('fill_form', {
    tab: opened.tab,
    answers: [
      { field: field(opened, 'First Name').id, value: 'Ada' },
      { field: field(opened, 'Why do you want to work here?').id, value: 'Line one\nLine two' },
      { field: '0-999', value: 'nowhere' },
    ],
  });
  assert.deepEqual(filled.results.map((/** @type {any} */ r) => r.status), ['filled', 'filled', 'not_found']);
  assert.equal(field(filled, 'First Name').value, 'Ada');
  assert.deepEqual(await siteState('greenhouse/Engineer'), { first_name: 'Ada', question_1: 'Line one\nLine two' });
});

test('commands sent to several tabs at once reach the right ones', async () => {
  const names = ['Ann', 'Ben', 'Cai', 'Dee'];
  const opened = await Promise.all(
    names.map((name) => form.call('open_application', { url: `${practice.url}/greenhouse/${name}-job` })),
  );
  await Promise.all(
    opened.map((page, index) =>
      form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'First Name').id, value: names[index] }] }),
    ),
  );
  for (const name of names) assert.deepEqual(await siteState(`${name}-job`), { first_name: name });
});

test('Form refuses tabs it did not open and addresses that are not web pages', async () => {
  await assert.rejects(form.call('read_form', { tab: 999999 }), { code: 'tab_gone' });
  await assert.rejects(form.call('open_application', { url: 'file:///etc/passwd' }), { code: 'bad_url' });
  const page = await form.browser.newPage();
  await page.goto(`${practice.url}/greenhouse/Private`);
  const worker = form.browser.serviceWorkers()[0];
  const id = await worker.evaluate(async () => (await chrome.tabs.query({ url: '*://*/greenhouse/Private' }))[0].id);
  await assert.rejects(form.call('read_form', { tab: id }), { code: 'tab_gone' });
});

test('only this Mac user can open the local connection', () => {
  assert.equal(statSync(form.formHome).mode & 0o777, 0o700);
  assert.equal(statSync(join(form.formHome, 'form.sock')).mode & 0o777, 0o600);
});

test('a job opens even when Chrome has no windows', async () => {
  const worker = form.browser.serviceWorkers()[0];
  await worker.evaluate(async () => {
    for (const { id } of await chrome.windows.getAll()) if (id !== undefined) await chrome.windows.remove(id);
    // Chrome answers before the window has gone, and a tab opened in it now would go with it.
    while ((await chrome.windows.getAll()).length || (await chrome.tabs.query({})).length) await new Promise((resolve) => setTimeout(resolve, 20));
  });
  const opened = await form.call('open_application', { url: `${practice.url}/greenhouse/NoWindow` });
  assert.equal(opened.fields.length, 5);
  assert.equal((await form.call('open_memory')).opened, true);
});

test('Form reconnects after the Bot or Chrome restarts', async () => {
  await form.restartBot();
  assert.equal((await form.call('form_status')).connected, true);
  await form.restartBrowser();
  assert.equal((await form.call('form_status')).connected, true);
  const opened = await form.call('open_application', { url: `${practice.url}/greenhouse/Again` });
  assert.equal(opened.fields.length, 5);
});

test('the Bot is told when Chrome is not connected', async () => {
  await form.browser.close();
  const status = await form.call('form_status');
  assert.equal(status.connected, false);
  assert.match(status.problem, /Chrome/);
});
