/** Application agreements: explicit Yes in chat, no Chrome handoff, no reuse. */
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { field, startForm } from './harness.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const HEAD = '<!doctype html><meta charset="utf-8"><title>Apply</title>';
const LONG_AGREEMENT = `Application Agreement: ${'These application terms apply to this job. '.repeat(60)} By entering your initials, you sign this agreement.`;

const agreement = `${HEAD}<main><form>
<section><label for="first">First name</label><input id="first" required></section>
<section>
  <p>Application Agreement: I have read and agree to the terms of this application. By entering my initials, I sign this agreement electronically.</p>
  <p hidden>Hidden decoy agreement terms must not appear.</p>
  <div aria-hidden="true">ARIA hidden decoy agreement terms must not appear.</div>
  <div style="position:absolute;left:-9999px">Offscreen decoy agreement terms must not appear.</div>
  <div><label for="initials">Initials</label><input id="initials" required></div>
</section>
<section>
  <p>Type your full name as your electronic signature and confirm you have read and agree to the Application Agreement terms.</p>
  <div><label for="signature">Full name</label><input id="signature" required></div>
</section>
<section>
  <p>Checking this box confirms that your typed initials are your electronic signature and that you accept the Application Agreement terms.</p>
  <div><input id="attest" type="checkbox" required><label for="attest">I acknowledge.</label></div>
</section>
<section>
  <div><input id="info" type="checkbox" required><label for="info">I understand that any offer may be conditioned on a background check.</label></div>
</section>
<section>
  <div><input id="privacy" type="checkbox"><label for="privacy">I consent to my information being used for recruiting.</label></div>
  <div><input id="marketing" type="checkbox"><label for="marketing">Send me text messages about other jobs.</label></div>
</section>
<button>Submit application</button></form></main>
<script>document.querySelector('form').onsubmit = (event) => { event.preventDefault(); fetch('/submitted'); };</script>`;

const longAgreement = `${HEAD}<main><form><section>
<p>${LONG_AGREEMENT}</p>
<div><label for="initials">Initials</label><input id="initials" required></div>
</section><button>Submit application</button></form></main>`;

/** The first name is an ordinary one, below a job posting that talks about signatures. */
const kinds = `${HEAD}<main><p>We build electronic signature software. By applying you agree to our terms.</p><form>
<div><label for="a">Full name</label><input id="a" required aria-describedby="a2"><p id="a2">Type your full name as shown on your ID.</p></div>
<div><label for="b">Middle initial</label><input id="b"></div>
<div><label for="c">Initial salary expectation</label><input id="c"></div>
<div><input id="d" type="checkbox" required><label for="d">I agree to the terms and conditions</label></div>
<div><input id="e" type="checkbox" required><label for="e">I certify that my answers are true</label></div>
<section><p>I agree to binding arbitration.</p><div><input id="f" type="checkbox" required><label for="f">I acknowledge</label></div></section>
<section><p>${'These terms apply to this job. '.repeat(40)} You agree to binding arbitration of any dispute. ${'These terms apply to this job. '.repeat(40)}</p><div><input id="g" type="checkbox" required><label for="g">I accept</label></div></section>
<div><label for="h">Initial here</label><input id="h" required></div>
<div><label for="i">Applicant signature</label><input id="i" required></div>
<section><p>By typing your name here you give your electronic signature.</p><div><label for="j">Name</label><input id="j" required></div></section>
<button>Submit application</button></form></main>`;

