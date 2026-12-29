import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  const link = { request: async (/** @type {string} */ method) => {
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
