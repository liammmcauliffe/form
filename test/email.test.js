import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findCode, isFromSite, messagesFor, readFeed, realLink } from '../src/host/email.js';
import { startForm } from './harness.js';

const entry = (/** @type {{id: string, from: string, subject: string, text?: string, minutes?: number}} */ { id, from, subject, text = '', minutes = 1 }) => `<entry>
<title>${subject}</title><summary>${text}</summary>
<link rel="alternate" href="https://mail.google.com/mail/u/1?account_id=ada@gmail.com&amp;message_id=${id}&amp;view=conv&amp;extsrc=atom" type="text/html"/>
<issued>${new Date(Date.now() - minutes * 60_000).toISOString()}</issued><author><name>Someone</name><email>${from}</email></author></entry>`;
const feedOf = (/** @type {string} */ owner, /** @type {string[]} */ entries) =>
  `<?xml version="1.0"?><feed version="0.3"><title>Gmail - Inbox for ${owner}</title><tagline>New messages</tagline>${entries.join('')}</feed>`;

/** @type {string[]} */
let inbox = [];
/** @type {string[]} */
const opened = [];
/** @type {Record<string, string>} */
const bodies = {};
let signedIn = true;

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {import('node:https').Server} */
let server;
const dir = mkdtempSync(join(tmpdir(), 'form-gmail-'));

before(async () => {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=practice', '-keyout', join(dir, 'key'), '-out', join(dir, 'cert')], { stdio: 'ignore' });
  server = createServer({ key: readFileSync(join(dir, 'key')), cert: readFileSync(join(dir, 'cert')) }, (request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'https://x');
    if (request.headers.host?.startsWith('job-boards.greenhouse.io')) {
      response.setHeader('content-type', 'text/html');
      return response.end('<title>Designer at Acme</title><form><label>Security code <input name="code"></label></form>');
    }
    const feed = /^\/mail\/u\/(\d)\/feed\/atom$/.exec(pathname);
    if (feed) {
      if (!signedIn || Number(feed[1]) > 1) {
        response.writeHead(401, { 'www-authenticate': 'BASIC realm="New mail feed"' });
        return response.end();
      }
      return response.end(feed[1] === '0' ? feedOf('someone.else@gmail.com', [entry({ id: 'aa', from: 'no-reply@greenhouse.io', subject: 'code: 999999' })]) : feedOf('ada@gmail.com', inbox));
    }
    response.setHeader('content-type', 'text/html');
    // Gmail draws the message after the page has loaded, from the part of the address after the #.
    return response.end(`<div id="mail"></div><script>
      const bodies = ${JSON.stringify(bodies)}, id = location.hash.split('/')[1];
      setTimeout(() => { document.querySelector('#mail').innerHTML = '<div data-legacy-message-id="' + id + '"><div class="a3s">' + bodies[id] + '</div></div>'; }, 600);
      fetch('/opened/' + id);
    </script>`);
  });
  server.on('request', (request) => { if (request.url?.startsWith('/opened/')) opened.push(request.url.slice(8)); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  form = await startForm({
    chromeArgs: [`--host-resolver-rules=MAP mail.google.com:443 127.0.0.1:${port},MAP job-boards.greenhouse.io:443 127.0.0.1:${port}`, '--ignore-certificate-errors'],
  });
  await form.call('save_fact', { key: 'email', question: 'Email?', value: 'a.da+jobs@gmail.com', source: 'applicant' });
});
after(async () => {
  await form?.close();
  server?.closeAllConnections();
  server?.close();
  rmSync(dir, { recursive: true, force: true });
});

test('Form looks in Gmail only once the Applicant turns that on, and stops when they turn it off', async () => {
  assert.equal((await form.call('form_status')).readEmail, false);
  assert.equal((await form.call('check_email')).status, 'turned_off');

  const page = await form.formPage('memory.html');
  const box = page.locator('#read-email:not([disabled])');
  assert.equal(await box.isChecked(), false);
  await box.check();
  await page.locator('#read-email-state', { hasText: 'Saved' }).waitFor();
  assert.equal((await form.call('check_email')).status, 'ready');
  await box.uncheck();
  await page.locator('#read-email-state', { hasText: 'Saved' }).waitFor();
  assert.equal((await form.call('form_status')).readEmail, false);
  assert.equal((await form.call('check_email')).status, 'turned_off');
  await box.check();
  await page.locator('#read-email-state', { hasText: 'Saved' }).waitFor();
  await page.close();
  assert.equal((await form.call('form_status')).readEmail, true);
  assert.equal((await form.call('check_email')).status, 'ready');
});

test('a code is found in the right account, and other mail is never mentioned', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/acme/jobs/1' });
  inbox = [
    entry({ id: 'b1', from: 'alerts@bank.com', subject: 'Your code is 111111', minutes: 0 }),
    entry({ id: 'b2', from: 'no-reply@us.greenhouse-mail.io', subject: 'Security code for your application to Acme', text: 'Hi Ada, your code is', minutes: 30 }),
  ];
  const nothing = await form.call('check_email', { tab });
  assert.equal(nothing.status, 'nothing_yet');
  assert.doesNotMatch(JSON.stringify(nothing), /111111|bank/);

  inbox.push(entry({ id: 'b3', from: 'no-reply@us.greenhouse-mail.io', subject: 'Security code for your application', text: 'Paste this code into the field on your application: aBcD1xYz After' }));
  const found = await form.call('check_email', { tab });
  assert.equal(found.status, 'code');
  assert.equal(found.code, 'aBcD1xYz');
  assert.deepEqual(opened, [], "it didn't need to open anything");
});

