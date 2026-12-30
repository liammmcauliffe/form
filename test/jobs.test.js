/** Copies of what was sent for each job, for preparing for an interview later. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTool } from '../src/mcp/run-tool.js';
import { tools } from '../src/mcp/tools/index.js';

const earlier = process.env.FORM_HOME;
let home = '';
before(() => { process.env.FORM_HOME = home = mkdtempSync(join(tmpdir(), 'form-jobs-')); });
after(() => {
  if (earlier === undefined) delete process.env.FORM_HOME;
  else process.env.FORM_HOME = earlier;
  rmSync(home, { recursive: true, force: true });
});

/** @param {string} name @param {object} input */
const call = async (name, input) => {
  const tool = tools.find((one) => one.name === name);
  assert.ok(tool, name);
  const { text, isError } = await runTool(tool, input, /** @type {any} */ (null));
  return { ...JSON.parse(text), isError };
};
const job = { url: 'https://boards.greenhouse.io/acme/jobs/12?gh_src=x', employer: 'Acme, Inc.', job: 'Designer' };

test('a job keeps its posting, letter and written answers, and a later save adds to them', async () => {
  await call('save_job', { ...job, posting: 'Run nine food banks.', answers: [{ question: 'Why us?', answer: 'I rebuilt a sign-up.' }] });
  const { saved } = await call('save_job', { ...job, url: 'https://job-boards.greenhouse.io/acme/jobs/12', letter: 'Dear Acme hiring team,' });
  assert.deepEqual(saved, { employer: 'Acme, Inc.', job: 'Designer', posting: true, letter: true, answers: 1 });
  assert.equal(readdirSync(join(home, 'jobs')).length, 1, 'the same posting through another link is one job');
  const [found] = (await call('get_jobs', { employer: 'acme' })).jobs;
  assert.equal(found.posting, 'Run nine food banks.');
  assert.equal(found.letter, 'Dear Acme hiring team,');
  assert.equal(found.answers[0].answer, 'I rebuilt a sign-up.');
  if (process.platform !== 'win32') assert.equal(statSync(join(home, 'jobs', readdirSync(join(home, 'jobs'))[0])).mode & 0o777, 0o600);
});

test('looking up an employer finds whole names only, and a list leaves out what was written', async () => {
  await call('save_job', { url: 'https://jobs.lever.co/acmebrick/1', employer: 'Acmebrick', job: 'Mason', letter: 'Private words' });
  assert.deepEqual((await call('get_jobs', { employer: 'Acme' })).jobs.map((/** @type {any} */ one) => one.job), ['Designer']);
  const all = await call('get_jobs', {});
  assert.equal(all.jobs.length, 2);
  assert.doesNotMatch(JSON.stringify(all), /Private words|food banks/);
});

test('answers about pay and work rights are never copied here', async () => {
  const url = 'https://jobs.lever.co/beta/1';
  const reply = await call('save_job', { url, employer: 'Beta', job: 'Cook', answers: [
    { question: 'What salary do you expect?', answer: '61234' }, { question: 'Are you authorized to work in the US?', answer: 'Yes' },
    { question: 'What pay are you looking for?', answer: '70000' }, { question: 'Why Beta?', answer: 'Bread.' },
  ] });
  assert.deepEqual(reply.leftOut, ['What salary do you expect?', 'Are you authorized to work in the US?', 'What pay are you looking for?']);
  const [beta] = (await call('get_jobs', { employer: 'Beta' })).jobs;
  assert.deepEqual(beta.answers, [{ question: 'Why Beta?', answer: 'Bread.' }]);
  assert.equal((await call('save_job', { url: 'file:///etc/hosts', employer: 'X', job: 'Y' })).error, 'bad_address');
});
