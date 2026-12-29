/** What Form does when ADP's own server is slow, fails or has had enough, while it checks an emailed code. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';
import { donePage, serverPage } from './practice/adp.js';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {import('node:http').Server} */
let server;
let url = '';
/** What the page's server was sent. @type {any[]} */
const seen = [];

/** A code that leads to a page which draws its questions a while after it has loaded. */
const LATE_CODE = `<!doctype html><title>Verify</title><h1>Check your email</h1><p>We sent a verification code to ada@example.com.</p>
<label for=otp>Verification code</label><input id=otp autocomplete=one-time-code><button type=button onclick="location.href='/late-form'">Verify</button>`;
const LATE_FORM = `<!doctype html><title>Job</title><h1>Your application</h1><form id=f></form>
<script>setTimeout(() => { f.innerHTML = '<label for=t>Job title</label><input id=t><button>Submit application</button>'; }, 1500)</script>`;

before(async () => {
  server = createServer(async (request, response) => {
    if (request.url === '/seen') {
      let body = '';
      for await (const chunk of request) body += chunk;
      seen.push(JSON.parse(body));
      return response.end();
    }
    response.setHeader('content-type', 'text/html');
    if (request.url === '/late-code') return response.end(LATE_CODE);
    if (request.url === '/late-form') return response.end(LATE_FORM);
    response.end(request.url === '/server-done' ? donePage : serverPage(/** @type {any} */ (request.url?.slice('/server-'.length))));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  form = await startForm();
});

after(async () => {
  await form?.close();
  server?.closeAllConnections();
  server?.close();
});

const CODE = '482913';
const count = (/** @type {string} */ kind, /** @type {string} */ what) => seen.filter((entry) => entry.kind === kind && what in entry).length;
const open = async (/** @type {string} */ kind) => {
  const page = await form.call('open_application', { url: `${url}/server-${kind}` });
  assert.equal(page.login?.[0]?.kind, 'code', JSON.stringify(page));
  return page.tab;
};
/** "Continue" goes on to the next step. @param {number} tab @param {any} result */
const goesOn = async (tab, result) => {
  assert.equal(result.status, 'accepted', JSON.stringify(result));
  const button = result.form.buttons.find((/** @type {any} */ { label }) => label === 'Continue').id;
  assert.ok(field(await form.call('press_button', { tab, button }), 'Job title'));
};

test('after a system error, Form has a new code sent, and the same digits then work', async () => {
  const tab = await open('broken');
  const failed = await form.call('enter_code', { tab, code: CODE });
  assert.equal(failed.status, 'code_resent', JSON.stringify(failed));
  assert.deepEqual(failed.said, ['Unexpected system error has occurred. Please try again.']);
  assert.match(failed.message, /call enter_code/);
  assert.equal(count('broken', 'verified'), 1, 'a code that failed is not sent again');
  assert.equal(count('broken', 'sent'), 1, 'it waited for the countdown and pressed "Resend Code" once');
  await goesOn(tab, await form.call('enter_code', { tab, code: CODE }));
});

test('a server that takes its time gets the code only once', async () => {
  const tab = await open('slow');
  await goesOn(tab, await form.call('enter_code', { tab, code: CODE }));
  assert.equal(count('slow', 'verified'), 1);
});

test('Form stops asking for codes when new ones fail too', async () => {
  const tab = await open('down');
  for (const status of ['code_resent', 'code_resent', 'site_error']) {
    const failed = await form.call('enter_code', { tab, code: CODE });
    assert.equal(failed.status, status, JSON.stringify(failed));
  }
  assert.deepEqual([count('down', 'verified'), count('down', 'sent')], [3, 2]);
});

test('a locked email address is not taken for an accepted code', async () => {
  const tab = await open('locked');
  const locked = await form.call('enter_code', { tab, code: CODE });
  assert.equal(locked.status, 'code_locked', JSON.stringify(locked));
  assert.match(locked.message, /15 minutes/);
});

test('after a code, questions that the next page draws late are waited for', async () => {
  const { tab } = await form.call('open_application', { url: `${url}/late-code` });
  const result = await form.call('enter_code', { tab, code: CODE });
  assert.equal(result.status, 'accepted', JSON.stringify(result));
  assert.ok(field(result, 'Job title'));
});
