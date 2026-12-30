import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findCode, findReceipt, isFromSite, isOnlyReceipt, isReceipt, messagesFor, readFeed, realLink } from '../src/host/email.js';
import { eventually, startForm } from './harness.js';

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
      // A site that takes the application, says nothing and goes back to its jobs.
      if (pathname.startsWith('/search')) return response.end('<title>Jobs</title><h1>Open jobs</h1><a href="/acme/jobs/1">Designer</a>');
      if (pathname.startsWith('/silent')) return response.end(`<title>Designer</title><form onsubmit="event.preventDefault(); location.href = '/search'"><label>Name <input value="Ada"></label><button>Submit application</button></form>`);
      if (pathname.startsWith('/delayed')) return response.end(`<title>Designer</title><form onsubmit="event.preventDefault(); document.getElementById('box').hidden = false">
        <label>Name <input value="Ada"></label><label hidden id="box">Enter the security code we emailed you <input name="code"></label><button>Submit application</button></form>`);
      if (pathname.startsWith('/refusing')) return response.end('<title>Verify</title><h1>Check your email</h1><form onsubmit="event.preventDefault(); said.textContent = `That code is incorrect.`"><label>Verification code <input name="code"></label><p id=said role=alert></p><button>Verify</button></form>');
      if (pathname.startsWith('/failing')) return response.end('<title>Verify</title><h1>Check your email</h1><form onsubmit="event.preventDefault(); said.textContent = `Unexpected system error has occurred. Please try again.`"><label>Verification code <input name="code"></label><p id=said role=alert></p><button>Verify</button><button type=button onclick="said.textContent = ``; this.form.code.value = ``">Resend Code</button></form>');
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
    autoSubmit: true,
    chromeArgs: [`--host-resolver-rules=MAP mail.google.com:443 127.0.0.1:${port},MAP job-boards.greenhouse.io:443 127.0.0.1:${port}`, '--ignore-certificate-errors'],
  });
  const settings = await form.formPage('memory.html');
  await settings.locator('#read-email:not([disabled])').check();
  await settings.locator('#read-email-state', { hasText: 'Saved' }).waitFor();
  await settings.close();
  await form.call('save_fact', { key: 'email', question: 'Email?', value: 'a.da+jobs@gmail.com', source: 'applicant' });
});
after(async () => {
  await form?.close();
  server?.closeAllConnections();
  server?.close();
  rmSync(dir, { recursive: true, force: true });
});

