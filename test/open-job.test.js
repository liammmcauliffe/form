import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JobProgress } from '../src/mcp/job-progress.js';
import { tools } from '../src/mcp/tools/index.js';
import { runTool } from '../src/mcp/run-tool.js';

const job = { url: 'https://example.org/jobs/1', employer: 'Example', job: 'Designer', goOn: true };
const page = { tab: 1, jobUrl: job.url, url: job.url, fields: [], buttons: [{ kind: 'next' }] };

/** @param {import('node:test').TestContext} t @param {Record<string, any>} replies */
function practice(t, replies) {
  const before = process.env.FORM_HOME;
  process.env.FORM_HOME = mkdtempSync(join(tmpdir(), 'form-opening-'));
  t.after(() => {
    rmSync(String(process.env.FORM_HOME), { recursive: true, force: true });
    if (before === undefined) delete process.env.FORM_HOME;
    else process.env.FORM_HOME = before;
  });
  /** @type {string[]} */
  const calls = [];
  const link = { jobs: new JobProgress(), request: async (/** @type {string} */ method) => {
    calls.push(method);
    assert.ok(method in replies, method);
    return structuredClone(replies[method]);
  } };
  /** @param {string} name @param {object} [input] */
  async function call(name, input = {}) {
    const tool = tools.find((item) => item.name === name);
    assert.ok(tool);
    const reply = await runTool(tool, input, /** @type {any} */ (link));
    assert.equal(reply.isError, false, reply.text);
    return JSON.parse(reply.text);
  }
  return { call, calls };
}

test('opening a named job checks history, attaches once and checks again without pressing Next', async (t) => {
  const form = { ...page, uploads: [{ id: 'cv', label: 'Resume/CV *' }] };
  const { calls, call } = practice(t, {
    'application.open': form, 'form.read': form, 'resume.attach': { status: 'attached', form },
  });
  const opened = await call('open_application', job);
  assert.equal(opened.form.tab, 1);
  assert.equal(opened.attachment.status, 'attached');
  assert.equal((await call('list_applications')).jobs[0].outcome, 'started');
  assert.equal((await call('open_application', job)).status, 'duplicate_job');
  assert.deepEqual(calls, ['application.open', 'form.read', 'resume.attach', 'form.read']);
});

test('ambiguous uploads and sign-in pages stay with the Bot', async (t) => {
  const form = { ...page, uploads: [{ id: 'other', label: 'Cover letter or resume' }] };
  const replies = { 'application.open': form, 'form.read': form };
  const { call, calls } = practice(t, replies);
  await call('open_application', job);
  Object.assign(form, { login: [{}] });
  await call('open_application', { ...job, resumePending: true });
  assert.deepEqual(calls, ['application.open', 'form.read', 'application.open']);
});

test('only confirmed submissions close, and only checked writing is kept', async (t) => {
  const labels = ['Why us?', 'Salary expectations', 'Signature', 'About you', 'Other', 'Privacy policy', 'Past experience'];
  const fields = labels.map((label, i) => ({ label, id: String(i), type: 'long_text' }));
  const form = { ...page, fields };
  const submit = { status: 'rejected', form };
  const { call, calls } = practice(t, {
    'application.open': page,
    'form.fill': { form, results: fields.map((_, i) => ({ status: i === 4 ? 'rejected' : 'filled' })) },
    'application.submit': submit,
    'tabs.close': { results: [{ status: 'closed' }] },
  });
  await call('open_application', job);
  const answers = fields.map(({ id }) => ({ field: id, value: 'Written ' + id, ...(id === '3' && { fact: 'bio' }) }));
  await call('fill_form', { tab: 1, answers });
  const rejected = await call('submit_application', { tab: 1, posting: 'Design machines.', letter: 'Dear team' });
  assert.equal(rejected.logged, undefined);
  const [saved] = (await call('get_jobs', { employer: job.employer })).jobs;
  assert.deepEqual(saved.answers, [{ question: 'Why us?', answer: 'Written 0' }, { question: 'Past experience', answer: 'Written 6' }]);
  assert.equal(saved.posting, 'Design machines.');
  assert.equal(saved.letter, 'Dear team');
  for (const status of ['another_page', 'code_needed', 'ready_to_submit', 'needs_applicant', 'unclear']) {
    submit.status = status;
    const result = await call('submit_application', { tab: 1 });
    if (status === 'ready_to_submit') assert.equal(result.logged, 'ready to submit');
    assert.ok(!calls.includes('tabs.close'));
  }
  assert.equal((await call('open_application', { ...job, resumePending: true })).status, 'duplicate_job');
  submit.status = 'submitted';
  const sent = await call('submit_application', { tab: 1 });
  assert.equal(sent.logged, 'submitted');
  assert.equal(sent.closed, true);
  assert.equal(calls.filter((name) => name === 'tabs.close').length, 1);
});

test('a reused tab number cannot log or close another job', async (t) => {
  const { call, calls } = practice(t, {
    'application.open': page,
    'application.submit': { status: 'submitted', form: { ...page, jobUrl: job.url + '2' } },
  });
  await call('open_application', job);
  const reply = await call('submit_application', { tab: 1 });
  assert.equal(reply.logged, undefined);
  assert.ok(!calls.includes('tabs.close'));
  assert.equal((await call('list_applications')).jobs[0].outcome, 'started');
});

test('a job opened with goOn waits for review when Auto-submit is off', async (t) => {
  const { startForm, field } = await import('./harness.js');
  const { startSubmitting } = await import('./practice/submitting.js');
  const site = await startSubmitting();
  t.after(() => site.close());
  const bot = await startForm({ autoSubmit: false });
  t.after(() => bot.close());
  const { form } = await bot.call('open_application', { ...job, url: site.url + '/page/Review' });
  const { tab } = form;
  await bot.call('fill_form', { tab, answers: [
    { field: field(form, 'Name').id, value: 'Ada' },
    { field: field(form, 'Email').id, value: 'ada@example.com' },
  ] });
  const result = await bot.call('submit_application', { tab });
  assert.equal(result.status, 'ready_to_submit');
  assert.equal(result.logged, 'ready to submit');
  assert.equal(site.received.Review, undefined);
  assert.equal((await bot.call('list_tabs')).tabs[0].ready_to_submit, true);
});
