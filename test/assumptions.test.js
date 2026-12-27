/** Questions with a likely answer that Form still has to get from the Applicant. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerKnown } from '../src/mcp/known-questions.js';
import { markSensitive, needsFact } from '../src/mcp/sensitive.js';

test('questions about history, people and conditions need a saved answer', () => {
  for (const label of [
    'Have you ever worked for Acme?', 'Have you previously been employed by this company?', 'Are you a current or former Acme employee?',
    'Do any of your relatives work at Acme?', 'Are you related to anyone who works here?', 'Do you have family members employed by us?',
    'Are you willing to undergo a background check?', 'I consent to a drug test', 'Do you agree to a pre-employment drug screening?',
    'Are you willing to travel up to 50%?', 'Can you work weekends?', 'Are you available to work overtime?', 'Are you able to lift 50 pounds?',
    'Are you open to relocating?', 'Are you comfortable working on-site in Chicago?',
  ]) assert.equal(needsFact(label), true, label);
});

test('ordinary questions, and saying you understand, do not', () => {
  for (const label of [
    'First Name', 'Why do you want to work here?', 'How did you hear about this job?', 'Tell us about a project you are proud of', 'Expected graduation date',
    'Do you have experience with React?', 'I understand that any offer may depend on a background check', 'Describe a friendly team', 'Cover letter',
  ]) assert.equal(needsFact(label), false, label);
});

test('the Bot is told which ones, without repeating what is already marked', () => {
  const fields = [{ label: 'Can you work weekends?' }, { label: 'Will you require visa sponsorship to work for us?' }, { label: 'City' }];
  assert.deepEqual(markSensitive({ form: { fields } }).form.fields.map((/** @type {any} */ field) => [field.needsFact, field.sensitive]), [[true, undefined], [undefined, true], [undefined, undefined]]);
});

test('the skill never tells the Bot to assume an answer', () => {
  const skill = readFileSync(new URL('../skill/SKILL.md', import.meta.url), 'utf8');
  assert.match(skill, /`needsFact`/);
  assert.doesNotMatch(skill, /answer No, without asking|the answer the employer hopes for, and|choose for the Applicant|or 40 if it/);
});

test('privacy choices are never filled as routine acknowledgments', () => {
  const page = { fact: () => undefined, labels: [] };
  const box = { id: 'notice', label: 'I acknowledge the privacy policy', type: 'checkbox', required: true, value: false };
  assert.equal(markSensitive({ fields: [box] }).fields[0].privacy, true);
  assert.equal(answerKnown(box, page), undefined);
  const release = { ...box, label: 'I authorize the background check and release the employer from all liability.' };
  assert.equal(markSensitive({ fields: [release] }).fields[0].agreement, true);
  assert.equal(answerKnown(release, page), undefined);
  for (const label of ['SMS Consent', 'Do you consent to receiving SMS?', 'I consent to my information being maintained.']) {
    assert.equal(markSensitive({ fields: [{ ...box, label }] }).fields[0].privacy, true);
    assert.equal(answerKnown({ ...box, label }, page), undefined);
  }
  for (const description of ['We protect your personal information.', 'Collection and use of submitted information.']) {
    const terms = { ...box, label: 'Yes, I have read and consent to the terms and conditions.', description };
    assert.equal(markSensitive({ fields: [terms] }).fields[0].privacy, true);
    assert.equal(answerKnown(terms, page), undefined);
  }
  assert.equal(answerKnown({ ...box, label: 'I understand', description: 'Data privacy statement' }, page), undefined);
  assert.deepEqual(answerKnown({ ...box, label: 'I understand the hiring process' }, page), { value: true });
});
