import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { field, startForm } from './harness.js';
import { adpPage, adpScript, addressPage, codePage, ownButtonsPage, phonePage, samePage } from './practice/adp.js';

const extension = fileURLToPath(new URL('../extension', import.meta.url));

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {import('node:http').Server} */
let server;
let url = '';
/** What the page reported about itself. @type {any[]} */
const seen = [];

/**
 * Swaps the harness's browser for one Playwright isn't attached to. Playwright makes every
 * tab think it's in view, so background tabs only behave as they do in Chrome without it.
 */
async function detachBrowser() {
  await form.browser.close();
  const chrome = spawn(chromium.executablePath(), [
    '--headless=new', '--no-first-run', '--use-mock-keychain', `--user-data-dir=${join(dirname(form.formHome), 'profile')}`,
    `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, 'about:blank',
  ], { env: form.env, stdio: 'ignore' });
  const gone = once(chrome, 'exit');
  form.browser = /** @type {any} */ ({ close: async () => { chrome.kill(); await gone; } });
}

/** Opens a page once the new browser has connected to Form. @param {string} address */
async function open(address) {
  for (let tries = 0; ; tries++) {
    try {
      return await form.call('open_application', { url: address });
    } catch (error) {
      if (tries === 20) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

before(async () => {
  server = createServer(async (request, response) => {
    if (request.url === '/seen') {
      let body = '';
      for await (const chunk of request) body += chunk;
      seen.push(JSON.parse(body));
      return response.end();
    }
    const isScript = request.url === '/adp.js';
    response.setHeader('content-type', isScript ? 'text/javascript' : 'text/html');
    // ADP's scripts come from other servers, so they take a moment.
    setTimeout(() => response.end(isScript ? adpScript : request.url === '/code' ? codePage : request.url === '/address' ? addressPage : request.url === '/same' ? samePage : request.url === '/phone' ? phonePage : request.url === '/own' ? ownButtonsPage : adpPage), isScript ? 400 : 0);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  form = await startForm();
  await detachBrowser();
});

after(async () => {
  await form?.close();
  server?.closeAllConnections();
  server?.close();
});

const labels = (/** @type {any} */ result) => (result.form ?? result).buttons.map((/** @type {any} */ button) => button.label);
const button = (/** @type {any} */ result, /** @type {string} */ label) =>
  (result.form ?? result).buttons.find((/** @type {any} */ candidate) => candidate.label === label)?.id;

test('a page that draws itself in animation frames can be read and filled in a background tab', async () => {
  let page = await open(`${url}/job`);
  const { tab } = page;
  assert.deepEqual(labels(page), ['Apply', 'Share this job', 'Agree and proceed']);
  page = await form.call('press_button', { tab, button: button(page, 'Agree and proceed') });
  assert.deepEqual(labels(page), ['Apply', 'Share this job'], 'the page behind the cookie banner is still there');
  page = await form.call('press_button', { tab, button: button(page, 'Apply') });
  const first = field(page, 'First Name');
  const filled = await form.call('fill_form', { tab, answers: [{ field: first.id, value: 'Sam' }] });
  assert.equal(filled.results[0].status, 'filled');
  assert.equal(field(filled, 'First Name').value, 'Sam');
});

test('frames in a background tab can be cancelled, and never come faster than in one in view', async () => {
  for (let tries = 0; tries < 60 && !seen.some((report) => report.frames); tries++) await new Promise((resolve) => setTimeout(resolve, 100));
  const report = seen.find((entry) => 'frames' in entry);
  assert.equal(report?.hidden, true, 'the tab really was in the background');
  assert.ok(report.frames > 10, `${report.frames} frames`);
  assert.ok(report.frames <= 60 * Math.ceil(report.ms / 1000 + 1), `${report.frames} frames in ${report.ms} ms`);
  assert.ok(!seen.some((entry) => entry.cancelled));
});

test('a code can be sent to the email, though the choices are hidden inside the page\'s own elements', async () => {
  const page = await open(`${url}/code`);
  const { tab } = page;
  const where = field(page, 'Where would you like to receive a verification code?');
  assert.deepEqual([where.type, where.options, where.value], ['choice', ['+1-555-010-0000', 'ada@example.com'], '']);
  const filled = await form.call('fill_form', { tab, answers: [{ field: where.id, value: 'ada@example.com' }] });
  assert.equal(filled.results[0].status, 'filled');
  const sent = await form.call('press_button', { tab, button: button(filled, 'Send') });
  assert.equal(sent.status, 'pressed');
  assert.deepEqual(seen.filter((entry) => 'code' in entry), [{ code: 'EMAIL' }]);
  assert.deepEqual(sent.form.login.map((/** @type {any} */ { kind }) => kind), ['code']);
});

test("dropdowns and text boxes inside the page's own elements are read and filled", async () => {
  const page = await open(`${url}/address`);
  assert.deepEqual(page.fields.map((/** @type {any} */ { label, type, required }) => [label, type, required]), [
    ['Zip Code', 'text', true], ['State / Territory', 'choice', true], ['Skills', 'multi_choice', false], ['City', 'text', true],
  ]);
  const state = field(page, 'State / Territory');
  assert.deepEqual(state.options, ['AL - Alabama', 'FL - Florida', 'GA - Georgia']);
  const fill = (/** @type {Record<string, any>} */ values) =>
    form.call('fill_form', { tab: page.tab, answers: Object.entries(values).map(([label, value]) => ({ field: field(page, label).id, value })) });
  const filled = await fill({ 'State / Territory': 'FL - Florida', Skills: ['AL - Alabama', 'GA - Georgia'], City: 'Miami' });
  assert.deepEqual(filled.results.map((/** @type {any} */ { status }) => status), ['filled', 'filled', 'filled']);
  const changed = await fill({ 'State / Territory': 'GA - Georgia', Skills: ['FL - Florida'] });
  assert.deepEqual(['State / Territory', 'Skills', 'City'].map((label) => field(changed, label).value), ['GA - Georgia', ['FL - Florida'], 'Miami']);
  const missed = await fill({ 'State / Territory': 'Narnia' });
  assert.equal(missed.results[0].status, 'no_match');
  assert.equal(field(missed, 'State / Territory').value, 'GA - Georgia');
});

test("buttons and uploads inside the page's own elements are seen and used", async () => {
  const setup = await form.call('open_application', { url: `${url}/own` });
  const { tab } = setup;
  assert.deepEqual(setup.buttons.map((/** @type {any} */ { label, kind, disabled }) => [label, kind, disabled]), [
    ['Create account', 'sign_in', undefined], ['Continue', 'next', true], ['Send application', 'submit', undefined], ['Close', 'other', undefined],
  ]);
  assert.deepEqual(setup.uploads.map((/** @type {any} */ { label, accepts }) => [label, accepts]), [['Resume', '.pdf']]);
  const pressed = await form.call('press_button', { tab, button: button(setup, 'Create account') });
  assert.deepEqual(seen.filter((entry) => 'pressed' in entry), [{ pressed: 'Create account' }]);
  assert.equal(field(setup, 'First name').description, undefined, 'what buttons say is not help for a question');
  const refused = await form.call('press_button', { tab, button: button(pressed, 'Send application') });
  assert.notEqual(refused.status, 'pressed', 'a submit button still goes through submit_application');
});

test('boxes that share a name but answer separate questions are kept apart', async () => {
  const page = await open(`${url}/same`);
  const [, certify, privacy, days] = page.fields;
  assert.deepEqual(page.fields.slice(1).map((/** @type {any} */ { label, options, required }) => [label, options, required]), [
    ['I certify that this application is true and correct.', ['Yes'], true],
    ['I understand my application will be processed in accordance with the privacy notice.', ['Yes'], true],
    ['Which days suit you?', ['Monday', 'Friday'], false],
  ]);
  const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: certify.id, value: 'Yes' }, { field: privacy.id, value: true }, { field: days.id, value: ['Friday'] }] });
  assert.deepEqual(filled.results.map((/** @type {any} */ { status }) => status), ['filled', 'filled', 'filled']);
  assert.deepEqual(filled.form.fields.slice(1).map((/** @type {any} */ { value }) => value), [['Yes'], ['Yes'], ['Friday']]);
});

test('a phone number the page cuts short is typed again as ten digits', async () => {
  const page = await open(`${url}/phone`);
  assert.deepEqual(page.fields.map((/** @type {any} */ { label, required }) => [label, required]), [
    ['Legal First Name', true], ['Phone', true], ['Mobile number', false], ['Certification required', false], ['Are you a former employee?', true],
  ]);
  const [, phone, mobile] = page.fields;
  for (const value of ['+1 312 555 0142', '312-555-0142', '3125550142']) {
    const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: phone.id, value }] });
    assert.equal(filled.results[0].status, 'filled', value);
    assert.equal(field(filled, 'Phone').value, '(312) 555-0142', value);
  }
  const short = await form.call('fill_form', { tab: page.tab, answers: [{ field: mobile.id, value: '+1 312 555 0142' }] });
  assert.equal(short.results[0].status, 'rejected', 'a number with digits missing is never called filled');
});
