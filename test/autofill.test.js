import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { answerKnown, plain } from '../src/mcp/known-questions.js';
import { field, startForm } from './harness.js';

const YES_NO = ['Yes', 'No'];
/** @type {Record<string, string>} */
const FACTS = {
  first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com', phone: '+1 555 010 0000', street_address: '12 Example Street',
  city: 'Chicago', state_region: 'Illinois', country: 'United States', work_authorization: 'United States', sponsorship_now: 'No', sponsorship_future: 'No',
  over_18: 'Yes', criminal_history: 'No', essential_duties: 'Yes', gender: 'Woman', veteran_status: 'Not a veteran', disability_status: 'Prefer not to say',
  race_ethnicity: 'White', hispanic_latino: 'No', relocation: 'For the right job', background_check: 'Yes',
};

/** What Form would answer. @param {string} label @param {string[]} [options] @param {{facts?: Record<string, string>, others?: string[], required?: boolean}} [more] */
const answer = (label, options, { facts = {}, others = ['Address', 'Are you authorized to work in the United States?'], required = false } = {}) => {
  const known = { ...FACTS, ...facts };
  return answerKnown(
    { id: '1', label, type: options ? 'choice' : 'text', options, value: '', required },
    { fact: (key) => known[key], labels: [label, ...others].map(plain) },
  )?.value;
};

test('an unchecked work history entry does not imply current employment', () => {
  const job = { id: 'c', type: 'text', label: 'Company', value: '' };
  const page = { labels: ['job title', 'company', 'i currently work here'], fact: () => 'Example' };
  assert.equal(answerKnown(job, page), undefined);
  assert.equal(answerKnown(job, { ...page, currentJob: true })?.value, 'Example');
});

test('education searches use saved facts and graduation years stay in education', () => {
  const facts = new Map([['school', 'Test College'], ['field_of_study', 'Economics'], ['graduation_date', '2027-05-01']]);
  const page = { fact: (/** @type {string} */ key) => facts.get(key), labels: ['school or university', 'degree'] };
  const question = { id: 'q', label: 'School or University', type: 'search', value: [] };
  assert.equal(answerKnown(question, page)?.value, 'Test College');
  assert.equal(answerKnown({ ...question, label: 'Field of Study', options: ['All', 'Partial List'] }, page)?.value, 'Economics');
  const year = { ...question, type: 'date', label: 'To (Actual or Expected)', description: 'Use YYYY.' };
  assert.equal(answerKnown(year, page)?.value, '2027');
  facts.set('graduation_date', 'May 2027');
  assert.equal(answerKnown(year, page)?.value, '2027');
  assert.equal(answer('Degree', ['BA', 'BS'], { facts: { degree: 'Bachelor of Science in Computer Science' } }), 'BS');
  assert.equal(answer('What year are you currently in school?', ['Junior', 'Senior'], { facts: { academic_level: 'Junior' } }), 'Junior');
  assert.equal(answer('How Did You Hear About Us?', ['Career Website', 'Other'], { facts: { heard_about: 'Company career websites' } }), 'Career Website');
  const source = { facts: { heard_about: 'Company career websites' } };
  for (const site of ['Corporate Website', 'BBH Career Site', 'Moog Inc. Careers Site']) {
    assert.equal(answer('How Did You Hear About Us?', ['Other', site], source), site);
  }
  assert.equal(answer('How Did You Hear About Us?', ['University Career Site', 'Other'], source), undefined);
  assert.equal(answer('How Did You Hear About Us?', ['Corporate Website', 'BBH Career Site'], source), undefined);
  for (const label of ['Provide your LinkedIn URL', 'Share your LinkedIn Profile site', 'If you are willing to share your LinkedIn profile please provide the link below.']) {
    assert.equal(answer(label, undefined, { facts: { linkedin: 'https://example.com/me' } }), 'https://example.com/me');
  }
  assert.equal(answer('City or Town'), 'Chicago');
  assert.equal(answer('Degree', ['Bachelor Degree', 'Master Degree'], { facts: { degree: 'Bachelor of Science in Computer Science' } }), 'Bachelor Degree');
  assert.equal(answer('Degree', ['Bachelor of Arts', 'Bachelor of Science'], { facts: { degree: 'Bachelor Degree' } }), undefined);
  assert.equal(answerKnown(year, { ...page, labels: ['company', 'job title'] }), undefined);
});

