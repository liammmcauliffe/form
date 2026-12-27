import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priorApplication } from '../src/mcp/history.js';

const url = 'https://jobs.ashbyhq.com/Example/00000000-aaaa-bbbb-cccc-000000000000';
const log = (outcome = 'submitted', note = '') => `| 2026-12-27 | Example, Inc. | Designer | Remote | ${url} | ${outcome} | ${note} |`;

test('posting identity survives URL variants without merging distinct job IDs', () => {
  assert.equal(priorApplication({ url: url.toLowerCase() + '/?utm_source=abc' }, log('failed')), 'duplicate_job');
  assert.equal(priorApplication({ url: url + '/apply', resumePending: true }, log()), 'duplicate_job');
  const query = 'https://careers.example.org/jobs?id=1';
  assert.equal(priorApplication({ url: query + '2' }, log().replace(url, query)), undefined);
  assert.equal(priorApplication({ url: query + '&utm_campaign=x' }, log().replace(url, query)), 'duplicate_job');
});

test('a different posting at a repeat employer is skipped in a broad search', () => {
  const other = { url: 'https://example.org/job/2', employer: 'EXAMPLE' };
  assert.equal(priorApplication(other, log()), 'repeat_employer');
  assert.equal(priorApplication(other, log('failed')), undefined);
  assert.equal(priorApplication({ ...other, employer: 'Other' }, log()), undefined);
});

test('only an unfinished job can be resumed', () => {
  const input = { url, resumePending: true };
  assert.equal(priorApplication(input, log('waiting on applicant', 'CAPTCHA')), undefined);
  assert.equal(priorApplication(input, log('waiting on applicant', 'unclear')), 'duplicate_job');
  assert.equal(priorApplication(input, log('waiting on applicant') + '\n' + log()), 'duplicate_job');
});

test('an uncertain job can be reopened once the Applicant says it was not sent, but a submitted one never can', () => {
  const input = { url, employer: 'Example', notSent: true };
  assert.equal(priorApplication(input, log('waiting on applicant', 'unclear')), undefined);
  assert.equal(priorApplication(input, log()), 'duplicate_job');
});