test('a message that is cut short is opened, read and closed, and only links to known sites are given', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/acme/jobs/2' });
  bodies.c1 = '<p>Thanks.</p><p>Your verification code is:</p><p><b>482913</b></p>';
  inbox = [entry({ id: 'c1', from: 'jobs@acme.com', subject: 'Finish your application', text: 'Thanks for' })];
  assert.equal((await form.call('check_email', { tab })).code, '482913');
  assert.deepEqual(opened, ['c1']);
  assert.equal(form.browser.pages().some((page) => page.url().includes('mail.google.com')), false);

  bodies.c2 = '<a href="https://evil.example/verify">Verify</a> <a href="https://www.google.com/url?q=https%3A%2F%2Facme.myworkdayjobs.com%2Fverify%3Ftoken%3D1">Verify your account</a>';
  inbox = [entry({ id: 'c2', from: 'acme@myworkday.com', subject: 'Verify your account' })];
  assert.equal((await form.call('check_email', { tab })).status, 'nothing_yet', 'Form has no account there');
  writeFileSync(join(form.formHome, 'logins.json'), JSON.stringify({ logins: [{ origin: 'https://acme.myworkdayjobs.com', email: 'ada@gmail.com', kind: 'random', status: 'created' }] }));
  const link = await form.call('check_email', { tab });
  assert.equal(link.status, 'link');
  assert.equal(link.url, 'https://acme.myworkdayjobs.com/verify?token=1');
});

test('an unreadable replacement code prevents returning an older one', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/acme/jobs/1' });
  bodies.c3 = '<p>See the attached image</p>';
  inbox = [
    entry({ id: 'c3', from: 'jobs@acme.com', subject: 'Confirm your identity' }),
    entry({ id: 'c4', from: 'jobs@acme.com', subject: 'Your code is 123456', minutes: 2 }),
  ];
  assert.equal((await form.call('check_email', { tab })).status, 'nothing_yet');
});

test('Form says when Gmail is signed out', async () => {
  signedIn = false;
  assert.equal((await form.call('check_email')).status, 'not_signed_in');
  signedIn = true;
});

