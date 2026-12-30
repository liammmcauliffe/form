import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { WebSocket } from 'ws';
import { field, startForm } from './harness.js';
import { test } from './parts.js';
import { adpPage, adpScript, addressPage, codePage, livePage, ownButtonsPage, phonePage, samePage, verifyPage } from './practice/adp.js';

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
    '--headless=new', '--remote-debugging-port=0', '--no-first-run', `--user-data-dir=${join(dirname(form.formHome), 'profile')}`,
    // Keep Playwright's keychain flags. On Linux, Chrome can wait for the desktop keyring before sending even the first localhost request.
    '--password-store=basic', '--use-mock-keychain',
    `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, 'about:blank',
  ], { env: form.env, stdio: 'ignore' });
  const gone = once(chrome, 'exit');
  form.browser = /** @type {any} */ ({ close: async () => { chrome.kill(); await gone; } });
}

/** Runs code in the extension's service worker, without attaching to any tab. @param {string} expression */
async function inExtension(expression) {
  const [port] = (await readFile(join(dirname(form.formHome), 'profile', 'DevToolsActivePort'), 'utf8')).split('\n');
  const targets = /** @type {any[]} */ (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json());
  const worker = targets.find(({ type, url: address }) => type === 'service_worker' && address.startsWith('chrome-extension://'));
  assert.ok(worker, "Form's service worker is running");
  const socket = new WebSocket(worker.webSocketDebuggerUrl);
  await once(socket, 'open');
  const answer = new Promise((resolve, reject) => {
    socket.on('message', (data) => {
      const reply = JSON.parse(String(data));
      if (reply.id === 1) resolve(reply);
    });
    socket.once('close', () => reject(new Error('DevTools closed before replying')));
    socket.once('error', reject);
  });
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `{${expression}}` } }));
  const { error, result } = await answer.finally(() => socket.close());
  assert.equal(error, undefined);
  assert.ok(result);
  assert.equal(result.exceptionDetails, undefined);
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
    if (request.url === '/lone') {
      response.setHeader('content-type', 'text/html');
      return response.end('<!doctype html><title>Apply</title><form><label>First name <input></label><label>Verification code <input></label><label>Why us? <textarea></textarea></label><button>Verify</button></form>');
    }
    response.setHeader('content-type', isScript ? 'text/javascript' : 'text/html');
    // ADP's scripts come from other servers, so they take a moment.
    setTimeout(() => response.end(isScript ? adpScript : request.url === '/code' ? codePage : request.url === '/address' ? addressPage : request.url === '/same' ? samePage : request.url === '/phone' ? phonePage : request.url === '/own' ? ownButtonsPage : request.url?.startsWith('/live-') ? livePage(/** @type {any} */ (request.url.slice(6))) : request.url?.startsWith('/verify-') ? verifyPage(/** @type {any} */ (request.url.slice(8))) : adpPage), isScript ? 400 : 0);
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

test('a page that draws itself in animation frames can be read and filled in a background tab', { group: 'drawing' }, async () => {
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

test('a page that loads before its tab is on the list still draws itself', async () => {
  await open(`${url}/lone`); // Form's part of Chrome is running once this is back.
  await inExtension(`globalThis.save = chrome.storage.session.set;
    chrome.storage.session.set = async (items) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return save.call(chrome.storage.session, items);
    }`);
  try {
    assert.deepEqual(labels(await open(`${url}/job`)), ['Apply', 'Share this job', 'Agree and proceed']);
  } finally {
    await inExtension('chrome.storage.session.set = globalThis.save');
  }
});

test('frames in a background tab can be cancelled, and never come faster than in one in view', { group: 'drawing' }, async () => {
  for (let tries = 0; tries < 60 && !seen.some((report) => report.frames); tries++) await new Promise((resolve) => setTimeout(resolve, 100));
  const report = seen.find((entry) => 'frames' in entry);
  assert.equal(report?.hidden, true, 'the tab really was in the background');
  assert.ok(report.frames > 10, `${report.frames} frames`);
  assert.ok(report.frames <= 60 * report.ms / 1000 + 3, `${report.frames} frames in ${report.ms} ms`);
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
  assert.equal(refused.status, 'refused');
  assert.deepEqual(seen.filter((entry) => 'pressed' in entry), [{ pressed: 'Create account' }]);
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

const next = (/** @type {any} */ result) => (result.form ?? result).buttons.find((/** @type {any} */ { kind }) => kind === 'next')?.id;

for (const kind of ['dialog', 'inline', 'own']) {
  test(`enter_code presses "Verify", and "Continue" then works: ${kind}`, async () => {
    const page = await open(`${url}/verify-${kind}`);
    const wrong = await form.call('enter_code', { tab: page.tab, code: '000000' });
    assert.equal(wrong.status, 'code_rejected', JSON.stringify(wrong));
    const right = await form.call('enter_code', { tab: page.tab, code: '482913' });
    assert.equal(right.status, 'accepted', JSON.stringify(right));
    const after = await form.call('press_button', { tab: page.tab, button: next(right) });
    assert.equal(after.form.fields[0]?.label, 'Job title', JSON.stringify(after));
  });
}

for (const kind of ['dialog', 'inline', 'own']) {
  test(`"Verify" beside an emailed code can be pressed, since it doesn't send the application: ${kind}`, async () => {
    const page = await open(`${url}/verify-${kind}`);
    const label = kind === 'own' ? 'Verification Code' : 'Enter the Verification Code';
    const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, label).id, value: '482913' }] });
    assert.equal(filled.results[0].status, 'filled');
    const verify = filled.form.buttons.find((/** @type {any} */ item) => item.label === 'Verify');
    assert.equal(verify.kind, 'sign_in');
    const verified = await form.call('press_button', { tab: page.tab, button: verify.id });
    assert.equal(verified.status, 'pressed', JSON.stringify(verified));
    const after = await form.call('press_button', { tab: page.tab, button: next(verified) });
    assert.equal(after.form.fields[0]?.label, 'Job title', JSON.stringify(after));
  });
}