test('Form looks in Gmail only once the Applicant turns that on, and stops when they turn it off', async (t) => {
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  const form = await startForm({ chromeArgs: [`--host-resolver-rules=MAP mail.google.com:443 127.0.0.1:${port}`, '--ignore-certificate-errors'] });
  t.after(() => form.close());
  await form.call('save_fact', { key: 'email', question: 'Email?', value: 'ada@gmail.com', source: 'applicant' });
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

test('a code the site refused is not given again, unless a newer email repeats it', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/refusing/jobs/1' });
  const code = (/** @type {string} */ id, /** @type {number} */ minutes) => entry({ id, from: 'no-reply@us.greenhouse-mail.io', subject: 'Your verification code is 482913', minutes });
  inbox = [code('ab1', 1)];
  assert.equal((await form.call('check_email', { tab })).code, '482913');
  assert.equal((await form.call('enter_code', { tab, code: '482913' })).status, 'code_rejected');
  const old = await form.call('check_email', { tab });
  assert.equal(old.status, 'nothing_yet', JSON.stringify(old));
  assert.match(old.message, /the code the site refused/);
  inbox.push(code('ab2', -0.05));
  assert.equal((await form.call('check_email', { tab })).code, '482913');
});

test('once Form has had a new code sent, only the new email counts', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/failing/jobs/1' });
  const code = (/** @type {string} */ id, /** @type {number} */ minutes) => entry({ id, from: 'no-reply@us.greenhouse-mail.io', subject: 'Your verification code is 482913', minutes });
  inbox = [code('ac1', 1)];
  const failed = await form.call('enter_code', { tab, code: '482913' });
  assert.equal(failed.status, 'code_resent', JSON.stringify(failed));
  assert.equal((await form.call('check_email', { tab })).status, 'nothing_yet');
  inbox.push(code('ac2', 0));
  assert.equal((await form.call('check_email', { tab })).code, '482913');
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

test('after an unclear submission, the confirmation from that employer settles it, and nothing else is mentioned', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/silent/jobs/3' });
  const before = opened.length;
  inbox = [entry({ id: 'd0', from: 'no-reply@kroger.com', subject: 'Thank you for applying to Kroger', minutes: 5 })];
  const sent = await form.call('submit_application', { tab });
  assert.equal(sent.status, 'unclear', JSON.stringify(sent));
  assert.match(sent.nextAction, /check_email/);

  inbox.push(
    entry({ id: 'd1', from: 'alerts@bank.com', subject: 'We received your loan application', minutes: 0 }),
    entry({ id: 'd2', from: 'no-reply@us.greenhouse-mail.io', subject: 'Thank you for applying to Beta', minutes: 0 }),
    entry({ id: 'd3', from: 'careers@kroger.com', subject: 'Finish your application to Kroger', text: 'Your application is incomplete', minutes: 0 }),
  );
  const nothing = await form.call('check_email', { tab, employer: 'Kroger' });
  assert.equal(nothing.status, 'nothing_yet', JSON.stringify(nothing));
  assert.doesNotMatch(JSON.stringify(nothing), /bank|loan|Beta/);
  assert.equal((await form.call('list_tabs')).tabs.find((/** @type {any} */ item) => item.tab === tab).submission_unclear, true);

  inbox.push(entry({ id: 'd4', from: 'kroger@trm.brassring.com', subject: 'Your application', text: 'Hi Ada, thank you for applying to Kroger. We have received your application.', minutes: 0 }));
  const found = await form.call('check_email', { tab, employer: 'Kroger' });
  assert.deepEqual([found.status, found.from, found.subject], ['confirmation', 'kroger@trm.brassring.com', 'Your application']);
  assert.equal(opened.length, before, 'no message was opened');
  assert.equal((await form.call('list_tabs')).tabs.find((/** @type {any} */ item) => item.tab === tab).submission_unclear, undefined);
  const again = await form.call('submit_application', { tab });
  assert.deepEqual([again.status, /emailed a confirmation/.test(again.evidence)], ['submitted', true], JSON.stringify(again));
});

test('a confirmation has to be new, a receipt, and from this employer', () => {
  const pressedAt = Date.now() - 5 * 60_000;
  const find = (/** @type {any} */ message, /** @type {any} */ more = {}) =>
    Boolean(findReceipt(readFeed(feedOf('a@b.c', [entry({ id: 'e1', subject: 'Thank you for applying', ...message })])), { pressedAt, pages: ['https://jobs.acme.com/1'], ...more }));
  assert.equal(find({ from: 'no-reply@acme.com' }), true);
  assert.equal(find({ from: 'no-reply@acme.com', minutes: 9 }), false, 'it came before submit was pressed');
  assert.equal(find({ from: 'no-reply@other.com' }), false);
  assert.equal(find({ from: 'x@mail.other.com', subject: 'Acme Foods: application received' }, { employer: 'Acme Foods, Inc.' }), true);
  assert.equal(find({ from: 'x@mail.other.com', subject: 'Acmes: application received' }, { employer: 'Acme' }), false);
  for (const subject of ['New jobs at Acme', 'Finish your application', 'Your application is not complete', 'Your application has not been submitted', 'Complete your application', 'Reminder: application received a view']) {
    assert.equal(find({ from: 'no-reply@acme.com', subject }), false, subject);
  }
  for (const subject of ['Application received', 'We’ve received your application', 'Thanks for your application', "You've applied to Baker", 'Your application was submitted', 'Confirmation of your application']) {
    assert.equal(find({ from: 'no-reply@acme.com', subject }), true, subject);
  }
  // One service sends for many employers.
  const pages = ['https://job-boards.greenhouse.io/acme/jobs/1'];
  assert.equal(find({ from: 'no-reply@greenhouse.io', subject: 'Thank you for applying to Beta' }, { pages }), false);
  assert.equal(find({ from: 'no-reply@greenhouse.io', subject: 'Thank you for applying to Acme' }, { pages }), true);
  const workday = ['https://acme.wd5.myworkdayjobs.com/en-US/jobs/job/1'];
  assert.deepEqual(['acme', 'beta'].map((name) => find({ from: `${name}@myworkday.com` }, { pages: workday })), [true, false]);
});

test('an ordinary confirmation counts, whatever it adds about what comes next', () => {
  const yes = [
 ['Thank you for applying to Kroger','Hi Ada, Thank you for your interest. We have received your application. If your application is selected to move forward, a recruiter will contact you.'],
 ['Your application to Tesla','Thank you for applying. After we review your application, we will be in touch if there is a match.'],
 ['Application Received - Intern','Thanks for applying! We will contact you once we review your application.'],
 ['Thanks for applying to Acme!',"We've received your application. If you haven't heard from us in two weeks, don't worry."],
 ['We received your application','Your application was submitted successfully. You can check your status when you log in. If you applied in error, contact us.'],
 ['Milwaukee Bucks: application confirmation','Thank you for submitting your application. To view your application, sign in with your password.'],
  ];
  const no = [
 ['Finish your application','Your application is incomplete'],['Complete your application to Acme','You are almost there'],
 ['Reminder: your application','Thank you for applying soon. Your application is not complete. '],['Thank you for starting your application','Once you submit your application you will receive a confirmation'],
 ['Verify your email','After you verify, your application will be submitted'],['Your application has not been submitted',''],['Reminder: application received a view',''],
 ['Your application is almost complete','Return to your application to submit'],['We received your application','but it is incomplete. Please finish the assessment'],
  ];
  for (const [expected, list] of /** @type {[boolean, string[][]][]} */ ([[true, yes], [false, no]])) {
    for (const [subject, text] of list) assert.equal(isReceipt(/** @type {any} */ ({ subject, text })), expected, subject);
  }
});

test('a password reset link is only given for an account that has never let anyone in', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/acme/jobs/4' });
  bodies.f1 = '<a href="https://acme.myworkdayjobs.com/en-US/careers/passwordreset/abc123">Reset your password</a>';
  inbox = [entry({ id: 'f1', from: 'acme@myworkday.com', subject: 'Reset your password' })];
  const login = { origin: 'https://acme.myworkdayjobs.com', email: 'ada@gmail.com', kind: 'random', status: 'refused' };
  const save = (/** @type {any} */ more) => writeFileSync(join(form.formHome, 'logins.json'), JSON.stringify({ logins: [{ ...login, ...more }] }));
  save({ worked: true });
  assert.equal((await form.call('check_email', { tab })).status, 'nothing_yet');
  save({ worked: false, made: true });
  const found = await form.call('check_email', { tab });
  assert.deepEqual([found.status, found.url], ['link', 'https://acme.myworkdayjobs.com/en-US/careers/passwordreset/abc123']);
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

const service = 'no-reply@us.greenhouse-mail.io';
const receipt = (/** @type {string} */ id, /** @type {number} */ minutes, text = 'We received your application.') =>
  entry({ id, from: service, subject: `Thank you for applying to Company ${id}`, text, minutes });
/** One check, and which messages were open by the time it answered. @param {number} tab */
async function check(tab) {
  const before = opened.length;
  const { status, code, url, message } = await form.call('check_email', { tab });
  return { status, code, url, message, opened: opened.slice(before) };
}
/** Waits until nothing has been opened for a while. */
async function quiet() {
  for (let count = -1; count !== opened.length || form.browser.pages().some((page) => page.url().includes('mail.google.com'));) {
    count = opened.length;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

test('receipts from before the job was opened are read while the Bot waits, once each', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/acme/jobs/5' });
  for (const id of ['a1', 'a2', 'a3']) bodies[id] = 'Thank you for applying. We will be in touch.';
  inbox = [receipt('a1', 3), receipt('a2', 4), receipt('a3', 5)];
  const start = opened.length;
  const first = await check(tab);
  assert.deepEqual([first.status, first.opened.length < 2], ['nothing_yet', true], 'the first check waited for receipts');
  assert.match(first.message, /still reading/);
  // Other commands carry on meanwhile.
  assert.equal((await form.call('read_form', { tab })).tab, tab);
  assert.ok(opened.length - start < 3, 'reading a form waited for the receipts');
  // The next check waits for what's left.
  assert.equal((await check(tab)).status, 'nothing_yet');
  assert.deepEqual(opened.slice(start), ['a1', 'a2', 'a3']);
  assert.doesNotMatch((await check(tab)).message, /still reading/);
  await quiet();
  assert.deepEqual(opened.slice(start), ['a1', 'a2', 'a3'], 'they had nothing in them');
});

test('a code in an older receipt is there at the next check, even once Gmail counts it as read', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/acme/jobs/6' });
  bodies.a4 = 'Thank you for applying. <p>Your security code is 771204.</p>';
  inbox = [receipt('a4', 3)];
  assert.equal((await check(tab)).status, 'nothing_yet');
  inbox = [];
  assert.equal((await check(tab)).code, '771204');
  assert.equal((await check(tab)).status, 'nothing_yet', 'it is given once');
});

test('a receipt that could answer this application is read before the check ends', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/acme/jobs/7' });
  bodies.a5 = 'Thank you for applying. <p>Your security code is 771205.</p>';
  inbox = [receipt('a5', 0)];
  assert.equal((await check(tab)).code, '771205');
});

test('an older code is never given before a newer receipt has been read', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/acme/jobs/8' });
  bodies.a6 = 'Thank you for applying. <p>Your security code is 771206.</p>';
  const older = entry({ id: 'a7', from: service, subject: 'Your security code is 482913', minutes: 5 });
  inbox = [receipt('a6', 3), older];
  assert.equal((await check(tab)).code, '771206');
  // The same when the older one only comes into view after the receipt left the list.
  inbox = [receipt('a6', 3)];
  assert.equal((await check(tab)).status, 'nothing_yet');
  inbox = [older];
  assert.equal((await check(tab)).code, '771206');
});

