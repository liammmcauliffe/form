import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { closeServer, field, listen, startForm } from './harness.js';

test('the applying skill limits related skills and keeps one-time answers out of Memory', () => {
  const skill = readFileSync(new URL('../skill/SKILL.md', import.meta.url), 'utf8');
  const rules = skill.slice(skill.indexOf('- **Related skills.'), skill.indexOf('- **Being allowed'));
  for (const words of ['Only when `inferRelatedSkills` is true', 'same technical domain', 'unrelated domains', 'degrees',
    'professional licenses', 'certifications', 'security clearances', 'felony', 'background checks', 'work authorization',
    'Never infer years of experience', 'never_claim_', 'Never save an inference', 'salary_answer', 'saved_target',
    'posted_midpoint', 'posted_top', 'ask_every_time', 'never save a calculated amount']) assert.ok(rules.includes(words), words);
  assert.match(skill, /List every inferred Yes in the summary/);
});

test('Memory saves both choices and the Bot follows each salary strategy', async (t) => {
  const form = await startForm();
  t.after(() => form.close());
  const page = await form.formPage('memory.html');
  const related = page.locator('#infer-related-skills:enabled');
  const salary = page.locator('#salary-strategy:enabled');
  assert.equal(await related.isChecked(), false);
  assert.equal(await salary.inputValue(), 'saved_target');
  for (const params of [{ salaryStrategy: 'highest' }, { inferRelatedSkills: 'yes' }]) {
    const reply = await page.evaluate((params) => chrome.runtime.sendMessage({ type: 'form.ask', method: 'settings.save', params }), params);
    assert.equal(reply.error.code, 'bad_setting');
  }
  const range = { low: 80000, high: 110000 };
  for (const strategy of ['posted_midpoint', 'posted_top', 'saved_target']) {
    await salary.selectOption(strategy);
    await salary.waitFor();
    assert.deepEqual(await form.call('salary_answer'), { ask: true });
    if (strategy !== 'saved_target') assert.equal((await form.call('salary_answer', { range })).value, strategy === 'posted_top' ? 110000 : 95000);
  }
  const target = '$92,000 to $99,000 a year';
  await form.call('save_fact', { key: 'salary_expectation', question: 'Expected salary?', source: 'applicant', value: target });
  await related.check();
  await related.waitFor();
  for (const [strategy, value] of Object.entries({ saved_target: target, posted_midpoint: 95000, posted_top: 110000, ask_every_time: null })) {
    await salary.selectOption(strategy);
    await salary.waitFor();
    await page.reload();
    assert.equal(await salary.inputValue(), strategy);
    assert.equal(await related.isChecked(), true);
    const memory = await form.call('get_memory');
    assert.equal(memory.inferRelatedSkills, true);
    assert.equal(memory.salaryStrategy, strategy);
    assert.equal((await form.call('form_status')).salaryStrategy, strategy);
    assert.deepEqual(await form.call('salary_answer', { range }), value === null ? { ask: true } : { value, source: strategy });
    assert.deepEqual(await form.call('salary_answer'), value === null ? { ask: true } : { value: target, source: 'saved_target' });
  }
});

test('only opted-in skill answers are inferred and logged, and autofill respects salary choices', async (t) => {
  const blocked = ['3 years of experience', 'a degree', 'a professional license', 'a certification', 'security clearance',
    'a felony conviction', 'a background check', 'work authorization'];
  const questions = ['Do you know Vue?', ...blocked.map((item) => `Do you know Vue and have ${item}?`)];
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<form><label>Desired salary<input required></label>${questions.map((question, i) =>
      `<div><label for="s${i}">${question}</label><select id="s${i}"><option></option><option>Yes</option><option>No</option></select></div>`).join('')}</form>`);
  });
  const url = await listen(server) + '/job';
  t.after(() => closeServer(server));
  const form = await startForm();
  t.after(() => form.close());
  await form.call('save_fact', { key: 'salary_expectation', question: 'Expected salary?', source: 'applicant', value: '94000' });
  await form.call('save_fact', { key: 'skills', question: 'Skills?', source: 'resume', value: 'React' });
  const page = await form.formPage('memory.html');
  const salary = page.locator('#salary-strategy:enabled');
  await salary.selectOption('ask_every_time');
  await salary.waitFor();
  const job = { employer: 'Acme', job: 'Developer' };
  const opened = await form.call('open_application', { url, ...job, goOn: true });
  const tab = opened.form.tab;
  assert.equal(field(opened, 'Desired salary').value, '');
  const infer = (/** @type {string} */ label) => form.call('fill_form', { tab, answers: [
    { field: field(opened, label).id, value: 'Yes', inferredSkill: { skill: 'Vue', from: 'React' } },
  ] });
  await assert.rejects(infer(questions[0]), { code: 'not_allowed' });
  await page.locator('#infer-related-skills:enabled').check();
  await page.locator('#infer-related-skills:enabled').waitFor();
  for (const question of questions.slice(1)) await assert.rejects(infer(question), { code: 'not_allowed' }, question);
  assert.equal((await infer(questions[0])).results[0].status, 'filled');
  for (const strategy of ['posted_midpoint', 'posted_top', 'saved_target']) {
    await salary.selectOption(strategy);
    await salary.waitFor();
    const reply = await form.call('autofill', { tab });
    assert.equal(reply.filled.length, strategy === 'saved_target' ? 1 : 0);
  }
  await form.call('set_aside', { tab, ...job, reason: 'question', note: 'Needs an answer', question: 'When can you start?' });
  assert.match(readFileSync(join(form.formHome, 'applications.md'), 'utf8'), /Inferred Yes for Vue from React/);
  assert.doesNotMatch(JSON.stringify((await form.call('get_memory')).facts), /Vue/);
});
