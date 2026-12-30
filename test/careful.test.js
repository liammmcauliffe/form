/** Times when Form has to hold back: not send twice, not press too early, not call something done that isn't. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { field, closeServer, listen, startForm } from './harness.js';
import { startLogins } from './practice/logins.js';

const HEAD = '<!doctype html><meta charset="utf-8"><title>Apply</title>';
const QUESTIONS = '<label for="n">First Name</label><input id="n" required><label for="w">Why us?</label><textarea id="w"></textarea>';
const sends = (/** @type {string} */ name, thanks = true) =>
  `<script>document.querySelector('form').onsubmit = (event) => { event.preventDefault(); fetch('/hit/${name}');${thanks ? " document.body.innerHTML = '<h1>Thank you for applying</h1>';" : ''} };</script>`;

/** @type {Record<string, string>} */
const pages = {
  '/steps': `${HEAD}<ol><li>Step 1 of 3 Contact</li><li>Step 2 of 3 Experience</li><li class="active">Step 3 of 3 Finish</li></ol><h2>Finish</h2><form>${QUESTIONS}<button>Continue</button></form>${sends('steps')}`,
  // One long page of questions, or the last of several: nothing here says which.
  '/silent': `${HEAD}<h1>Designer</h1><form>${QUESTIONS}<button>Continue</button></form>${sends('silent')}`,
  // Everything is filled in by the second step. The third only says thanks.
  '/thanks': `${HEAD}<ol><li>Contact</li><li aria-current="step">Experience</li><li>Confirmation</li></ol><form>${QUESTIONS}<button>Next</button></form>${sends('thanks')}`,
  '/listed': `${HEAD}<ol><li aria-current="step">Contact</li><li>Experience</li><li>Review</li></ol><form>${QUESTIONS}<button>Next</button></form>
    <script>document.querySelector('form').onsubmit = (event) => { event.preventDefault(); document.body.innerHTML = '<h1>Experience</h1><label>Years <input></label>'; };</script>`,
  '/document': `${HEAD}<p>Resume preview, page 1 of 2</p><form>${QUESTIONS}<button>Continue</button></form>${sends('document')}`,
  '/unclear': `${HEAD}<form>${QUESTIONS}<button>Submit application</button></form><a target="_blank" href="/own">About us</a>${sends('unclear', false)}`,
  '/boxes': `${HEAD}<form>${QUESTIONS}<div><input type="checkbox" required name="agree" id="a" value="1"><label for="a">I agree to the terms</label></div>
    <div><input type="checkbox" required name="agree" id="b" value="2"><label for="b">I accept the privacy notice</label></div><button>Submit application</button></form>${sends('boxes')}`,
  '/upload': `${HEAD}<form><h3>Resume</h3><div><input type="file" id="r" name="resume"><div id="e" role="alert"></div></div></form>
    <script>document.querySelector('#r').onchange = () => setTimeout(() => { document.querySelector('#e').textContent = 'Your file was not uploaded successfully.'; }, 200);</script>`,
  '/login': `${HEAD}<h1>Sign in</h1><form><label for="e">Email</label><input id="e" type="email">
    <div style="position:absolute;left:-9999px"><label for="h">Email (leave blank)</label><input id="h" name="email2"></div>
    <label for="p">Password</label><input id="p" type="password"><p id="m" role="alert"></p><button>Sign in</button></form>
    <script>document.querySelector('form').onsubmit = (event) => { event.preventDefault(); fetch('/hit/login');
      setTimeout(() => { document.querySelector('#m').textContent = 'Please check your email and password and try again.'; }, 100); };</script>`,
  '/send': `${HEAD}<main><form>${QUESTIONS}<div><p>We may send a verification code to your email.</p><button>Send</button></div></form></main>${sends('send')}`,
  '/own': '<title>About us</title><p>We make things.</p>',
};

