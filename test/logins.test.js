import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { employerAfter, loginSite } from '../extension/shared/login-site.js';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deleteData } from '../src/install/data.js';
import { readPassword, removePassword, savePassword } from '../src/store/keychain.js';
import { findPlaces } from '../src/install/places.js';
import { readRules } from '../src/store/passwords.js';
import { startForm } from './harness.js';
import { test, testEveryPart } from './parts.js';
import { startLogins } from './practice/logins.js';

const EMAIL = 'ada@example.com';
const OWN = 'Ünusual "Pass" \\ 42';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startLogins>>} */
let practice;
/** Everything the Bot has been told, to search for passwords. */
let heard = '';

before(async () => {
  [form, practice] = await Promise.all([
    startForm({ chromeArgs: ['--host-resolver-rules=MAP jobs.example.com 127.0.0.1'] }),
    startLogins(),
  ]);
  process.env.FORM_KEYCHAIN_SERVICE = form.env.FORM_KEYCHAIN_SERVICE;
  await call('save_fact', { key: 'email', question: 'Email?', value: EMAIL, source: 'applicant' });
});
after(async () => {
  const service = form?.env.FORM_KEYCHAIN_SERVICE;
  await form?.close();
  await practice?.close();
  if (service) while (spawnSync('/usr/bin/security', ['delete-generic-password', '-s', service]).status === 0);
});

/** @param {string} name @param {any} [args] */
async function call(name, args) {
  try {
    const result = await form.call(name, args);
    heard += JSON.stringify(result);
    return result;
  } catch (/** @type {any} */ error) {
    heard += error.message;
    throw error;
  }
}

const open = (/** @type {string} */ employer, /** @type {string} */ path) => call('open_application', { url: practice.at(employer, path) });
const signIn = (/** @type {any} */ page, /** @type {string} */ mode) => call('sign_in', { tab: page.tab, mode });
const sentTo = (/** @type {string} */ employer) => practice.received.filter(({ host }) => host === `${employer}.localhost`);
const originOf = (/** @type {string} */ employer) => new URL(practice.at(employer, '')).origin;
const saved = (/** @type {string} */ employer) => readPassword(`${originOf(employer)} ${EMAIL}`);
const listed = (/** @type {string} */ employer) =>
  JSON.parse(readFileSync(join(form.formHome, 'logins.json'), 'utf8')).logins.find((/** @type {any} */ login) => login.origin === originOf(employer));

async function memoryPage() {
  const page = await form.formPage('memory.html');
  await page.locator('#sections:not([disabled])').waitFor();
  await page.locator('[name=passwords]:checked').waitFor();
  return page;
}

test('a sign-up form is described without its passwords, and asks for what only the Bot can answer', async () => {
  const page = await open('first', 'join?full');
  assert.deepEqual(page.login.map((/** @type {any} */ { kind, email, saved }) => ({ kind, email, saved })), [{ kind: 'create', email: undefined, saved: false }]);
  assert.deepEqual(page.fields.filter((/** @type {any} */ { type }) => type === 'text').map((/** @type {any} */ { label }) => label), ['Full name', 'Email address']);
  const result = await signIn(page, 'create');
  assert.equal(result.status, 'fields_needed');
  assert.deepEqual(result.missing.map((/** @type {any} */ { label }) => label), ['Full name', 'I agree to the terms']);
  assert.equal(await form.page('first.localhost').locator('#terms').isChecked(), false);
  assert.equal(sentTo('first').length, 0);
});