test('common questions are answered however the choices are worded', () => {
  assert.equal(answer('Phone Number', undefined, { facts: { phone: '(555) 010-0000' }, others: ['Country Phone Code'] }), '5550100000');
  assert.equal(answer('Phone Number', undefined, { facts: { phone: '+44 1234567890' }, others: ['Country Phone Code'] }), undefined);
  assert.equal(answer('Country/Region of Residence', ['Canada', 'United States']), 'United States');
  assert.equal(answer('Please provide your LinkedIn URL (optional):', undefined, { facts: { linkedin: 'https://example.com/me' } }), 'https://example.com/me');
  assert.equal(answer('Phone Device Type', ['Mobile', 'Landline']), undefined);
  assert.equal(answer('Contact Phone Type', ['Mobile', 'Landline'], { facts: { phone_type: 'Mobile' } }), 'Mobile');
  assert.equal(answer('How Did You Hear About Us?', ['Company Website', 'Other'], { facts: { heard_about: 'Employer website' } }), 'Company Website');
  assert.equal(answer('Legal First Name'), 'Ada');
  assert.equal(answer('Full name'), 'Ada Lovelace');
  assert.equal(answer('State / Territory', ['AL - Alabama', 'IL - Illinois']), 'IL - Illinois');
  assert.equal(answer('Country', ['Canada', 'United States of America']), 'United States of America');
  assert.equal(answer('Phone Number'), '+1 555 010 0000');
  assert.equal(answer('Phone Number', undefined, { others: ['Country Phone Code'] }), '555 010 0000');
  assert.equal(answer('Are you legally authorized to work in the U.S.?', YES_NO), 'Yes');
  assert.equal(answer('Will you now or in the future require sponsorship for employment visa status (e.g. H-1B)?', YES_NO), 'No');
  assert.equal(answer('Can you perform the essential functions of this job with or without reasonable accommodation?', YES_NO), 'Yes');
  assert.equal(answer('Gender', ['Male', 'Female', 'I do not wish to answer']), 'Female');
  assert.equal(answer('Veteran status', ['I identify as one or more of the classifications of protected veteran', 'I am not a protected veteran', 'I don’t wish to answer']), 'I am not a protected veteran');
  assert.equal(answer('Disability status', ['Yes, I have a disability', 'No, I do not have a disability', 'I do not want to answer']), 'I do not want to answer');
  assert.equal(answer('Race', ['Asian (Not Hispanic or Latino)', 'White (Not Hispanic or Latino)']), 'White (Not Hispanic or Latino)');
  assert.equal(answer('Desired salary', undefined, { facts: { salary_expectation: '$95,000' } }), '$95,000');
  assert.equal(answer('Desired salary', undefined, { facts: { salary_expectation: '$95,000', salary_based_on_posted_range: 'Yes' } }), undefined);
  assert.equal(answer('Current visa status', undefined, { facts: { visa_status: 'None' } }), 'None');
  assert.equal(answer('I understand that an offer depends on a background check.', ['I agree', 'I do not agree'], { required: true }), 'I agree');
});

test('a question with a twist, or without a certain answer, is left to the Bot', () => {
  for (const [label, options, more] of /** @type {[string, string[]?, any?][]} */ ([
    ['Can you work in the U.S. without employer sponsorship, now and in the future?', YES_NO],
    ['Can you perform the essential functions of this job without accommodation?', YES_NO],
    ['Are you under 18 years of age?', YES_NO],
    ['Are you authorized to work in Canada?', YES_NO],
    ['Are you authorized to work in the United States?', YES_NO, { facts: { work_authorization: 'Canada, not the United States' } }],
    // Nothing says this job is in the United States.
    ['Will you now or in the future require sponsorship?', YES_NO, { others: [] }],
    ['Will you now or in the future require sponsorship?', YES_NO, { facts: { sponsorship_future: 'Yes, an H-1B' } }],
    ['Have you ever been convicted of a felony?', YES_NO, { facts: { criminal_history: 'Yes' } }],
    ['Are you willing to relocate?', YES_NO],
    ["Do you have a valid driver's license?", YES_NO],
    ['Do you own a car?', YES_NO],
    ['Supervisor phone'], ['Emergency contact name'], ['Why do you want to work here?'],
    ['City', undefined, { others: ['School'] }],
    ['Gender', ['Women', 'Men', 'Other']],
    ['I understand, and I have no convictions', ['I agree', 'I do not agree'], { required: true }],
  ])) assert.equal(answer(label, options, more), undefined, label);
});