const CODE = 'Enter the Verification Code';

test("ADP's own dialog takes the code from enter_code, though its help looks like an error", async () => {
  for (const kind of ['live', 'deaf']) {
    const page = await open(`${url}/live-${kind}`);
    assert.equal(page.login?.[0]?.kind, 'code', JSON.stringify(page));
    assert.equal(field(page, CODE).error, undefined);
    const right = await form.call('enter_code', { tab: page.tab, code: '482913' });
    assert.equal(right.status, 'accepted', kind + JSON.stringify(right));
    const after = await form.call('press_button', { tab: page.tab, button: next(right) });
    assert.equal(after.form.fields[0]?.label, 'Job title', JSON.stringify(after));
  }
});

test('a code filled in with fill_form still counts when "Verify" is pressed by itself', async () => {
  const page = await open(`${url}/live-live`);
  const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, CODE).id, value: '482913' }] });
  assert.equal(filled.results[0].status, 'filled', JSON.stringify(filled.results));
  const verified = await form.call('press_button', { tab: page.tab, button: button(filled, 'Verify') });
  assert.equal(verified.form.login, undefined, JSON.stringify(verified));
});

test('a stale code is refused, sent again with the same digits, and then taken', async () => {
  const page = await open(`${url}/live-stale`);
  for (let tries = 0; tries < 2; tries++) {
    const wrong = await form.call('enter_code', { tab: page.tab, code: '482913' });
    assert.equal(wrong.status, 'code_rejected', JSON.stringify(wrong));
    assert.match(wrong.message, /sends a new code/);
    assert.doesNotMatch(wrong.message, /Applicant/);
    assert.match(field(wrong, CODE).error, /^Incorrect verification code/, "ADP's help doesn't hide what's wrong");
  }
  const resent = await form.call('press_button', { tab: page.tab, button: button(await form.call('read_form', { tab: page.tab }), 'Resend Code') });
  assert.equal(resent.status, 'pressed');
  const right = await form.call('enter_code', { tab: page.tab, code: '482913' });
  assert.equal(right.status, 'accepted', JSON.stringify(right));
});

test('submit_application says to verify the code first', async () => {
  const page = await open(`${url}/verify-inline`);
  await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'Enter the Verification Code').id, value: '482913' }] });
  await assert.rejects(form.call('submit_application', { tab: page.tab }), (/** @type {any} */ error) => error.code === 'no_submit_button' && /press "Verify"/.test(error.message) && /"Continue"/.test(error.message));
});

test('"Verify" stays refused when nothing shows it is only about the code', async () => {
  const page = await open(`${url}/verify-only`);
  assert.equal(page.buttons.find((/** @type {any} */ item) => item.label === 'Verify').kind, 'sign_in', 'the code has a part of the page to itself');
  const lone = await open(`${url}/lone`);
  const verify = lone.buttons.find((/** @type {any} */ item) => item.label === 'Verify');
  assert.equal(verify.kind, 'unknown');
  assert.equal((await form.call('press_button', { tab: lone.tab, button: verify.id })).status, 'refused');
});
