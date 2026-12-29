import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startForm } from './harness.js';
import { test } from './parts.js';
import { LOGINS, startSignedIn, STEPS } from './practice/signed-in.js';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startSignedIn>>} */
let practice;

before(async () => {
  [form, practice] = await Promise.all([startForm(), startSignedIn()]);
  await form.call('save_fact', { key: 'email', question: 'Email?', value: 'ada@example.com', source: 'applicant' });
  // One password for every site, so Form can sign in where it never made an account.
  const setup = await form.formPage('memory.html');
  await setup.locator('#sections:not([disabled])').waitFor();
  await setup.getByLabel('One password of my own').check();
  await setup.locator('#shared-password').fill('Practice-only-77');
  await setup.locator('#shared').getByRole('button').click();
  await setup.locator('#shared-state', { hasText: /Saved in (?:Keychain|your keyring|Windows secure storage)/ }).waitFor();
  await setup.close();
});
after(async () => {
  const service = form?.env.FORM_KEYCHAIN_SERVICE;
  await form?.close();
  await practice?.close();
  if (service) while (spawnSync('/usr/bin/security', ['delete-generic-password', '-s', service]).status === 0);
});

const open = (/** @type {string} */ employer, /** @type {string} */ path) => form.call('open_application', { url: practice.at(employer, path) });
const signIn = (/** @type {any} */ page) => form.call('sign_in', { tab: page.tab, mode: 'existing' });
/** An empty list is left out of a reply. */
const kinds = (/** @type {any} */ page) => (page.login ?? []).map((/** @type {any} */ { kind }) => kind);
const statusOf = (/** @type {string} */ employer) =>
  JSON.parse(readFileSync(join(form.formHome, 'logins.json'), 'utf8')).logins.find((/** @type {any} */ { origin }) => origin.includes(`//${employer}.`))?.status;

for (const step of STEPS) {
  test(`an application that still says "Sign In" is not a login: ${step}`, async () => {
    const page = await open(`step-${step}`, `step/${step}`);
    // Where the step has a heading of its own, Form gives that in place of the leftover title.
    assert.equal(page.title, ['question', 'button'].includes(step) ? 'Sign In' : 'My Information');
    assert.deepEqual(kinds(page), []);
    // Going to the header's login would lose the answers.
    const result = await signIn(page);
    assert.equal(result.status, 'no_login_form');
    assert.match(result.message, /carry on/);
    assert.ok(result.form.url.endsWith(`/step/${step}`), result.form.url);
  });

  test(`signing in is not called a failure when the next page still says "Sign In": ${step}`, async () => {
    for (const way of ['', '?redraw', '?first']) {
      const employer = `to-${step}-${way.slice(1)}x`;
      const result = await signIn(await open(employer, `to/${step}${way}`));
      assert.equal(result.status, 'signed_in', `${way} ${result.message}`);
      assert.deepEqual(kinds(result.form), []);
      assert.equal(statusOf(employer), 'confirmed');
    }
  });
}

for (const login of LOGINS) {
  test(`a real login is recognised, whatever its title: ${login}`, async () => {
    assert.deepEqual(kinds(await open('real', `enter/${login}`)), ['existing']);
  });
}

test('a refused password is still reported on a page like these', async () => {
  const result = await signIn(await open('refused', 'to/names?refuse'));
  assert.equal(result.status, 'wrong_password');
  assert.equal(statusOf('refused'), 'refused');
});

test('job alerts and searches are not logins, and their header link still leads to one', async () => {
  for (const path of ['news', 'search']) {
    const page = await open(path, path);
    assert.deepEqual(kinds(page), [], path);
    const { form: next } = await signIn(page);
    assert.ok(next.url.endsWith('/ways'), next.url);
    assert.deepEqual(kinds(next), ['existing']);
  }
});