test("Form's tools work as commands, before the agent's app has loaded them", () => {
  const run = (/** @type {string[]} */ args, input = '') => {
    const result = spawnSync(process.execPath, ['bin/form.js', ...args], { env: form.env, encoding: 'utf8', input, timeout: 30_000 });
    return { ...result, said: result.stdout + result.stderr };
  };
  assert.equal(JSON.parse(run(['call', 'form_status']).stdout).connected, true);
  const saved = run(['call', 'save_fact', '-'], JSON.stringify({ key: 'city', question: 'City?', value: 'Zürich', source: 'applicant' }));
  assert.equal(saved.status, 0, saved.said);
  assert.match(run(['call', 'get_memory']).stdout, /Zürich/);
  assert.match(run(['tools']).stdout, /^save_resume: /m);
  assert.match(run(['tools', 'save_fact']).stdout, /"properties"/);
  const wrong = run(['call', 'save_fact', '{"key": 1}']);
  assert.equal(wrong.status, 1);
  assert.match(wrong.said, /key/);
  assert.match(run(['call', 'nope']).said, /no "nope" tool/);
  assert.match(run(['call', 'form_status', '{']).said, /has to be JSON/);
  const gone = run(['call', 'read_form', '{"tab": 999999}']);
  assert.equal(gone.status, 1);
  assert.equal(JSON.parse(gone.stdout).error, 'tab_gone');
});

test('codes, senders and links are recognised', () => {
  for (const [text, code] of [
    ['Your verification code is 123456.', '123456'], ['Use code: ABCDEF to continue', 'ABCDEF'], ['482913 is your Acme verification code', '482913'],
    ['Enter the code below to verify. 7731 expires soon', '7731'], ['Your one-time password is 55512', '55512'],
    ['Please read our code of conduct: thanks for applying', undefined], ['Thanks for applying to Acme', undefined],
  ]) assert.equal(findCode(/** @type {string} */ (text)), code, text);

  const from = (/** @type {string} */ address) => /** @type {any} */ ({ from: address });
  assert.equal(isFromSite(from('no-reply@mail.acme.co.uk'), 'https://jobs.acme.co.uk/1'), true);
  assert.equal(isFromSite(from('x@other.co.uk'), 'https://jobs.acme.co.uk/1'), false);
  assert.equal(isFromSite(from('x@acme.com'), 'https://jobs.lever.co/acme/1'), true);
  assert.equal(isFromSite(from('x@google.com'), 'https://jobs.lever.co/acme/1'), false);
  assert.equal(isFromSite(from('x@notgreenhouse.io'), 'https://acme.com'), false);

  const shared = 'https://wd5.myworkdaysite.com/recruiting/wab/External/job/1';
  assert.equal(isFromSite(from('wab@myworkday.com'), shared), true);
  assert.equal(isFromSite(from('moog@myworkday.com'), shared), false);
  assert.equal(isFromSite(from('moog@myworkday.com'), 'https://pulte.wd1.myworkdayjobs.com/job/1'), false);
  assert.equal(isFromSite(from('moog@myworkday.com'), 'https://moog.wd1.myworkdayjobs.com/job/1'), true);
  assert.equal(isFromSite(from('moog@myworkday.com'), 'https://bdo.fa.oraclecloud.com/sites/CX/job/2/apply/email'), false);
  assert.equal(isFromSite(from('alerts@adp.com'), 'https://boards.greenhouse.io/one'), false);
  assert.equal(findCode('Confirm your identity. Enter the following number: 023412.'), '023412');
  const [message] = readFeed(feedOf('a@b.c', [entry({ id: 'f0', from: 'A@B.com', subject: 'Tom &amp; Jo&#39;s', minutes: 0 })]));
  assert.deepEqual([message.id, message.from, message.subject], ['f0', 'a@b.com', "Tom & Jo's"]);
  assert.equal(messagesFor([message], 'https://b.com').length, 1);
  assert.equal(realLink('https://acme.com/verify'), 'https://acme.com/verify');
});