/** @type {Record<string, number>} */
const hits = {};
const server = createServer((request, response) => {
  const path = request.url ?? '';
  if (path.startsWith('/hit/')) hits[path.slice(5)] = (hits[path.slice(5)] ?? 0) + 1;
  response.setHeader('content-type', 'text/html');
  response.end(pages[path.split('?')[0]] ?? '');
});

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startLogins>>} */
let practice;
let url = '';
const ask = async (/** @type {string} */ method, /** @type {any} */ params) => {
  const setup = await form.formPage('memory.html');
  await setup.evaluate((message) => chrome.runtime.sendMessage(message), { type: 'form.ask', method, params });
  await setup.close();
};
before(async () => {
  url = await listen(server);
  [form, practice] = await Promise.all([startForm({ autoSubmit: false }), startLogins()]);
  await form.call('save_fact', { key: 'email', question: 'Email?', value: 'ada@example.com', source: 'applicant' });
});
after(async () => {
  const service = /** @type {any} */ (form).env.FORM_KEYCHAIN_SERVICE;
  await form?.close();
  await practice?.close();
  closeServer(server);
  while (service && spawnSync('/usr/bin/security', ['delete-generic-password', '-s', service]).status === 0);
});

const open = (/** @type {string} */ path) => form.call('open_application', { url: url + path });
const answer = (/** @type {any} */ page, /** @type {string} */ label, /** @type {any} */ value) =>
  form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, label).id, value }] });
const close = async (/** @type {any} */ page) => (await form.call('close_tabs', { tabs: [page.tab] })).results[0].status;
const stored = (/** @type {string} */ site) =>
  JSON.parse(readFileSync(join(form.formHome, 'logins.json'), 'utf8')).logins.find((/** @type {any} */ login) => login.origin.includes(site));

test('a last step is not pressed when the page only marks it with a style', async () => {
  const page = await open('/steps');
  const button = page.buttons.find((/** @type {any} */ { label }) => label === 'Continue');
  assert.equal((await form.call('press_button', { tab: page.tab, button: button.id })).status, 'refused');
  assert.equal(hits.steps, undefined);
});

for (const [path, label] of [['silent', 'Continue'], ['thanks', 'Next'], ['document', 'Continue']]) {
  test(`with Auto-submit off, "${label}" is left alone unless the page says more follows (${path})`, async () => {
    const page = await open(`/${path}`);
    const button = page.buttons.find((/** @type {any} */ item) => item.label === label);
    assert.deepEqual([button.kind, button.mayBeLast], ['unknown', true]);
    const pressed = await form.call('press_button', { tab: page.tab, button: button.id });
    assert.equal(pressed.status, 'refused');
    assert.match(pressed.message, /may send the application/);
    assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'rejected', 'a required answer is missing');
    await answer(page, 'First Name', 'Ada');
    const ready = await form.call('submit_application', { tab: page.tab });
    assert.equal(ready.status, 'ready_to_submit');
    assert.match(ready.message, /press it themselves/);
    assert.equal(hits[path], undefined);
  });
}

test('with Auto-submit off, a page that shows more steps still moves on', async () => {
  const page = await open('/listed');
  await answer(page, 'First Name', 'Ada');
  const button = page.buttons.find((/** @type {any} */ { label }) => label === 'Next');
  assert.deepEqual([button.kind, button.mayBeLast], ['next', undefined]);
  const moved = await form.call('press_button', { tab: page.tab, button: button.id });
  assert.equal(moved.status, 'pressed');
  assert.ok(field(moved, 'Years'));
});

test('"Send" still counts as submitting when the page only mentions a code', async () => {
  const page = await open('/send');
  const button = page.buttons.find((/** @type {any} */ { label }) => label === 'Send');
  assert.equal(button.kind, 'submit');
  assert.equal((await form.call('press_button', { tab: page.tab, button: button.id })).status, 'refused');
  assert.equal(hits.send, undefined);
});

test('an application that is ready for the Applicant to submit is not closed', async () => {
  const page = await open('/unclear');
  await answer(page, 'First Name', 'Ada');
  assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'ready_to_submit');
  assert.equal(await close(page), 'kept');
});

test('tabs the Applicant opens from a Form tab are never listed or closed', async () => {
  const page = await open('/unclear?popup');
  const [own] = await Promise.all([form.browser.waitForEvent('page'), form.page('/unclear?popup').locator('a').click()]);
  await own.waitForLoadState();
  await new Promise((resolve) => setTimeout(resolve, 500));
  const { tabs } = await form.call('list_tabs');
  assert.ok(tabs.some((/** @type {any} */ { tab }) => tab === page.tab));
  assert.ok(!tabs.some((/** @type {any} */ tab) => tab.url.endsWith('/own')));
  const tab = await form.browser.serviceWorkers()[0].evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, own.url());
  assert.equal(await close({ tab }), 'not_open');
  assert.equal(own.isClosed(), false);
  await own.close();
});

