import { saveHandoff, finishHandoff, answerHandoff } from '../src/store/handoffs.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JobProgress, closeSubmitted } from '../src/mcp/job-progress.js';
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

test('replies surface answers and finish only confirmed CAPTCHA Handoffs', async (t) => {
  const replies = {
    'application.open': page,
    'handoff.set_aside': { id: '', tab: 1, jobUrl: job.url },
    'handoff.states': {},
    'handoff.refresh': {},
    'application.submit': { status: 'rejected', form: { ...page, tab: 2, jobUrl: job.url + '2' } },
    'tabs.close': { results: [{ status: 'closed' }] },
  };
  const { call, calls } = practice(t, replies);
  await call('open_application', job);
  const request = { ...job, tab: 1, session: 'practice', reason: 'captcha', note: 'Check', sendWhenSolved: true };
  const { id } = saveHandoff(request);
  replies['handoff.set_aside'].id = id;
  const other = saveHandoff({ ...request, tab: 3, reason: 'agreement', question: 'Sign?' });
  answerHandoff(other.id, 'Yes');
  replies['handoff.states'] = { [id]: { tab_open: true }, [other.id]: { tab_open: true } };
  const waiting = await call('set_aside', request);
  assert.equal(waiting.logged, 'waiting on applicant');
  assert.ok(waiting.handoffs.some((/** @type {any} */ h) => h.id === other.id && h.can_sign));
  replies['application.open'] = replies['application.submit'].form;
  await call('open_application', { ...job, url: job.url + '2', employer: 'Second' });
  finishHandoff(id, { status: 'unclear' });
  const pending = await call('submit_application', { tab: 2 });
  assert.ok(pending.handoffs.some((/** @type {any} */ h) => h.result?.status === 'unclear' && !h.finished));
  assert.ok(!calls.includes('tabs.close'));
  finishHandoff(id, { status: 'submitted', evidence: 'Received' });
  const sent = await call('submit_application', { tab: 2 });
  assert.ok(sent.handoffs.some((/** @type {any} */ h) => h.id === id && h.finished && h.result.closed));
  assert.deepEqual((await call('list_handoffs')).handoffs.map((/** @type {any} */ h) => h.id), [other.id]);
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

test('overlapping opens check the posting and employer before either job has been logged', async (t) => {
  const { call, calls } = practice(t, { 'application.open': page });
  const [first, same, employer] = await Promise.all([
    call('open_application', job),
    call('open_application', { ...job, url: job.url + '?utm_source=search', resumePending: true }),
    call('open_application', { ...job, url: job.url + '2', employer: 'Example Inc.' }),
  ]);
  assert.equal(first.logged, 'started');
  assert.equal(same.status, 'duplicate_job');
  assert.equal(employer.status, 'repeat_employer');
  assert.deepEqual(calls, ['application.open']);
  assert.equal((await call('open_application', { ...job, resumePending: true })).form.tab, 1);
});

test('a confirmed submission stays logged and open when its copy cannot be saved', async (t) => {
  const { call, calls } = practice(t, {
    'application.open': page,
    'application.submit': { status: 'submitted', form: page },
    'tabs.close': { results: [{ status: 'closed' }] },
  });
  await call('open_application', job);
  writeFileSync(join(String(process.env.FORM_HOME), 'jobs'), 'directory unavailable');
  const sent = await call('submit_application', { tab: 1 });
  assert.equal(sent.status, 'submitted');
  assert.equal(sent.saved, false);
  assert.equal(sent.logged, 'submitted');
  assert.equal(sent.closed, false);
  assert.ok(!calls.includes('tabs.close'));
  assert.equal((await call('open_application', job)).status, 'duplicate_job');
});

test('an automatic close cannot discard the next job that got the same tab number', async () => {
  const jobs = new JobProgress();
  jobs.start(1, job);
  const work = jobs.tabs.get(1);
  assert.ok(work);
  const next = { ...job, url: job.url + '2' };
  const link = { jobs, request: async () => {
    jobs.start(1, next);
    return { results: [{ status: 'closed' }] };
  } };
  await closeSubmitted(/** @type {any} */ (link), 1, work, { status: 'submitted', logged: 'submitted' });
  assert.equal(jobs.forTab(1, next.url)?.job, next);
});

test('a confirmed CAPTCHA Handoff stays available when the job copy failed', async (t) => {
  const request = { ...job, tab: 1, session: 'practice', reason: 'captcha', note: 'Check', sendWhenSolved: true };
  const replies = {
    'application.open': page,
    'handoff.set_aside': { id: '', tab: 1, jobUrl: job.url },
    'handoff.states': {},
    'handoff.refresh': {},
    'tabs.close': { results: [{ status: 'closed' }] },
  };
  const { call, calls } = practice(t, replies);
  await call('open_application', job);
  const { id } = saveHandoff(request);
  replies['handoff.set_aside'].id = id;
  replies['handoff.states'] = { [id]: { tab_open: true } };
  finishHandoff(id, { status: 'submitted', evidence: 'Received' });
  writeFileSync(join(String(process.env.FORM_HOME), 'jobs'), 'directory unavailable');
  const result = await call('set_aside', request);
  assert.equal(result.saved, false);
  assert.equal(result.logged, 'submitted');
  assert.match(result.nextAction, /Do not submit again/);
  assert.equal(result.handoffs[0].result.logged, 'submitted');
  assert.equal((await call('list_handoffs')).handoffs[0].id, id);
  assert.ok(!calls.includes('tabs.close'));
});

test('batch sends only completed forms, closes a confirmed tab and skips its duplicate', async t => {
  const form = { ...page, uploads: [{ id: 'cv', label: 'Resume' }], buttons: [{ kind: 'submit' }] };
  const { call, calls } = practice(t, {
    'application.open': form, 'form.read': form, 'resume.attach': { status: 'attached', form },
    'application.submit': { status: 'submitted', evidence: 'Received', form },
    'tabs.close': { results: [{ status: 'closed' }] },
  });
  const { results } = await call('apply_batch', { jobs: [job, { ...job, url: job.url + '/application' }], submit: true });
  assert.deepEqual(results.map((/** @type {any} */ row) => row.status), ['submitted', 'duplicate_job']);
  assert.equal(results[0].closed, true);
  assert.equal(calls.filter(name => name === 'application.submit').length, 1);
});

test('a missing answer stops a batch and leaves a reason', async t => {
  const form = { ...page, fields: [{ id: 'x', label: 'Why us?', type: 'long_text', required: true }] };
  const { call, calls } = practice(t, { 'application.open': form, 'form.read': form });
  assert.equal((await call('apply_batch', { jobs: [job], submit: true })).results[0].status, 'review');
  assert.ok(!calls.includes('application.submit'));
  assert.match((await call('list_applications')).jobs[0].note, /unanswered/);
});

test('a late receipt in a tab settles the job log across calls', async t => {
  const { call } = practice(t, { 'application.open': page, 'tabs.list': { tabs: [{ tab: 1, submitted: true, evidence: 'Success', jobUrl: job.url + '/apply' }] } });
  await call('open_application', job);
  await call('list_tabs');
  assert.equal((await call('list_applications')).jobs[0].outcome, 'submitted');
});

test('Next fills only after a change and returns the new step', async t => {
  const form = { ...page, step: 2, fields: [{ id: 'x', label: 'Why us?', type: 'long_text', required: true }] };
  const pressed = { status: 'pressed', form, advanced: false };
  const { call, calls } = practice(t, { 'form.press': pressed, 'form.read': form });
  const input = { tab: 1, button: 'next', autofillNext: true };
  await call('press_button', input);
  pressed.advanced = true;
  assert.equal((await call('press_button', input)).form.step, 2);
  assert.deepEqual(calls, ['form.press', 'form.press', 'form.read']);
});

test('status resurfaces an answered question without returning private answers', async t => {
  const { call } = practice(t, { 'extension.ping': {} });
  const { id } = saveHandoff({ ...job, tab: 1, session: 'practice', reason: 'question', note: 'Question', question: 'What is the answer?' });
  answerHandoff(id, 'Private answer');
  const status = await call('form_status');
  assert.deepEqual(status.resume, [{ id, employer: job.employer, job: job.job }]);
  assert.ok(!JSON.stringify(status).includes('Private answer'));
});