/** @type {Record<string, string>} */
const pages = { '/kinds': kinds, '/agreement': agreement, '/long-agreement': longAgreement };

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let submissions = 0;
let url = '';
const server = createServer((request, response) => {
  if (request.url === '/submitted') submissions++;
  response.setHeader('content-type', 'text/html');
  response.end(pages[(request.url ?? '').split('?')[0]] ?? '');
});

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {any} */ (server.address()).port}`;
  form = await startForm();
  await form.call('save_fact', { key: 'first_name', question: 'First name?', value: 'Ada', source: 'applicant' });
  await form.call('save_fact', { key: 'last_name', question: 'Last name?', value: 'Lovelace', source: 'applicant' });
});

beforeEach(async () => {
  for (const { id } of (await form.call('list_handoffs')).handoffs) await form.call('finish_handoff', { id });
});

after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

const open = (/** @type {string} */ path) => form.call('open_application', { url: url + path });
const question = 'Acme — Product Designer: Enter your initials to sign the Application Agreement for this job?';
const setAside = (/** @type {number} */ tab) =>
  form.call('set_aside', { tab, reason: 'agreement', note: 'Confirm signing the agreement', question, employer: 'Acme', job: 'Product Designer' });

/** @param {(params: any) => any} onElicit */
async function openBot(onElicit) {
  const client = new Client(
    { name: 'agreement-test', version: '1.0.0' },
    { capabilities: { elicitation: { form: {} } } },
  );
  client.setRequestHandler(ElicitRequestSchema, async (request) => onElicit(request.params));
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [join(root, 'src/mcp/server.js')], env: form.env }),
  );
  return {
    /** @param {string} name @param {any} [args] */
    async call(name, args = {}) {
      const result = /** @type {any} */ (await client.callTool({ name, arguments: args }));
      const text = result.content[0].text;
      if (!result.isError) return JSON.parse(text);
      let body;
      try { body = JSON.parse(text); } catch { throw new Error(text); }
      throw Object.assign(new Error(body.message), { code: body.error });
    },
    close: () => client.close(),
  };
}

test('agreement fields include visible nearby wording, avoid hidden text, and signal truncation', async () => {
  const page = await open('/agreement');
  const initials = field(page, 'Initials');
  const signature = field(page, 'Full name');
  const attest = field(page, 'I acknowledge.');
  const informational = field(page, 'I understand that any offer may be conditioned on a background check.');
  const privacy = field(page, 'I consent to my information being used for recruiting.');
  const marketing = field(page, 'Send me text messages about other jobs.');

  assert.deepEqual([initials.agreement, signature.agreement, attest.agreement], [true, true, true]);
  assert.match(initials.description ?? '', /Application Agreement.*By entering my initials/);
  assert.doesNotMatch(initials.description ?? '', /Hidden decoy|ARIA hidden|Offscreen decoy/);
  assert.match(signature.description ?? '', /full name as your electronic signature/);
  assert.match(attest.description ?? '', /accept the Application Agreement terms/);
  assert.deepEqual(
    [informational.agreement, privacy.agreement, marketing.agreement],
    [undefined, undefined, undefined],
  );

  const long = field(await open('/long-agreement'), 'Initials');
  assert.equal(long.agreement, true);
  assert.match(long.description ?? '', /^Application Agreement:/);
  assert.ok((long.description ?? '').length <= 2000);
  assert.match(long.description ?? '', /… .*By entering your initials, you sign this agreement\.$/, 'the part that says what is signed is never cut');
});

test('only signing or giving up a right needs a Yes, so names and ordinary terms still fill', async () => {
  const page = await open('/kinds');
  const asks = (/** @type {string} */ label) => Boolean(field(page, label).agreement);
  for (const label of ['Name', 'I acknowledge', 'Initial here', 'Applicant signature', 'I accept']) assert.equal(asks(label), true, label);
  for (const label of ['Full name', 'Middle initial', 'Initial salary expectation', 'I agree to the terms and conditions', 'I certify that my answers are true']) assert.equal(asks(label), false, label);
  assert.match(field(page, 'I accept').description, /binding arbitration/, 'kept from the middle of long terms');
  await form.call('autofill', { tab: page.tab });
  const after = await form.call('read_form', { tab: page.tab });
  assert.deepEqual(['Full name', 'Name', 'I acknowledge', 'Initial here'].map((label) => field(after, label).value), ['Ada Lovelace', '', false, '']);
});

test('autofill and learning never reuse agreement fields, while informational acknowledgments still fill', async () => {
  const first = await open('/agreement');
  await form.call('autofill', { tab: first.tab });
  // autofill leaves out what it answered, so read the whole page.
  const auto = { form: await form.call('read_form', { tab: first.tab }) };
  assert.equal(field(auto.form, 'First name').value, 'Ada');
  assert.equal(field(auto.form, 'Initials').value, '');
  assert.equal(field(auto.form, 'Full name').value, '');
  assert.equal(field(auto.form, 'I acknowledge.').value, false);
  assert.equal(field(auto.form, 'I understand that any offer may be conditioned on a background check.').value, true);
  assert.equal(field(auto.form, 'Send me text messages about other jobs.').value, false);

  const filled = await form.call('fill_form', {
    tab: first.tab,
    answers: [
      { field: field(auto.form, 'Initials').id, value: 'A.L.', fact: 'first_name' },
      { field: field(auto.form, 'Full name').id, value: 'Ada Lovelace', fact: 'first_name' },
      { field: field(auto.form, 'I acknowledge.').id, value: true, fact: 'first_name' },
    ],
  });
  assert.deepEqual(filled.results.map((/** @type {any} */ result) => result.status), ['filled', 'filled', 'filled']);
  const matches = join(form.formHome, 'matches');
  assert.deepEqual(existsSync(matches) ? readdirSync(matches) : [], []);
  assert.deepEqual((await form.call('get_memory')).facts.map((/** @type {any} */ fact) => fact.key), ['first_name', 'last_name']);

  // Another job with the same words is a new decision.
  const other = await open('/agreement?job=2');
  const elsewhere = await form.call('autofill', { tab: other.tab });
  assert.deepEqual(
    ['Initials', 'Full name', 'I acknowledge.'].map((label) => [field(elsewhere.form, label).value, 'decided' in field(elsewhere.form, label)]),
    [['', false], ['', false], [false, false]],
  );

  // The same job opened again isn't asked about twice, but a signature is never kept.
  const second = await open('/agreement');
  await form.call('autofill', { tab: second.tab });
  const again = await form.call('read_form', { tab: second.tab });
  assert.deepEqual(['Initials', 'Full name', 'I acknowledge.'].map((label) => field(again, label).value), ['', '', true]);
  assert.match(field(again, 'Initials').decided.why, /already agreed to sign/);
  const kept = readdirSync(join(form.formHome, 'decisions')).map((name) => readFileSync(join(form.formHome, 'decisions', name), 'utf8')).join();
  assert.doesNotMatch(kept, /A\.L\.|Ada Lovelace/);
  assert.equal(submissions, 0);
});

test('without native elicitation, set_aside persists the exact agreement question and fallback', async () => {
  const page = await open('/agreement');
  const reply = await setAside(page.tab);
  assert.equal(reply.status, 'pending');
  assert.equal(reply.question, question);
  assert.deepEqual(reply.choices, ['Yes', 'No']);
  assert.equal(reply.can_sign, false);
  assert.match(reply.message, /Ask the Applicant this exact question/);
  assert.match(reply.message, /Yes and No|plain Yes \/ No/);
  assert.match(reply.message, /Only an explicit Yes permits signing/);

  const pending = (await form.call('list_handoffs')).handoffs.find((/** @type {any} */ handoff) => handoff.id === reply.id);
  assert.deepEqual(
    [pending.reason, pending.employer, pending.job, pending.question],
    ['agreement', 'Acme', 'Product Designer', question],
  );
  assert.equal(field(await form.call('read_form', { tab: page.tab }), 'Initials').value, '');
  assert.equal(submissions, 0);

  const panel = await form.formPage('panel.html');
  try {
    await panel.locator('.focus', { hasText: question }).waitFor();
    assert.deepEqual(await panel.locator('.answers button').allInnerTexts(), ['Yes', 'No']);
  } finally {
    await panel.close();
  }

  await assert.rejects(
    form.call('set_aside', { tab: page.tab, reason: 'agreement', note: 'Confirm signing', employer: 'Acme', job: 'Product Designer' }),
    { code: 'bad_handoff' },
  );
});

test('native form elicitation asks one required Yes/No string and only Yes permits signing', async () => {
  const page = await open('/agreement');
  /** @type {any} */
  let request;
  const bot = await openBot((params) => {
    request = params;
    return { action: 'accept', content: { answer: 'Yes' } };
  });
  try {
    const pending = await bot.call('set_aside', {
      tab: page.tab, reason: 'agreement', note: 'Confirm signing', question, employer: 'Acme', job: 'Product Designer', deferPrompt: true,
    });
    assert.equal(Boolean(request), false);
    assert.equal(pending.can_sign, false);
    assert.match(pending.nextAction, /next eligible job/);
    const reply = await bot.call('set_aside', {
      tab: page.tab, reason: 'agreement', note: 'Confirm signing', question, employer: 'Acme', job: 'Product Designer',
    });
    assert.equal(request.mode, 'form');
    assert.equal(request.message, question);
    assert.equal(request.requestedSchema.type, 'object');
    assert.deepEqual(request.requestedSchema.required, ['answer']);
    assert.deepEqual(Object.keys(request.requestedSchema.properties), ['answer']);
    assert.equal(request.requestedSchema.properties.answer.type, 'string');
    assert.deepEqual(request.requestedSchema.properties.answer.enum, ['Yes', 'No']);
    assert.equal('default' in request.requestedSchema.properties.answer, false);

    assert.deepEqual([reply.status, reply.answer, reply.can_sign], ['yes', 'Yes', true]);
    assert.equal(field(await form.call('read_form', { tab: page.tab }), 'Initials').value, '');
    assert.ok((await form.call('list_handoffs')).handoffs.some((/** @type {any} */ handoff) => handoff.id === reply.id));
    assert.equal(submissions, 0);
  } finally {
    await bot.close();
  }

  const noPage = await open('/agreement');
  const noBot = await openBot(() => ({ action: 'accept', content: { answer: 'No' } }));
  try {
    const reply = await noBot.call('set_aside', {
      tab: noPage.tab, reason: 'agreement', note: 'Confirm signing', question, employer: 'Acme', job: 'Product Designer',
    });
    assert.deepEqual([reply.status, reply.answer, reply.can_sign, reply.skipped], ['no', 'No', false, true]);
    assert.equal((await form.call('list_handoffs')).handoffs.some((/** @type {any} */ handoff) => handoff.id === reply.id), false);
    assert.equal(field(await form.call('read_form', { tab: noPage.tab }), 'Initials').value, '');
    assert.equal(submissions, 0);
  } finally {
    await noBot.close();
  }
});

test('dismissal, cancellation, missing content, and elicitation errors stay pending and never consent', async () => {
  const page = await open('/agreement');
  /** @type {[string, (params: any) => any][]} */
  const cases = [
    ['dismiss', () => ({ action: 'decline' })],
    ['cancel', () => ({ action: 'cancel' })],
    ['missing', () => ({ action: 'accept' })],
    ['error', () => { throw new Error('elicitation failed'); }],
  ];
  for (const [name, answer] of cases) {
    const bot = await openBot(answer);
    try {
      const reply = await bot.call('set_aside', {
        tab: page.tab, reason: 'agreement', note: 'Confirm signing', question, employer: 'Acme', job: 'Product Designer',
      });
      assert.deepEqual([reply.status, reply.question, reply.can_sign], ['pending', question, false], name);
      assert.deepEqual(reply.choices, ['Yes', 'No'], name);
      assert.match(reply.message, /Only an explicit Yes permits signing/, name);
      assert.ok((await form.call('list_handoffs')).handoffs.some((/** @type {any} */ handoff) => handoff.id === reply.id), name);
      assert.equal(field(await form.call('read_form', { tab: page.tab }), 'Initials').value, '', name);
      assert.equal(submissions, 0, name);
    } finally {
      await bot.close();
    }
  }
});