const text = (/** @type {string} */ id, /** @type {string} */ label, value = '') => `<p><label for="${id}">${label}</label><input id="${id}" value="${value}"></p>`;
const select = (/** @type {string} */ id, /** @type {string} */ label, options = YES_NO) =>
  `<p><label for="${id}">${label}</label><select id="${id}"><option value="">Select…</option>${options.map((option) => `<option>${option}</option>`).join('')}</select></p>`;
const TRANSPORT = 'Could anything stop you from getting to work reliably?';
const page = `<!doctype html><meta charset="utf-8"><title>Baker at Practice Co</title><main><form>
${text('first', 'First name')}${text('last', 'Last name', 'Byron')}${text('mail', 'Email')}
${select('us', 'Are you authorized to work in the United States?')}
${select('visa', 'Will you now or in the future require sponsorship?')}
<div id="more"></div>${select('ride', TRANSPORT)}${text('why', 'Why do you want to work here?')}
<h2>References</h2>${text('p1', 'Phone')}${text('p2', 'Phone')}
<button>Submit application</button></form></main>
<script>document.querySelector('#us').onchange = () => { document.querySelector('#more').innerHTML = ${JSON.stringify(select('age', 'Are you at least 18 years old?'))}; };</script>`;

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
const server = createServer((_request, response) => {
  response.setHeader('content-type', 'text/html');
  if (_request.url === '/history') return response.end(`<main>
    <section><h2>Work Experience</h2><button type=button onclick="this.replaceWith(document.querySelector('template').content.cloneNode(true))">Add</button></section>
    <template>` + [1, 2, 3].map((n) => `<section><h3>Work Experience ${n}</h3>
      <label>Company<input value="${n === 3 ? 'Unrelated' : ''}"></label><label>Job Title<input></label>
      <label>From<input type=month></label><label>Role Description<textarea></textarea></label></section>`).join('') +
    '</template><section><h2>Education</h2><button type=button onclick="this.replaceWith(document.querySelector(\'#study\').content.cloneNode(true))">Add</button></section>' +
    '<template id=study><label>School or University<input></label><label>Degree<input></label></template></main>');
  if (_request.url === '/profile') return response.end('<label>Provide your LinkedIn URL<input></label>');
  response.end(_request.url === '/education' ? '<label>Field of Study<input></label><label>Degree<input></label>' : page);
});
let url = '';
const save = (/** @type {string} */ key, /** @type {string} */ value) => form.call('save_fact', { key, question: key, value, source: 'applicant' });
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {any} */ (server.address()).port}/`;
  form = await startForm();
  for (const [key, value] of Object.entries(FACTS)) await save(key, value);
  await save('reliable_transportation', 'Yes');
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

const answered = (/** @type {any} */ reply) => reply.filled.map((/** @type {any} */ { question, value }) => [question, value]);
const left = (/** @type {any} */ reply) => reply.form.fields.map((/** @type {any} */ { label }) => label);

test('autofill answers what it knows, keeps what is there, and gives back the rest', async () => {
  const { tab } = await form.call('open_application', { url });
  const reply = await form.call('autofill', { tab });
  assert.deepEqual(answered(reply), [
    ['First name', 'Ada'], ['Email', 'ada@example.com'], ['Are you authorized to work in the United States?', 'Yes'],
    ['Will you now or in the future require sponsorship?', 'No'], ['Are you at least 18 years old?', 'Yes'],
  ]);
  assert.deepEqual(left(reply), ['Last name', TRANSPORT, 'Why do you want to work here?', 'Phone', 'Phone']);
  const now = await form.call('read_form', { tab });
  assert.deepEqual(['First name', 'Last name', 'Are you at least 18 years old?'].map((label) => field(now, label).value), ['Ada', 'Byron', 'Yes']);
  assert.deepEqual((await form.call('autofill', { tab })).filled, []);
});

test('a question the Bot answered from a fact is answered next time, until that fact changes', async () => {
  const first = await form.call('open_application', { url });
  const fill = (/** @type {any} */ opened, /** @type {any} */ more) => form.call('fill_form', { tab: opened.tab, answers: [{ field: field(opened, TRANSPORT).id, ...more }] });
  await fill(first, { value: 'No', fact: 'reliable_transportation' });
  await form.restartBot();
  const again = async () => {
    const opened = await form.call('open_application', { url });
    const reply = await form.call('autofill', { tab: opened.tab });
    return { opened, value: answered(reply).find((/** @type {any} */ [question]) => question === TRANSPORT)?.[1] };
  };
  const second = await again();
  assert.equal(second.value, 'No');
  await save('reliable_transportation', 'No');
  assert.equal((await again()).value, undefined, 'the fact changed');
  await save('reliable_transportation', 'Yes');
  assert.equal((await again()).value, 'No');
  // The Bot corrects it without naming a fact.
  await fill(second.opened, { value: 'Yes' });
  assert.equal((await again()).value, undefined, 'the Bot corrected it');
});

test('answers written for one job, and questions that depend on the page, are not remembered', async () => {
  const opened = await form.call('open_application', { url });
  const why = 'Why do you want to work here?';
  await form.call('fill_form', { tab: opened.tab, answers: [
    { field: field(opened, why).id, value: 'I like bread', fact: 'gender' },
    { field: field(opened, TRANSPORT).id, value: 'No', fact: 'not_a_fact' },
  ] });
  const reply = await form.call('autofill', { tab: (await form.call('open_application', { url })).tab });
  assert.deepEqual(left(reply).slice(1, 3), [TRANSPORT, why]);
});

test('autofill reports the saved key and leaves conflicting aliases alone', async () => {
  await save('major', 'Computer Science');
  await save('degree_type', 'Bachelor Degree');
  await save('degree_name', 'Master Degree');
  const { tab } = await form.call('open_application', { url: url + 'education' });
  const reply = await form.call('autofill', { tab });
  assert.deepEqual(answered(reply), [['Field of Study', 'Computer Science']]);
  assert.equal(reply.filled[0].fact, 'major');
  assert.deepEqual(left(reply), ['Degree']);
});

test('LinkedIn profile URLs use the host required by Workday', async () => {
  await save('linkedin', 'https://linkedin.com/in/ada');
  const { tab } = await form.call('open_application', { url: url + 'profile' });
  const reply = await form.call('autofill', { tab });
  assert.deepEqual(answered(reply), [['Provide your LinkedIn URL', 'https://www.linkedin.com/in/ada']]);
});

test('an empty section opens once and work history is matched by entry', async () => {
  for (const [key, value] of Object.entries({
    school: 'Example College', degree: 'BS', work_1_company: 'First', work_1_title: 'Writer',
    work_1_start_date: '2025-05', work_1_description: 'Wrote documentation.',
    work_2_company: 'Second', work_2_title: 'Intern', work_3_company: 'Third', work_3_title: 'Assistant',
  })) await save(key, value);
  const { tab } = await form.call('open_application', { url: url + 'history' });
  const result = await form.call('autofill', { tab });
  const values = result.filled.map((/** @type {any} */ item) => item.value);
  for (const value of ['First', 'Writer', 'Second', 'Intern', 'Wrote documentation.', '2025-05', 'BS', 'Example College'])
    assert.ok(values.includes(value), JSON.stringify(result));
  assert.ok(!values.includes('Assistant'));
  assert.equal((await form.call('autofill', { tab })).filled.length, 0);
});

test('specific screening answers require matching saved facts', () => {
  assert.equal(answer('Do you currently require visa sponsorship?', YES_NO), 'No');
  assert.equal(answer('Will you require sponsorship in the future?', YES_NO), 'No');
  assert.equal(answer('Do you have any relatives working at Example?', YES_NO, { facts: { employer_connections: 'No' } }), 'No');
  assert.equal(answer('Do you have a GPA of 3.0 or higher?', YES_NO, { facts: { gpa: '3.0' } }), 'Yes');
  assert.equal(answer('Do you have a GPA of 3.0 or higher?', YES_NO, { facts: { gpa: '8.5/10' } }), undefined);
});

test('country-qualified disclosure options and explicit current jobs', () => {
  assert.equal(answer('Please indicate your gender', ['Female (United States of America)', 'Male (United States of America)']), 'Female (United States of America)');
  assert.equal(answer('Select your ethnicity', ['White (Not Hispanic or Latino) (United States of America)', 'Asian']), 'White (Not Hispanic or Latino) (United States of America)');
  assert.equal(answer('Will you now or in the future require sponsorship?', YES_NO, { others: ['How did you hear about us?'] }), undefined);
  assert.equal(answer('Do you have authorization to work in the US?', YES_NO, { others: [] }), 'Yes');
  assert.equal(answer('Current employer', undefined, { facts: { current_company: 'Old job' } }), undefined);
  assert.equal(answer('Current employer', undefined, { facts: { work_1_current: 'Yes', work_1_company: 'Current job' } }), 'Current job');
  assert.equal(answer('Do you have relatives working at Example or have you worked there?', YES_NO, { facts: { employer_connections: 'No' } }), undefined);
});