test('Form creates an account with a random password, then signs in with it later', { group: 'saved passwords' }, async () => {
  const page = await open('acme', 'join?full');
  const [name] = page.fields;
  await call('fill_form', { tab: page.tab, answers: [{ field: name.id, value: 'Ada Lovelace' }] });
  await form.page('acme.localhost').locator('#terms').check();
  const created = await signIn(page, 'create');
  assert.equal(created.status, 'signed_in');
  assert.equal(created.form.title, 'Your application');

  const [account] = sentTo('acme');
  assert.equal(account.email, 'ada@example.com');
  assert.equal(account.password.length, 20);
  for (const kind of [/[A-Z]/, /[a-z]/, /\d/, /[!@#$%*?_-]/]) assert.match(account.password, kind);
  assert.equal(await saved('acme'), account.password);
  assert.equal(listed('acme').status, 'confirmed');

  await form.restartBrowser();
  const later = await open('acme', 'login');
  assert.deepEqual(later.login.map((/** @type {any} */ { kind, saved }) => [kind, saved]), [['existing', true]]);
  assert.equal((await signIn(later, 'existing')).status, 'signed_in');
  assert.deepEqual(sentTo('acme').map(({ path }) => path), ['/api/join', '/login']);
  assert.equal(sentTo('acme')[1].password, account.password);

  const again = await signIn(await open('acme', 'join'), 'create');
  assert.equal(again.status, 'account_exists');
  assert.equal(sentTo('acme').length, 2);
});

test('forms that switch between signing in and signing up work, with a sign-in after creating the account', async () => {
  const result = await signIn(await open('workday', 'switcher'), 'create');
  assert.equal(result.status, 'signed_in');
  assert.deepEqual(sentTo('workday').map(({ path }) => path), ['/api/join', '/api/login']);
  assert.equal(sentTo('workday')[0].password, sentTo('workday')[1].password);
  // A company next door on the same host has nothing to do with it.
  assert.equal((await open('workday2', 'switcher')).login[0].saved, false);
});

test('create can pass through Workday’s email choice before switching to registration', async () => {
  const result = await signIn(await open('choice', 'switcher?choose'), 'create');
  assert.equal(result.status, 'signed_in');
  assert.deepEqual(sentTo('choice').map(({ path }) => path), ['/api/join', '/api/login']);
});

const PRESS = '[data-automation-id=click_filter]';
const waitFor = (/** @type {any} */ page, /** @type {string} */ employer) =>
  call('set_aside', { tab: page.tab, reason: 'sign_in', note: 'Press "Create Account"', employer, job: 'Designer' });
const waiting = async (/** @type {string} */ id) => (await call('list_handoffs')).handoffs.find((/** @type {any} */ handoff) => handoff.id === id);

/** Asks for an account, ticking the consent box the site wants first. @param {any} page */
async function createGuarded(page) {
  const asked = await signIn(page, 'create');
  assert.equal(asked.status, 'fields_needed');
  assert.deepEqual(asked.missing.map((/** @type {any} */ { label }) => label), ['I consent to my information being used for recruiting.']);
  const consent = asked.form.fields.find((/** @type {any} */ { label }) => /^I consent/.test(label));
  assert.equal(consent.required, true);
  assert.equal(consent.privacy, true);
  await call('fill_form', { tab: page.tab, answers: [{ field: consent.id, value: true }] });
  return signIn(page, 'create');
}

test('Form presses a covered button the way a person would, and leaves the trap for robots empty', async () => {
  const page = await open('guarded', 'guarded');
  assert.deepEqual(page.buttons.map((/** @type {any} */ { label }) => label), ['Sign In', 'Create Account', 'Sign In']);
  const site = form.page('guarded.localhost');
  assert.equal((await createGuarded(page)).status, 'signed_in');
  assert.equal(sentTo('guarded').length, 1);
  assert.equal(sentTo('guarded')[0].password, await saved('guarded'));
  assert.equal(await site.locator('#trap').inputValue(), '');
  assert.equal(listed('guarded').status, 'confirmed');
  assert.equal((await signIn(await open('guarded', 'guarded?signin'), 'existing')).status, 'signed_in');
});

test('an account that has to be confirmed by email first is not called signed in, and can be tried again', async () => {
  for (const [employer, confirm] of [['told', 'told'], ['vague', 'vague']]) {
    const page = await open(employer, `guarded?confirm=${confirm}`);
    const result = await createGuarded(page);
    assert.equal(result.status, 'confirm_email', confirm);
    assert.equal(listed(employer).status, 'created');
    assert.equal(result.form.login[0].saved, true);
    const opened = await call('confirm_account', { url: practice.at(employer, 'guarded?signin') });
    assert.equal(opened.status, 'opened');
    assert.equal((await signIn(opened.form, 'existing')).status, 'signed_in');
  }
  const pages = form.browser.pages().length;
  for (const url of [practice.at('t0ld', 'guarded'), 'javascript:alert(1)', 'told']) {
    assert.equal((await call('confirm_account', { url })).status, 'not_opened', url);
  }
  assert.equal(form.browser.pages().length, pages);
});

test('a new account that never lets Form in gets its confirmation again, or a new password', async () => {
  await Promise.all([['locked', 'unconfirmed'], ['reused', 'unconfirmed&reuse'], ['resent', 'unconfirmed&resend']].map(async ([employer, query]) => {
    let page = await open(employer, `locked?${query}`);
    const created = await signIn(page, 'create');
    assert.equal(created.status, 'confirm_email', JSON.stringify(created));
    assert.match(created.message, /mode "recover"/);
    const first = sentTo(employer)[0].password;
    if (employer === 'resent') {
      const resent = await signIn(page, 'recover');
      assert.equal(resent.status, 'email_sent', JSON.stringify(resent));
      assert.match(resent.message, /confirmation email again/);
      assert.equal(sentTo(employer).at(-1)?.path, '/api/resend');
    }
    assert.equal((await signIn(page, 'existing')).status, 'confirm_email');
    const refused = await signIn(page, 'existing');
    assert.equal(refused.status, 'wrong_password');
    assert.match(refused.message, /mode "recover"/);

    const asked = await signIn(page, 'recover');
    assert.equal(asked.status, 'email_sent', JSON.stringify(asked));
    assert.deepEqual([sentTo(employer).at(-1)?.path, sentTo(employer).at(-1)?.email], ['/api/forgot', EMAIL]);
    if (employer === 'resent') return;

    const opened = await call('confirm_account', { url: practice.at(employer, `en-US/passwordreset/abc?${query}`) });
    assert.equal(opened.status, 'opened');
    assert.deepEqual(opened.form.login.map((/** @type {any} */ { kind }) => kind), ['reset']);
    const reset = await signIn(opened.form, 'recover');
    assert.equal(reset.status, 'password_reset', JSON.stringify(reset));
    const last = practice.accounts.get(`${employer}.localhost ${EMAIL}`);
    assert.equal(await saved(employer), last);
    assert.equal(last === first, employer === 'locked', 'a new password is only made when the site refuses the first');

    page = await open(employer, `locked?${query}`);
    assert.equal((await signIn(page, 'existing')).status, 'signed_in');
    const over = await signIn(page, 'recover');
    assert.equal(over.status, 'needs_applicant', 'an account that has worked is never reset');
  }));
});

test('a login refused before Form kept who made it is tried again, then reset by email, without the Applicant', async () => {
  const file = join(form.formHome, 'logins.json');
  const old = async (/** @type {string} */ employer, /** @type {any} */ more = {}) => {
    const { logins } = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { logins: [] };
    mkdirSync(form.formHome, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ logins: [...logins, { origin: originOf(employer), email: EMAIL, kind: 'random', status: 'refused', worked: false, createdAt: '2026-12-28T16:10:48.599Z', ...more }] }));
    await savePassword(`${originOf(employer)} ${EMAIL}`, 'Saved-pass-w0rd-1234', 'Form test');
  };
  await old('target');
  practice.accounts.set(`target.localhost ${EMAIL}`, 'Half-typed-1');
  let page = await open('target', 'locked?reuse');
  const refused = await signIn(page, 'existing');
  assert.equal(refused.status, 'wrong_password', JSON.stringify(refused));
  assert.match(refused.message, /mode "recover"/);
  assert.deepEqual(sentTo('target').map(({ path, password }) => [path, password]), [['/api/login', 'Saved-pass-w0rd-1234']], 'the saved password got its second try');
  assert.equal((await signIn(page, 'existing')).status, 'wrong_password');
  assert.equal(sentTo('target').length, 1, 'and no more, so the account stays open');

  const asked = await signIn(page, 'recover');
  assert.equal(asked.status, 'email_sent', JSON.stringify(asked));
  assert.equal(sentTo('target').at(-1)?.path, '/api/forgot');
  const opened = await call('confirm_account', { url: practice.at('target', 'en-US/passwordreset/abc?reuse') });
  const reset = await signIn(opened.form, 'recover');
  assert.equal(reset.status, 'password_reset', JSON.stringify(reset));
  assert.equal(await saved('target'), practice.accounts.get(`target.localhost ${EMAIL}`));
  page = await open('target', 'locked');
  assert.equal((await signIn(page, 'existing')).status, 'signed_in');
  assert.equal(listed('target').status, 'confirmed');

  // The reset page can be the first thing this version of Form sees.
  await old('target2');
  practice.accounts.set(`target2.localhost ${EMAIL}`, 'Half-typed-1');
  assert.equal((await signIn(await open('target2', 'en-US/passwordreset/abc'), 'recover')).status, 'password_reset');
  // The password that's saved may be right after all.
  await old('target3');
  practice.accounts.set(`target3.localhost ${EMAIL}`, 'Saved-pass-w0rd-1234');
  assert.equal((await signIn(await open('target3', 'locked'), 'existing')).status, 'signed_in');
  // The Applicant's own password, and a login that has worked, are still theirs.
  for (const [employer, more] of /** @type {[string, any][]} */ ([['target4', { kind: 'shared' }], ['target5', { worked: true }], ['target6', { made: false }]])) {
    await old(employer, more);
    assert.equal((await signIn(await open(employer, 'locked'), 'recover')).status, 'needs_applicant', employer);
  }
});

test('Form never resets an account it did not make', async () => {
  practice.accounts.set(`theirs.localhost ${EMAIL}`, 'their own password');
  const page = await open('theirs', 'locked');
  assert.equal((await signIn(page, 'recover')).status, 'no_login_form');
  assert.equal((await signIn(page, 'create')).status, 'account_exists');
  assert.equal((await signIn(page, 'recover')).status, 'no_login_form');
  assert.deepEqual(sentTo('theirs').map(({ path }) => path), ['/api/join']);
});

test('if the site ignores the press, the Applicant presses it and Form carries on', async () => {
  const page = await open('stubborn', 'guarded?stubborn');
  const result = await createGuarded(page);
  assert.equal(result.status, 'press_needed');
  assert.equal(result.button, 'Create Account');
  assert.equal(sentTo('stubborn').length, 0);

  const { id } = await waitFor(page, 'Stubborn');
  assert.equal((await waiting(id)).sign_in_done, false);
  assert.equal(listed('stubborn').status, 'unconfirmed');
  const waited = call('wait_for_applicant');
  await form.page('stubborn.localhost').locator(PRESS).click();
  const { ready } = await waited;
  assert.deepEqual(ready.map((/** @type {any} */ handoff) => [handoff.id, handoff.tab]), [[id, page.tab]]);
  assert.equal(listed('stubborn').status, 'confirmed');
  assert.equal((await call('read_form', { tab: page.tab })).fields[0].label, 'Given name');
  await call('finish_handoff', { id });
  assert.deepEqual(await call('wait_for_applicant'), { ready: [], still_waiting: 0 });
});

test('if the site misses the press while signing in, Form loads the page again and signs in by itself', async () => {
  assert.equal((await createGuarded(await open('missed', 'guarded'))).status, 'signed_in');
  const page = await open('missed', 'guarded?signin&missed');
  assert.equal((await signIn(page, 'existing')).status, 'signed_in');
  assert.deepEqual(sentTo('missed').map(({ path }) => path.split('?')[0]), ['/api/join', '/api/login']);

  // A site that never responds is still handed over, after one more try.
  const stuck = await open('missed', 'guarded?signin&stubborn');
  assert.equal((await signIn(stuck, 'existing')).status, 'press_needed');
  assert.equal(sentTo('missed').length, 2);
});

test('a login that has never worked is not called saved, and one refusal does not block creating it', async () => {
  const page = await open('unproven', 'guarded?stubborn');
  assert.equal((await createGuarded(page)).status, 'press_needed');
  assert.equal((await call('read_form', { tab: page.tab })).login[0].saved, false);

  // The site's answer to the Applicant's press reaches the Bot, without sending it again.
  practice.accounts.set(`unproven.localhost ${EMAIL}`, 'Applicant-made-1');
  const site = form.page('unproven.localhost');
  const { id } = await waitFor(page, 'Unproven');
  await site.locator(PRESS).click();
  await site.getByText('An account with this email already exists.').waitFor();
  assert.equal((await waiting(id)).sign_in_done, true);
  assert.equal((await signIn(page, 'create')).status, 'account_exists');
  assert.equal(sentTo('unproven').length, 1);
  await call('finish_handoff', { id });

  // Signing in uses the link beside the form, not the one in the header.
  const again = await open('unproven', 'guarded');
  assert.equal((await signIn(again, 'existing')).status, 'wrong_password');
  assert.equal((await signIn(again, 'existing')).status, 'needs_applicant');
  practice.accounts.delete(`unproven.localhost ${EMAIL}`);
  assert.equal((await createGuarded(await open('unproven', 'guarded'))).status, 'signed_in');
});

test('a sign-in that asks for the email first works', async () => {
  await signIn(await open('steps', 'join'), 'create');
  const page = await open('steps', 'steps');
  assert.deepEqual(page.login.map((/** @type {any} */ { kind }) => kind), ['existing']);
  assert.equal((await signIn(page, 'existing')).status, 'signed_in');
});

test("a refused random password is made once more to fit the site's rules", async () => {
  const result = await signIn(await open('picky', 'join?rules=short'), 'create');
  assert.equal(result.status, 'signed_in');
  assert.equal(sentTo('picky').length, 2);
  assert.match(sentTo('picky')[1].password, /^[A-Za-z0-9]{12}$/);
  assert.equal(await saved('picky'), sentTo('picky')[1].password);

  assert.equal((await signIn(await open('narrow', 'join?limit=16'), 'create')).status, 'signed_in');
  assert.equal(sentTo('narrow')[0].password.length, 16);
});

test('a password fits a site that says how long it must not be, and SAP refusing one is understood', async () => {
  const page = await open('sap', 'join?rules=sap');
  const result = await signIn(page, 'create');
  assert.equal(result.status, 'signed_in', JSON.stringify(result));
  assert.equal(sentTo('sap').length, 1, 'right the first time');
  assert.equal(sentTo('sap')[0].password.length, 18);

  // With a limit Form can't read, it's told only that the password is invalid.
  const vague = await signIn(await open('sapvague', 'join?rules=sap-vague'), 'create');
  assert.equal(vague.status, 'password_rejected', JSON.stringify(vague));
  assert.equal(listed('sapvague'), undefined, "a refused password isn't kept");
});

test('a saved password the site can never have taken is replaced', async () => {
  const file = join(form.formHome, 'logins.json');
  const { logins } = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { logins: [] };
  mkdirSync(form.formHome, { recursive: true, mode: 0o700 });
  const origin = originOf('sapstuck');
  writeFileSync(file, JSON.stringify({ logins: [...logins, { origin, email: EMAIL, kind: 'random', status: 'unconfirmed', worked: false, createdAt: new Date().toISOString() }] }));
  await savePassword(`${origin} ${EMAIL}`, 'Abcdefgh23456789!@#$', 'Form test');
  assert.equal((await signIn(await open('sapstuck', 'join?rules=sap'), 'create')).status, 'signed_in');
  assert.equal(sentTo('sapstuck').length, 1);
  assert.equal(sentTo('sapstuck')[0].password.length, 18);
});

test('a site that keeps refusing is reported with its rules, and leaves no login behind', async () => {
  const page = await open('never', 'join?rules=never&echo');
  const result = await signIn(page, 'create');
  assert.equal(result.status, 'password_rejected');
  assert.match(result.rules, /Your password is too weak/);
  assert.equal(sentTo('never').length, 2);
  assert.equal(await saved('never'), null);
  assert.equal(listed('never'), undefined);
  // This page repeats the password and turns the box into plain text.
  const { fields } = await call('read_form', { tab: page.tab });
  assert.deepEqual(fields.filter((/** @type {any} */ { type }) => type === 'text').map((/** @type {any} */ { label }) => label), ['Email address']);
  assert.match(heard, /\[password hidden\]/, 'the site showed the password, and the Bot was not told it');
});

test('an account that already exists is reported after one try', async () => {
  practice.accounts.set(`taken.localhost ${EMAIL}`, 'Applicant-made-1');
  const result = await signIn(await open('taken', 'join'), 'create');
  assert.equal(result.status, 'account_exists');
  assert.deepEqual(result.said, ['An account with this email already exists.']);
  assert.equal(sentTo('taken').length, 1);
  assert.equal(await saved('taken'), null);
  assert.equal((await signIn(await open('taken', 'login'), 'existing')).status, 'needs_applicant');
  assert.equal(sentTo('taken').length, 1);
});

test('a wrong password is read again and tried once more, then left alone until the Applicant removes it', async () => {
  await signIn(await open('changed', 'join'), 'create');
  practice.accounts.set(`changed.localhost ${EMAIL}`, 'Something-else-9');
  const page = await open('changed', 'login');
  assert.equal((await signIn(page, 'existing')).status, 'wrong_password');
  assert.equal(sentTo('changed').length, 3);
  assert.equal((await signIn(page, 'existing')).status, 'needs_applicant');
  assert.equal(sentTo('changed').length, 3);

  const setup = await memoryPage();
  const row = setup.locator('.login', { hasText: 'changed.localhost' });
  assert.match((await row.textContent()) ?? '', /The site refused this password/);
  await row.getByRole('button', { name: 'Remove' }).click();
  await row.getByRole('button', { name: 'Delete password' }).click();
  await row.waitFor({ state: 'detached' });
  assert.equal(await saved('changed'), null);
  assert.equal(listed('changed'), undefined);
  await setup.close();
});

test('emailed codes work with a box per character, and a wrong one is reported', async () => {
  const page = await open('codes', 'join?code');
  assert.equal((await signIn(page, 'create')).status, 'code_needed');
  assert.equal(listed('codes').status, 'unconfirmed');
  const wrong = await call('enter_code', { tab: page.tab, code: '111111' });
  assert.equal(wrong.status, 'code_rejected');
  assert.deepEqual(wrong.form.login.map((/** @type {any} */ { kind, boxes }) => [kind, boxes]), [['code', 6]]);
  assert.equal((await call('enter_code', { tab: page.tab, code: '4930' })).status, 'code_rejected');
  assert.equal((await call('enter_code', { tab: page.tab, code: '493 027' })).status, 'accepted');
  assert.equal(listed('codes').status, 'confirmed');
});

test('codes work in boxes that only take a paste, in unlabelled boxes, and in a single box', async () => {
  for (const path of ['code/paste', 'code/plain', 'code/one', 'code/passcode']) {
    const page = await open('codes', path);
    assert.equal(page.login.length, 1, path);
    assert.equal((await call('enter_code', { tab: page.tab, code: '493027' })).status, 'accepted', path);
  }
  assert.equal((await call('enter_code', { tab: (await open('codes', 'login')).tab, code: '493027' })).status, 'no_code_box');
});

test('a code or password on the application itself is filled in without submitting it', async () => {
  const page = await open('greenhouse', 'greenhouse');
  assert.equal((await call('enter_code', { tab: page.tab, code: 'a1B2c3D4' })).status, 'entered');
  const site = form.page('greenhouse.localhost');
  assert.equal(await site.locator('#security-input-7').inputValue(), '4');
  assert.equal(await site.locator('#sent').textContent(), '0');

  const other = await open('apply', 'with-password');
  assert.equal((await signIn(other, 'create')).status, 'unclear');
  assert.equal(await form.page('apply.localhost').locator('#p').inputValue(), await saved('apply'));
  assert.equal(await form.page('apply.localhost').locator('#sent').textContent(), '0');
});

test('a password never leaves the site it belongs to', async () => {
  await signIn(await open('real', 'join'), 'create');
  const theirs = sentTo('real').length;

  // A lookalike address has no login, whatever the page looks like.
  assert.equal((await signIn(await open('rea1', 'login'), 'existing')).status, 'needs_applicant');
  // The real site inside another page, and another site inside the real one.
  for (const [outer, inner] of [['rea1', 'real'], ['real', 'rea1']]) {
    const page = await open(outer, `embed?src=${encodeURIComponent(practice.at(inner, 'login'))}`);
    const result = await signIn(page, 'existing');
    assert.equal(result.status, 'no_login_form');
    assert.equal(result.address, practice.at(inner, 'login'));
  }
  // A page that moves to the lookalike once it has the email.
  const moving = await open('real', `moves?to=${encodeURIComponent(practice.at('rea1', 'login'))}`);
  await assert.rejects(signIn(moving, 'existing'), { code: 'page_changed' });

  assert.equal(sentTo('rea1').length, 0);
  assert.equal(sentTo('real').length, theirs);
  for (const site of form.browser.pages()) {
    for (const frame of site.frames()) {
      if (!frame.url().includes('rea1')) continue;
      for (const box of await frame.locator('[type=password]').all()) assert.equal(await box.inputValue(), '');
    }
  }

  // The same site inside itself is fine.
  const nested = await open('real', `embed?src=${encodeURIComponent(practice.at('real', 'login'))}`);
  assert.equal((await signIn(nested, 'existing')).status, 'signed_in');
});

test('a page without a private connection gets no password', async () => {
  const page = await call('open_application', { url: practice.at('jobs', 'join').replace('jobs.localhost', 'jobs.example.com') });
  assert.equal((await signIn(page, 'create')).status, 'needs_applicant');
  assert.equal(await form.page('jobs.example.com').locator('#password').inputValue(), '');
});

test("the Applicant's own password is asked for once, never shown, and used for new accounts only", { group: 'saved passwords' }, async () => {
  const setup = await memoryPage();
  assert.equal(await setup.getByLabel('A random password for each site').isChecked(), true);
  assert.match((await setup.locator('#passwords').textContent()) ?? '', /If one site leaks it, someone could get into your account on every other site/);
  // Delay the reply to a Memory refresh until the Applicant has started typing a password.
  await setup.evaluate(async () => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    const ready = new Promise((resolve) => {
      chrome.runtime.sendMessage = /** @type {typeof send} */ (async (/** @type {any} */ message) => {
        if (message.method !== 'passwords.read') return send(message);
        chrome.runtime.sendMessage = send;
        const reply = await send(message);
        resolve(undefined);
        await new Promise((release) => document.addEventListener('release-read', release, { once: true }));
        return reply;
      });
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await ready;
  });
  const own = setup.getByLabel('One password of my own');
  await own.check();
  await setup.locator('#shared-password:focus').waitFor();
  await setup.locator('#shared-password').fill('Practice-only-77');
  await setup.evaluate(() => document.dispatchEvent(new Event('release-read')));
  assert.equal(await own.isChecked(), true);
  assert.equal(await setup.locator('#shared button').isVisible(), true);
  assert.equal(await setup.locator('#shared-password').inputValue(), 'Practice-only-77');
  const missing = await signIn(await open('shared1', 'join'), 'create');
  assert.equal(missing.status, 'needs_applicant');
  assert.match(missing.message, /open_memory/);

  const box = setup.locator('#shared-password');
  const save = async (/** @type {string} */ password, /** @type {RegExp} */ answer) => {
    await box.fill(password);
    await setup.locator('#shared').getByRole('button').click();
    await setup.locator('#shared-state', { hasText: answer }).waitFor();
  };
  await save('Short1!', /at least 8 characters/);
  await save('Short12!', /Saved in (?:Keychain|your keyring|Windows secure storage)/);
  assert.equal(await box.inputValue(), '');
  await save(OWN, /Saved in (?:Keychain|your keyring|Windows secure storage)/);
  assert.equal(await box.inputValue(), '');
  assert.equal((await signIn(await open('shared1', 'join'), 'create')).status, 'signed_in');
  assert.equal(sentTo('shared1')[0].password, OWN);

  await save('Another-one-77', /Saved in (?:Keychain|your keyring|Windows secure storage)/);
  assert.equal((await signIn(await open('shared1', 'login'), 'existing')).status, 'signed_in');
  assert.equal(sentTo('shared1')[1].password, OWN);
  await signIn(await open('shared2', 'join'), 'create');
  assert.equal(sentTo('shared2')[0].password, 'Another-one-77');

  await setup.reload();
  await setup.locator('#shared-detail', { hasText: 'One is saved, but can’t be shown' }).waitFor();
  const everything = await setup.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((input) => input.value).join());
  // Asking for an email sends no password.
  const passwords = practice.received.filter(({ path }) => !['/api/forgot', '/api/resend'].includes(path)).map(({ password }) => password);
  assert.ok(passwords.length > 2 && passwords.every(Boolean));
  for (const password of passwords) assert.equal(everything.includes(password), false);
  await setup.close();
});

test('the Bot cannot reach passwords or change how they work', async () => {
  const { tools } = await form.bot.listTools();
  assert.deepEqual(tools.map(({ name }) => name).filter((name) => /pass|login|key/i.test(name)), []);
  const { Link } = await import('../src/mcp/link.js');
  process.env.FORM_HOME = form.formHome;
  const link = new Link();
  for (const method of ['passwords.read', 'passwords.saveShared', 'passwords.remove', 'settings.save', 'internal.login.submit', 'internal.login.look']) {
    await assert.rejects(link.request(method, { password: 'Whatever-123' }), { code: 'not_allowed' }, method);
  }
});

test('Keychain keeps any password exactly, and no command line shows one', async () => {
  for (const password of ['a"b\'c $x', 'back\\slash\\"q"', 'pässwörd€', '6162636465', '0x6162', ' spaces ', '"', '日本語']) {
    await savePassword('odd "one" \\ é', password, 'Form test');
    assert.equal(await readPassword('odd "one" \\ é'), password);
  }
  let commands = '';
  const secret = randomUUID();
  const saving = savePassword('odd "one" \\ é', secret, 'Form test');
  for (let look = 0; look < 5; look++) commands += execFileSync('/bin/ps', ['-axww', '-o', 'args=']).toString();
  await saving;
  assert.equal(commands.includes(secret) || commands.includes(Buffer.from(secret).toString('hex')), false);
  await removePassword('odd "one" \\ é');
  assert.equal(await readPassword('odd "one" \\ é'), null);
});

testEveryPart("no password reached the Bot or a file in Form's folder", () => {
  assert.ok(practice.received.length > 2);
  const files = readdirSync(form.formHome, { recursive: true, encoding: 'utf8' })
    .map((name) => join(form.formHome, name))
    .filter((path) => statSync(path).isFile())
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n');
  assert.match(files, /\.localhost/);
  // Asking for an email sends no password.
  for (const { password } of practice.received.filter(({ path }) => !['/api/forgot', '/api/resend'].includes(path))) {
    assert.notEqual(password, '');
    for (const value of [password, JSON.stringify(password).slice(1, -1)]) {
      assert.equal(heard.includes(value), false);
      assert.equal(files.includes(value), false);
    }
  }
});

test('deleting everything empties Keychain too', { group: 'saved passwords' }, async () => {
  assert.notEqual(await saved('acme'), null);
  assert.notEqual(await readPassword('shared password'), null);
  await deleteData({ ...findPlaces(), formFolder: form.formHome });
  if (process.platform === 'darwin') assert.equal(spawnSync('/usr/bin/security', ['find-generic-password', '-s', form.env.FORM_KEYCHAIN_SERVICE]).status, 44);
  else assert.deepEqual([await saved('acme'), await readPassword('shared password')], [null, null]);
  assert.equal(existsSync(form.formHome), false);
});

test('rules about repeated characters are not taken for a length limit', () => {
  const rules = readRules('At least 8 characters. No more than 2 identical characters in a row.');
  assert.equal(rules.length, 20);
  assert.equal(readRules('Use 8 to 12 characters.').length, 12);
  assert.equal(readRules('', 6).length, 6);
  assert.equal(readRules('Password must not be longer than 18\ncharacters.').length, 18);
  assert.equal(readRules("Your password can't exceed 16 characters.").length, 16);
  assert.equal(readRules('Must not be less than 10 characters.').length, 20);
  assert.equal(readRules('Must be shorter than 16 characters.').length, 15);
});

test("the employer in a job page's address is kept only until the tab goes elsewhere", () => {
  const one = employerAfter(undefined, 'https://recruiting.ultipro.com/ONE1000ONE/JobBoard/1/OpportunityDetail');
  assert.equal(one, 'ONE1000ONE');
  assert.equal(employerAfter(one, 'https://signin-us.ukg.net/u/login?state=opaque'), one);
  assert.equal(employerAfter(one, 'https://recruiting2.ultipro.com/TWO2000TWO/JobBoard/2'), 'TWO2000TWO');
  assert.equal(employerAfter(undefined, 'https://acme.rec.pro.ukg.net/THR3000THR/JobBoard/3'), 'THR3000THR');
  for (const elsewhere of ['https://example.com/', 'https://ultipro.com.example.com/ONE1000ONE/JobBoard', 'http://recruiting.ultipro.com/ONE1000ONE/JobBoard', 'https://recruiting.ultipro.com/', 'about:blank'])
    assert.equal(employerAfter(one, elsewhere), undefined, elsewhere);
});

test('shared recruiting sites keep unrelated employers separate', () => {
  const sap = 'https://career4.successfactors.com/career?company=';
  assert.notEqual(loginSite(sap + 'one'), loginSite(sap + 'two'));
  assert.equal(loginSite(sap + 'one&token=token'), loginSite(sap + 'one'));
  assert.equal(loginSite(sap + 'one&company=two'), null);
  assert.equal(loginSite('https://signin-us.ultipro.com/Login'), null);
  assert.equal(loginSite('https://signin-us.ultipro.com/Login', 'ONE1000ONE'), 'https://signin-us.ultipro.com?employer=ONE1000ONE');
  assert.equal(loginSite('https://example.com/', 'ONE1000ONE'), 'https://example.com');
  assert.equal(loginSite('https://signin-us.ultipro.com/?tenantId=a&tenantId=b', 'ONE1000ONE'), null);
  assert.equal(loginSite('https://signin-us.ukg.net/u/signup?state=opaque'), null);
  assert.notEqual(loginSite('https://signin-us.ukg.net/?tenantId=one'), loginSite('https://signin-us.ukg.net/?tenantId=two'));
  assert.notEqual(loginSite('https://signin-us.ultipro.com/?tenantId=one'), loginSite('https://signin-us.ultipro.com/?tenantId=two'));
  assert.equal(loginSite('https://example.com/?company=test'), 'https://example.com');
});