test('with Auto-submit on, a Continue that may be the last one is marked, and can be pressed', async () => {
  await ask('settings.save', { autoSubmit: true });
  const page = await open('/silent');
  await answer(page, 'First Name', 'Ada');
  const button = page.buttons.find((/** @type {any} */ { label }) => label === 'Continue');
  assert.deepEqual([button.kind, button.mayBeLast], ['next', true]);
  assert.equal((await form.call('press_button', { tab: page.tab, button: button.id })).form.submitted, true);
  assert.equal(hits.silent, 1);
});

test('with Auto-submit on, an unclear application keeps its tab, so it is never sent twice', async () => {
  await ask('settings.save', { autoSubmit: true });
  const page = await open('/unclear');
  await answer(page, 'First Name', 'Ada');
  assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'unclear');
  assert.equal(await close(page), 'kept');
  assert.equal(hits.unclear, 1);
});

test('boxes that share a name but are required separately all count', async () => {
  await ask('settings.save', { autoSubmit: true });
  const page = await open('/boxes');
  await answer(page, 'First Name', 'Ada');
  await form.page('/boxes').locator('#a').check();
  assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'rejected');
  await form.page('/boxes').locator('#b').check();
  assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'submitted');
  assert.equal(hits.boxes, 1);
});

test('"not uploaded successfully" is not a success', async () => {
  const setup = await form.formPage('memory.html');
  await setup.locator('input[type=file]').first().setInputFiles({ name: 'Ada_Resume.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Ada') });
  await setup.getByText('Ada_Resume.pdf').first().waitFor();
  await setup.close();
  const page = await open('/upload');
  assert.equal((await form.call('attach_resume', { tab: page.tab, field: page.uploads[0].id })).status, 'rejected');
});

test('marketing consent is not asked for, and a login only counts once the application stays', async () => {
  const page = await form.call('open_application', { url: practice.at('early', 'guarded?stubborn&confirm=vague') });
  const signIn = (/** @type {string} */ mode) => form.call('sign_in', { tab: page.tab, mode });
  const first = await signIn('create');
  assert.equal(first.status, 'fields_needed');
  const consent = first.form.fields.find((/** @type {any} */ { label }) => /^I consent/.test(label));
  await form.call('fill_form', { tab: page.tab, answers: [{ field: consent.id, value: true }] });
  assert.equal((await signIn('create')).status, 'press_needed');
  await form.call('set_aside', { tab: page.tab, reason: 'sign_in', note: 'Press it', employer: 'Early', job: 'Designer' });
  const waited = form.call('wait_for_applicant');
  await form.page('early.localhost').locator('[data-automation-id=click_filter]').click();
  assert.equal((await waited).ready.length, 1);
  assert.deepEqual([stored('early').status, stored('early').worked], ['created', false]);
  assert.equal((await form.call('read_form', { tab: page.tab })).login[0].saved, true);

  // The account is new, so the first refusal is probably about its email. The next one isn't.
  const { tab } = await form.call('open_application', { url: practice.at('early', 'guarded?confirm=vague&signin') });
  const again = () => form.call('sign_in', { tab, mode: 'existing' });
  assert.equal((await again()).status, 'confirm_email');
  assert.equal((await again()).status, 'wrong_password');
  // The password isn't tried a third time. Form made this account, so it can still ask for a new one.
  const last = await again();
  assert.equal(last.status, 'wrong_password');
  assert.match(last.message, /won't try it again.*mode "recover"/);
});

test('"check your email and password" is a wrong password, sent once more and then never again, and hidden boxes stay empty', async () => {
  await ask('passwords.saveShared', { password: 'Abcdefgh123!x' });
  await ask('settings.save', { passwords: 'shared' });
  const page = await open('/login');
  const signIn = () => form.call('sign_in', { tab: page.tab, mode: 'existing' });
  assert.equal((await signIn()).status, 'wrong_password');
  assert.equal((await signIn()).status, 'needs_applicant');
  assert.equal(hits.login, 2);
  assert.equal(await form.page('/login').locator('#h').inputValue(), '');
});