test('reading receipts stops once a code is found or the tab is closed', async () => {
  for (const [ids, job] of /** @type {[string[], number][]} */ ([[['b1a', 'b1b', 'b1c'], 9], [['b2a', 'b2b', 'b2c'], 10]])) {
    const { tab } = await form.call('open_application', { url: `https://job-boards.greenhouse.io/acme/jobs/${job}` });
    for (const id of ids) bodies[id] = 'Thank you for applying. We will be in touch.';
    inbox = ids.map((id, at) => receipt(id, 3 + at));
    const before = opened.length;
    assert.equal((await check(tab)).status, 'nothing_yet');
    await eventually(() => assert.ok(ids.includes(opened[before])));
    if (job === 9) {
      inbox.unshift(entry({ id: 'b3d', from: service, subject: 'Your security code is 482913', minutes: 0 }));
      assert.equal((await check(tab)).code, '482913');
    } else assert.equal((await form.call('close_tabs', { tabs: [tab] })).results[0].status, 'closed');
    await quiet();
    assert.ok(opened.length - before < 3, `job ${job}: every receipt was still opened`);
  }
});

test('a receipt that may bring a code or a link is not put off', () => {
  /** @type {[string, string][]} */
  const mayBring = [
    ['Thank you for applying to Acme – your security code', 'Hi Ada, thanks for applying.'],
    ['Thank you for applying to Acme', 'We received your application. Confirm your email address to track it.'],
    ['Thanks for applying! Please confirm your email', ''],
    ['Application received: activate your candidate account', ''],
    ['Your application has been submitted', 'Verify that this address is yours.'],
    ['We received your application', 'Use the one-time password below to sign in.'],
    ['Your application was submitted', 'Your PIN is in this message.'],
    ['Thank you for your application', 'One more step: prove that this is your address.'],
    ['Thank you for submitting your application', 'Click below to validate your address.'],
    ['Application confirmation', 'Complete your registration for the Candidate Home.'],
    ['Thanks for your application', 'Action required. Follow this link within 24 hours.'],
    ['Thank you for applying at Acme', 'We created an account for you. Set your password.'],
    ["You've applied to Acme", 'Please check your inbox and confirm this address.'],
  ];
  /** @type {[string, string][]} */
  const only = [
    ['Thank you for applying to Company 1', 'We received your application.'],
    ['Thanks for applying to Acme!', "Hi Ada, thanks for your interest in Acme. We've received your application and will review it soon."],
    ['Application received - Designer', 'If your background matches, a recruiter will contact you about next steps.'],
    ['We have received your application', 'This is to confirm your application for Designer reached us.'],
    ["You've applied to Baker", ''],
  ];
  for (const [expected, list] of /** @type {[boolean, [string, string][]][]} */ ([[false, mayBring], [true, only]])) {
    for (const [subject, text] of list) assert.equal(isOnlyReceipt(/** @type {any} */ ({ subject, text })), expected, `${subject}. ${text}`);
  }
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

test('while a new code is in flight, the last job’s unread code stays private', async () => {
  const { tab } = await form.call('open_application', { url: 'https://job-boards.greenhouse.io/delayed/jobs/1' });
  const from = 'no-reply@us.greenhouse-mail.io';
  inbox = [entry({ id: 'de1', from, subject: 'Your security code is 391254' })];
  assert.equal((await form.call('submit_application', { tab })).status, 'code_needed');
  const early = await form.call('check_email', { tab });
  assert.equal(early.status, 'nothing_yet');
  assert.doesNotMatch(JSON.stringify(early), /391254|greenhouse/);
  inbox.push(entry({ id: 'de2', from, subject: 'Your security code is 826145', minutes: 0 }));
  assert.equal((await form.call('submit_application', { tab })).status, 'code_needed');
  assert.equal((await form.call('check_email', { tab })).code, '826145');
});
