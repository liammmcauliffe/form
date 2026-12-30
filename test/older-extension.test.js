/** Form with Extension 0.9.0, which the Chrome Web Store can still serve. A stand-in answers as 0.9.0 does. */
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FormError } from '../extension/shared/peer.js';
import { hostMethods } from '../src/host/methods/index.js';
import { adaptOlderExtension, meetExtension } from '../src/host/older-extension.js';
import { JobProgress } from '../src/mcp/job-progress.js';
import { runTool } from '../src/mcp/run-tool.js';
import { tools } from '../src/mcp/tools/index.js';
import { noteOlderExtension } from '../src/shared/older-extension.js';
import { listHandoffs, saveHandoff } from '../src/store/handoffs.js';
import { saveSettings } from '../src/store/settings.js';

const job = { url: 'https://jobs.acme.com/jobs/1', employer: 'Acme', job: 'Designer', goOn: true };
const aside = { tab: 1, employer: 'Acme', job: 'Designer', note: 'Look at this' };

/** @type {string} */
let home;
beforeEach(() => { home = process.env.FORM_HOME = mkdtempSync(join(tmpdir(), 'form-older-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

async function practice() {
  const site = { outcome: 'submitted', notice: '', presses: 0, feed: '', next: 1, opens: 0 };
  /** @type {Map<number, {url: string, sent?: string}>} */
  const tabs = new Map();
  const form = (/** @type {number} */ tab) => ({ tab, url: tabs.get(tab)?.url, fields: [], buttons: [{ id: '0-1', kind: 'next' }], ...(tabs.get(tab)?.sent === 'submitted' && { submitted: true }) });
  const noticeNeeded = (/** @type {number} */ tab, /** @type {string} */ tool) => ({
    status: 'needs_applicant', form: form(tab),
    message: `Pressing "Submit" accepts a notice, which is the Applicant's to decide. Show them its words and ask. If they agree for this job, call ${tool} again with noticeAccepted: true. The notice: "${site.notice}"`,
  });
  /** @type {Record<string, (params: any) => any>} */
  const commands = {
    'extension.ping': () => ({ ok: true }),
    'application.open': ({ url }) => { const tab = site.next++; tabs.set(tab, { url }); return form(tab); },
    'form.read': ({ tab }) => form(tab),
    'form.press': ({ tab, noticeAccepted }) => {
      if (site.notice && noticeAccepted !== true) return noticeNeeded(tab, 'press_button');
      site.presses++;
      if (!site.opens) return { status: 'pressed', form: form(tab) };
      tabs.set(site.opens, { url: 'https://apply.acme.com/1' });
      return { status: 'pressed', form: form(site.opens) };
    },
    'internal.submit': ({ tab, noticeAccepted }) => {
      const record = /** @type {{sent?: string}} */ (tabs.get(tab));
      if (record.sent === 'unclear') return { status: 'unclear', form: form(tab) };
      if (site.notice && noticeAccepted !== true) return noticeNeeded(tab, 'submit_application');
      site.presses++;
      record.sent = site.outcome;
      return { status: site.outcome, evidence: 'Thanks', form: form(tab) };
    },
    'tabs.list': () => ({ tabs: [...tabs].map(([tab, { url, sent }]) => ({ tab, url, submitted: sent === 'submitted', ...(sent === 'unclear' && { submission_unclear: true }) })) }),
    'tabs.close': ({ tabs: wanted }) => ({ results: wanted.map((/** @type {number} */ tab) => {
      if (tabs.get(tab)?.sent === 'unclear') return { tab, status: 'kept', message: 'The site never confirmed this application.' };
      return { tab, status: tabs.delete(tab) ? 'closed' : 'not_open' };
    }) }),
    'handoff.set_aside': ({ tab, reason, note, question, employer, job: title }) =>
      ({ id: saveHandoff({ tab, session: 'one', url: tabs.get(tab)?.url, reason, note, question, employer, job: title }).id, tab, message: 'Saved.' }),
    'handoff.states': () => Object.fromEntries(listHandoffs().map(({ id }) => [id, { tab_open: true, captcha_solved: null, sign_in_done: null }])),
    'handoff.refresh': () => true,
    'internal.email.list': ({ tab }) => ({ page: tabs.get(tab)?.url, inbox: { account: 0, feed: `<feed>${site.feed}</feed>` } }),
  };
  const ask = async (/** @type {string} */ method, /** @type {any} */ params = {}) => {
    if (!commands[method]) throw new FormError('unknown_method', `Form has no "${method}".`);
    return structuredClone(commands[method](params));
  };
  noteOlderExtension(await meetExtension(true, ask));
  const extension = adaptOlderExtension(ask);
  const link = /** @type {any} */ ({
    jobs: new JobProgress(),
    request: async (/** @type {string} */ method, /** @type {any} */ params = {}) =>
      structuredClone(await (hostMethods[method] ? hostMethods[method](params, { from: 'bot', extension }) : extension(method, params))),
  });
  const call = async (/** @type {string} */ name, /** @type {object} */ input = {}) => {
    const tool = /** @type {any} */ (tools.find((item) => item.name === name));
    return JSON.parse((await runTool(tool, input, link)).text);
  };
  return { site, call, extension };
}

test('only an Extension without the newer commands counts as older', async () => {
  assert.equal(await meetExtension({ version: '0.9.0' }, async () => assert.fail('no need to ask')), true);
  assert.equal(await meetExtension({ version: '0.9.1' }, async () => assert.fail('no need to ask')), false);
  assert.equal(await meetExtension(true, async () => { throw new FormError('not_found', 'No such tab'); }), false);
  assert.equal(await meetExtension(true, async () => { throw new FormError('timeout', 'Slow'); }), false);
  const { call } = await practice();
  assert.match((await call('form_status')).olderExtension, /older version/);
});

test('a job is still logged and closed, even when it moves to another tab', async () => {
  const { site, call, extension } = await practice();
  await call('open_application', job);
  site.opens = 7;
  await call('press_button', { tab: 1, button: '0-1' });
  assert.deepEqual((await extension('tabs.close', { tabs: [7], submittedJob: job.url })).results, [{ tab: 7, status: 'kept' }]);
  const sent = await call('submit_application', { tab: 7, posting: 'Design machines.' });
  assert.deepEqual([sent.logged, sent.closed, sent.saved.posting], ['submitted', true, true]);
  assert.equal(sent.form.jobUrl, undefined);
});

test('a Yes cannot move to another button or a changed notice', async () => {
  const { site, call } = await practice();
  site.notice = 'By submitting you agree to the privacy policy.';
  await call('open_application', job);
  const press = (button = '0-1', noticeAccepted = false) => call('press_button', { tab: 1, button, noticeAccepted });
  assert.equal((await press()).status, 'needs_applicant');
  assert.equal((await press('0-2', true)).status, 'needs_applicant');
  assert.equal((await press()).status, 'needs_applicant');
  site.notice = 'You also agree to receive marketing messages.';
  assert.equal((await press('0-1', true)).status, 'needs_applicant');
  assert.equal(site.presses, 0);
});

test('a remembered Yes covers only the same notice', async () => {
  const { site, call, extension } = await practice();
  site.notice = 'By submitting you agree to our privacy policy.';
  await call('open_application', job);
  assert.equal((await call('press_button', { tab: 1, button: '0-1' })).status, 'needs_applicant');
  assert.equal((await call('press_button', { tab: 1, button: '0-1', noticeAccepted: true })).status, 'pressed');
  assert.equal((await call('press_button', { tab: 1, button: '0-1' })).status, 'pressed');
  assert.equal(site.presses, 2);
  const other = await extension('internal.submit', { tab: 1, maySubmit: true, noticeAccepted: 'Something else' });
  assert.deepEqual([other.status, other.notice, site.presses], ['needs_applicant', site.notice, 2]);
});

test("an employer's emailed confirmation settles an unclear submission", async () => {
  const { site, call } = await practice();
  saveSettings({ readEmail: true });
  site.outcome = 'unclear';
  await call('open_application', job);
  assert.equal((await call('submit_application', { tab: 1 })).status, 'unclear');
  await call('set_aside', { ...aside, reason: 'other' });
  assert.equal((await call('check_email', { tab: 1, employer: 'Acme' })).status, 'nothing_yet');
  site.feed = `<entry><title>Thank you for applying to Acme</title><summary>We have received your application.</summary>
<link href="https://mail.google.com/?message_id=d4"/><issued>${new Date().toISOString()}</issued><email>careers@acme.com</email></entry>`;
  assert.equal((await call('check_email', { tab: 1, employer: 'Acme' })).status, 'confirmation');
  assert.equal(listHandoffs().length, 0);
  const [listed] = (await call('list_tabs')).tabs;
  assert.deepEqual([listed.submitted, listed.submission_unclear], [true, undefined]);
  const again = await call('submit_application', { tab: 1, notSent: true });
  assert.deepEqual([again.status, again.logged, site.presses], ['submitted', 'submitted', 1]);
  assert.match((await call('close_tabs', { tabs: [1] })).results[0].message, /confirmed/);
});

test('what the older Extension lacks is explained or left out', async () => {
  const { call } = await practice();
  await call('open_application', job);
  assert.equal((await call('save_report', { tab: 1, what: 'Broken' })).error, 'older_extension');

  const question = await call('set_aside', { ...aside, reason: 'question', question: 'Which office?', choices: ['A', 'B'] });
  assert.deepEqual([question.logged, question.phoneLink], ['waiting on applicant', undefined]);
  assert.equal((await call('list_handoffs')).phoneLink, undefined);
  const waited = await call('wait_for_applicant');
  assert.deepEqual([waited.still_waiting, /don't call this again/.test(waited.message)], [1, true]);

  const captcha = await call('set_aside', { ...aside, reason: 'captcha', sendWhenSolved: true });
  assert.match(captcha.message, /submit_application/);
  assert.equal(listHandoffs()[0].sendWhenSolved, false);

  writeFileSync(join(home, 'logins.json'), JSON.stringify({ logins: [{ origin: 'https://jobs.acme.com', email: 'ada@gmail.com', kind: 'random', status: 'created' }] }));
  const recovered = await call('sign_in', { tab: 1, mode: 'recover' });
  assert.equal(recovered.status, 'needs_applicant', JSON.stringify(recovered));
});
