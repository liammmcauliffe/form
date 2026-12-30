import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'form-codes-'));
process.env.FORM_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));
writeFileSync(join(home, 'settings.json'), JSON.stringify({ autoSubmit: true, readEmail: true }));
const { hostMethods } = await import('../src/host/methods/index.js');

/** @param {number} tab */
const url = (tab) => tab === 3 ? 'https://careers.example.org/jobs/3' : `https://job-boards.greenhouse.io/firm${tab}/jobs/${tab}`;
/** @param {string} id @param {number} at @param {string} [code] */
const mail = (id, at, code = '') => `<entry><title>Security code</title><summary>${code && 'Your code is ' + code}</summary>
<link href="https://mail.google.com/?message_id=${id}"/><issued>${new Date(at).toISOString()}</issued>
<email>no-reply@us.greenhouse-mail.io</email></entry>`;

function practice() {
  let feed = mail('a1', Date.now() - 5000, '111111');
  let presses = 0;
  let opened = 0;
  let result = 'accepted';
  /** @param {string} method @param {any} params */
  async function extension(method, { tab } = /** @type {any} */ ({})) {
    switch (method) {
      case 'tabs.list': return { tabs: [1, 2, 3].map(tab => ({ tab, url: url(tab) })) };
      case 'internal.submit': presses++; return { status: 'code_needed' };
      case 'internal.email.list': return { page: url(tab), askedAt: Date.now(), inbox: { feed, account: 0 } };
      case 'internal.email.open': opened++; return { text: 'Your code is 222222', links: [] };
      case 'internal.login.code': return { result, said: [] };
      case 'internal.login.resendCode': return { result: 'pressed', at: Date.now() };
      case 'form.read': return {};
      default: throw new Error(method);
    }
  }
  /** @param {string} method @param {number} tab */
  const call = (method, tab) => hostMethods[method]({ tab, code: '222222' }, { extension, from: 'bot' });
  return {
    call,
    respond: (/** @type {string} */ next) => { result = next; },
    inbox: (/** @type {string} */ messages) => { feed = messages; },
    presses: () => presses,
    opened: () => opened,
  };
}

test('two jobs sharing a sender wait for their own mail, even when the digits repeat', async () => {
  const { call, inbox, presses, opened } = practice();
  const [first, second] = await Promise.all([1, 2].map(tab => call('application.submit', tab)));
  assert.equal(first.status, 'code_needed');
  assert.equal(second.status, 'wait_turn');
  assert.equal(presses(), 1);
  assert.equal((await call('application.submit', 3)).status, 'code_needed');
  await call('login.enterCode', 3);
  for (let i = 0; i < 3; i++) {
    const missing = await call('email.check', 1);
    assert.equal(missing.status, 'nothing_yet');
    assert.doesNotMatch(JSON.stringify(missing), /111111|greenhouse/);
  }
  const received = mail('a2', Date.now());
  inbox(received);
  assert.equal((await call('email.check', 2)).status, 'nothing_yet');
  assert.equal(opened(), 0);
  assert.equal((await call('email.check', 1)).code, '222222');
  assert.equal((await call('email.check', 1)).code, '222222');
  await call('login.enterCode', 1);
  assert.equal((await call('application.submit', 2)).status, 'code_needed');
  assert.equal((await call('email.check', 2)).status, 'nothing_yet');
  inbox(received + mail('a3', Date.now(), '222222'));
  assert.equal((await call('email.check', 2)).code, '222222');
  await call('login.enterCode', 2);
});

test('two plausible messages stay private, even after one disappears, until a fresh one arrives', async () => {
  const { call, inbox } = practice();
  await call('application.submit', 1);
  const at = Date.now();
  const first = mail('c1', at, '333333');
  inbox(first + mail('c2', at, '444444'));
  const collision = await call('email.check', 1);
  assert.equal(collision.status, 'nothing_yet');
  assert.doesNotMatch(JSON.stringify(collision), /333333|444444|greenhouse/);
  inbox(first);
  assert.equal((await call('email.check', 1)).status, 'nothing_yet');
  inbox(first + mail('c3', at, '222222'));
  assert.equal((await call('email.check', 1)).code, '222222');
  await call('login.enterCode', 1);
});

test('missing mail holds the sender for at most the lifetime of a code', async (t) => {
  const { call, inbox } = practice();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await call('application.submit', 1);
  assert.equal((await call('application.submit', 2)).status, 'wait_turn');
  now += 21 * 60_000;
  assert.equal((await call('application.submit', 2)).status, 'code_needed');
  inbox(mail('d1', Date.now(), '222222'));
  assert.equal((await call('email.check', 2)).code, '222222');
  await call('login.enterCode', 2);
});

test('a resend keeps the turn and rules out earlier mail, including different digits', async (t) => {
  const { call, inbox, respond } = practice();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await call('application.submit', 1);
  const previous = mail('e1', now, '222222');
  inbox(previous);
  assert.equal((await call('email.check', 1)).code, '222222');
  now += 5000;
  respond('site_error');
  assert.equal((await call('login.enterCode', 1)).status, 'code_resent');
  assert.equal((await call('application.submit', 2)).status, 'wait_turn');
  inbox(previous + mail('e2', now - 2000, '333333'));
  assert.equal((await call('email.check', 1)).status, 'nothing_yet');
  inbox(previous + mail('e3', Math.floor(now / 1000) * 1000, '222222'));
  assert.equal((await call('email.check', 1)).code, '222222');
  respond('accepted');
  await call('login.enterCode', 1);
});

test('a code found in a receipt is checked again when the Bot comes back', async () => {
  const { call, inbox, opened } = practice();
  for (const tab of [2, 1]) {
    inbox(mail('f' + tab, Date.now() - 180_000).replace('Security code', 'Thank you for applying to Acme'));
    const first = await call('email.check', 1);
    assert.match(first.message, /still reading/);
    assert.equal(opened(), tab === 2 ? 1 : 2);
    inbox('');
    // Another job takes the turn, or this job requests a newer code.
    assert.equal((await call('application.submit', tab)).status, 'code_needed');
    const next = await call('email.check', 1);
    assert.equal(next.status, 'nothing_yet');
    assert.doesNotMatch(JSON.stringify(next), /222222/);
    await call('login.enterCode', tab);
  }
});
