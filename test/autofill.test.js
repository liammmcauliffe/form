import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { answerKnown, plain, likelyAnswer } from '../src/mcp/known-questions.js';
import { field, closeServer, listen, startForm } from './harness.js';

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
    <div data-automation-id="workExperienceSection"><h2>Work Experience *</h2><p>No items to display.</p><button type=button onclick="this.replaceWith(document.querySelector('template').content.cloneNode(true))">Add</button></div>
    <template>` + [1, 2, 3].map((n) => `<section><h3>Work Experience ${n}</h3>
      <label>Company<input value="${n === 3 ? 'Unrelated' : ''}"></label><label>Job Title<input></label>
      <label>From<input type=month></label><label>Role Description<textarea></textarea></label></section>`).join('') +
    '</template><section><h2>Education (Required)</h2><button type=button onclick="this.replaceWith(document.querySelector(\'#study\').content.cloneNode(true))">Add</button></section>' +
    '<template id=study><label>School or University<input></label><label>Degree<input></label></template></main>');
  if (_request.url === '/fussy') return response.end(`<label>First Name<input></label><label>Email<input></label>
    <div><label for=ph>Mobile Phone</label><input id=ph><span class=error id=bad></span></div><label>City<input></label><label>State/Province<input></label><label>School Name<input></label>
    <script>ph.onblur = () => { bad.textContent = /^\\d{10}$/.test(ph.value) ? '' : 'Mobile Phone number is invalid'; };</script>`);
  if (_request.url === '/places') return response.end(`<label>First Name<input></label><label for=c>City</label>
    <div><input id=c role=combobox aria-autocomplete=list aria-expanded=false aria-controls=l><div id=l role=listbox></div></div>
    <script>const all = ['Chicago, Illinois, USA', 'Chicago, Texas, USA'];
    c.oninput = () => { l.innerHTML = all.filter((x) => c.value && x.startsWith(c.value)).map((x) => '<div role=option>' + x + '</div>').join('');
      c.setAttribute('aria-expanded', String(Boolean(l.children.length)));
      for (const o of l.children) o.onclick = () => { c.value = o.textContent; l.innerHTML = ''; c.setAttribute('aria-expanded', 'false'); }; };</script>`);
  if (_request.url === '/profile') return response.end('<label>Provide your LinkedIn URL<input></label>');
  response.end(_request.url === '/education' ? '<label>Field of Study<input></label><label>Degree<input></label>' : page);
});
let url = '';
const save = (/** @type {string} */ key, /** @type {string} */ value) => form.call('save_fact', { key, question: key, value, source: 'applicant' });
before(async () => {
  url = await listen(server) + '/';
  form = await startForm();
  for (const [key, value] of Object.entries(FACTS)) await save(key, value);
  await save('reliable_transportation', 'Yes');
});
after(async () => {
  await form?.close();
  closeServer(server);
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
  const entries = await form.page('/history').locator('section:has(h3)').evaluateAll((sections) =>
    sections.map((section) => [...section.querySelectorAll('input')].map((input) => input.value)));
  assert.deepEqual(entries, [['First', 'Writer', '2025-05'], ['Second', 'Intern', ''], ['Unrelated', '', '']]);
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

test('Workday degree labels, graduation dates, profile and work authorization', () => {
  const facts = { degree: 'Bachelor of Science (B.S.) in Finance', graduation_date: 'May 2028', linkedin: 'https://www.linkedin.com/in/example' };
  for (const degree of ['B.S.', 'BS', 'Bachelor of Science (B.S)', 'Bachelor of Science']) {
    assert.equal(answer('Degree', ['BA', degree], { facts }), degree);
  }
  assert.equal(answer('What is your expected graduation date?', undefined, { facts }), 'May 2028');
  assert.equal(answer('Expected graduation month', ['April', 'May'], { facts }), 'May');
  assert.equal(answer('Expected graduation year', ['2027', '2028'], { facts }), '2028');
  assert.equal(answer('Intended graduation date', ['May 2028', 'June 2028'], { facts }), 'May 2028');
  assert.equal(answer('Authorized to work in US?:', YES_NO, { others: [] }), 'Yes');
  assert.equal(answer('Are you legally authorized to work in the United States for our Company?', YES_NO), 'Yes');
  assert.equal(answer('Do you have a LinkedIn Account that would help us understand your experience?', undefined, { facts }), facts.linkedin);
});

test('never having worked for one named employer follows from a full work history', () => {
  const about = (/** @type {string} */ label, /** @type {any} */ changes = {}) => {
    const page = { fact: (/** @type {string} */ key) => (key === 'unlisted_employers' ? 'No' : undefined), labels: [], employers: [], workedAt: ['Lozier Corporation', 'S&T Bank'], ...changes };
    const question = { type: 'choice', id: 'q', label, options: YES_NO, value: '' };
    return [answerKnown(question, page)?.value, likelyAnswer(question, page)?.value];
  };
  for (const label of ['Have you ever worked for Motion Industries?', 'Were you previously employed by Acme, Inc.?', 'Have you previously worked at CDPHP before?'])
    assert.deepEqual(about(label), ['No', undefined], label);
  // Only likely: the question reaches past one name.
  for (const label of ['Have you ever worked for Acme or its subsidiaries?', 'Have you ever worked for any of our companies?', 'Have you previously been employed by this organization?'])
    assert.deepEqual(about(label), [undefined, 'No'], label);
  // Close to a saved job, or not about one employer.
  for (const label of ['Have you ever worked for Lozier Store Fixtures?', 'Have you ever worked for S & T Bancorp?', 'Have you ever worked at heights?', 'Have you ever worked for a competitor?', 'Have you ever worked for Acme/Beta?', 'Have you ever worked for LC?'])
    assert.equal(about(label)[0], undefined, label);
  assert.deepEqual(about('Have you ever worked for Acme?', { workedAt: [] }), [undefined, undefined]);
  assert.deepEqual(about('Have you ever worked for Acme?', { fact: () => undefined }), [undefined, undefined]);
  assert.deepEqual(about('Have you ever worked for Acme?', { fact: () => 'Acme, in 2019' }), [undefined, undefined]);
});

test('previous employment needs a matching record and skills use exact choices', () => {
  const page = { fact: (/** @type {string} */ key) => key === 'skills' ? 'Python, R, Finance' : undefined,
    labels: [], employers: [{ name: 'S&T Bank', key: 'work_1_company' }] };
  const question = { type: 'choice', id: 'q', label: 'Were you previously employed at S&T Bank?', options: YES_NO, value: '' };
  assert.equal(answerKnown(question, page)?.value, 'Yes');
  assert.equal(answerKnown({ ...question, label: 'Have you ever worked for Example or its subsidiaries?' }, page), undefined);
  assert.deepEqual(answerKnown({ ...question, label: 'Skills', type: 'multi_choice', options: ['Python', 'R', 'Finance management'] }, page)?.value, ['Python', 'R']);
  assert.equal(answer('Will you require visa sponsorship now or in the future?', YES_NO), 'No');
});

test('Workday and Greenhouse match phone, degree, source and sponsorship variants', () => {
  assert.equal(answer('Phone Device Type', ['Mobile', 'Home'], { facts: { phone_type: 'Cell' } }), 'Mobile');
  assert.equal(answer('Country', ['Canada +1', 'United States +1']), 'United States +1');
  assert.equal(answer('Country', ['Canada +1', 'United States +1'], { facts: { phone: '(555) 010-0000', country: 'United States' } }), 'United States +1');
  assert.equal(answer('Country', ['Canada +1', 'United States +1'], { facts: { phone: '+44 1234567890', country: 'United States' } }), undefined);
  assert.equal(answer('Are you open to travel?', ['Yes', 'No'], { facts: { travel_overtime_availability: 'Yes' } }), 'Yes');
  assert.equal(answer('Location (City)'), 'Chicago');
  assert.equal(answer('Degree', ["Bachelor's Degree", "Master's Degree"], { facts: { degree: 'B.S.' } }), "Bachelor's Degree");
  assert.equal(answer('How Did You Hear About Us?', ['Website', 'Other'], { facts: { heard_about: 'Company career websites' } }), 'Website');
  assert.equal(answer('Will you now or in the future require employment visa sponsorship to work in the United States?', YES_NO), 'No');
});

test('numbered questions, combined checks and named sources are recognised', () => {
  assert.equal(answer('3. Are you at least 18 years of age?', YES_NO), 'Yes');
  const both = 'Are you willing to undergo a background check and drug screen?';
  assert.equal(answer(both, YES_NO, { facts: { drug_test: 'Yes' } }), 'Yes');
  assert.equal(answer(both, YES_NO), undefined);
  const source = { facts: { heard_about: 'Company career websites' } };
  assert.equal(answer('How Did You Hear About Us?', ['Website - Barings Website', 'Website - Other Website', 'Referral'], source), 'Website - Barings Website');
  assert.equal(answer('Phone Device Type', ['Home Cellular', 'Work Cellular'], { facts: { phone_type: 'Mobile' } }), 'Home Cellular');
});

test('a city between a name and a school is where the Applicant lives', () => {
  assert.equal(answer('City', undefined, { others: [] }), undefined);
  const page = (/** @type {string[]} */ labels) => ({ labels: labels.map(plain), fact: (/** @type {string} */ key) => FACTS[key] });
  const city = { id: 'c', label: 'City', type: 'text', value: '' };
  assert.equal(answerKnown(city, page(['First Name', 'Email', 'City', 'School']))?.value, 'Chicago');
  assert.equal(answerKnown(city, page(['First Name', 'Email', 'School', 'City'])), undefined);
});

test('a refused phone number is tried once more as plain digits', async () => {
  const { tab } = await form.call('open_application', { url: url + 'fussy' });
  await save('school', 'Example College');
  const reply = await form.call('autofill', { tab });
  const got = Object.fromEntries(answered(reply));
  assert.equal(got['Mobile Phone'], '5550100000', JSON.stringify(reply));
  assert.deepEqual([got.City, got['State/Province'], got['School Name']], ['Chicago', 'Illinois', 'Example College']);
});

test('a city list that words places its own way still finds the one in the right state', async () => {
  const { tab } = await form.call('open_application', { url: url + 'places' });
  const reply = await form.call('autofill', { tab });
  assert.equal(Object.fromEntries(answered(reply)).City, 'Chicago, Illinois, USA', JSON.stringify(reply));
});

test('a company website filed under an unfamiliar category is found by searching', async () => {
  const facts = { heard_about: 'Company career websites' };
  await save('heard_about', facts.heard_about);
  const source = { id: '0-s', label: 'How Did You Hear About Us?', type: 'multi_choice', required: true, value: [], options: ['Advertising', 'Online'] };
  /** @type {any[]} */
  const asked = [];
  process.env.FORM_HOME = form.formHome;
  const { autofill } = await import('../src/mcp/autofill.js');
  const reply = await autofill(1, /** @type {any} */ ({ request: async (/** @type {string} */ name, /** @type {any} */ input) => {
    asked.push([name, input.query ?? input.answers?.[0].value]);
    if (name === 'form.search') return { options: ['Corporate Website', 'University Website'] };
    const fields = [{ ...source, value: name === 'form.fill' ? input.answers[0].value : [] }];
    const page = { tab: 1, url: 'https://example.com/', fields, buttons: [] };
    return name === 'form.fill' ? { results: [{ field: '0-s', status: 'filled' }], form: page } : page;
  } }));
  assert.deepEqual(asked, [['form.read', undefined], ['form.search', 'website'], ['form.fill', ['Corporate Website']]]);
  assert.deepEqual(reply.filled[0].value, ['Corporate Website']);
});

test("Greenhouse's education boxes and a question naming the employer are recognised", () => {
  const facts = { field_of_study: 'Finance', graduation_date: 'May 2028', heard_about: 'Company career websites' };
  const others = ['School', 'Degree'];
  assert.equal(answer('Discipline', undefined, { facts, others }), 'Finance');
  assert.equal(answer('Discipline', undefined, { facts }), undefined);
  assert.equal(answer('End date year', undefined, { facts, others }), '2028');
  assert.equal(answer('End date year', undefined, { facts, others: [...others, 'Company name'] }), undefined);
  assert.equal(answer('How did you hear about Podium?', ['Careers Page', 'LinkedIn'], { facts }), 'Careers Page');
  assert.equal(answer('How did you hear about our culture?', ['Careers Page', 'LinkedIn'], { facts }), undefined);
});

test('veteran status is recognised however it is spelled', () => {
  const options = ['I am a veteran', 'I am not a veteran', 'I do not wish to answer'];
  for (const label of ['Veterans Status', "Veteran's Status", 'Please select your veterans status']) assert.equal(answer(label, options), 'I am not a veteran', label);
});

test("the government's disability form is recognised by its choices", () => {
  const label = 'Please check one of the boxes below:';
  const options = ['Yes, I have a disability, or have had one in the past', 'No, I do not have a disability and have not had one in the past', 'I do not want to answer'];
  assert.equal(answer(label, options, { facts: { disability_status: 'No' } }), options[1]);
  assert.equal(answer(label, options, { facts: { disability_status: 'Yes' } }), options[0]);
  assert.equal(answer(label, options), options[2]);
  assert.equal(answer(label, ['Yes, I own a car', 'No'], { facts: { disability_status: 'No' } }), undefined);
});

test("an employer's named corporate website is its careers website", () => {
  const source = { facts: { heard_about: 'Company career websites' } };
  assert.equal(answer('How Did You Hear About Us?', ['TP ICAP Corporate Website', 'LinkedIn', 'Indeed'], source), 'TP ICAP Corporate Website');
  assert.equal(answer('How Did You Hear About Us?', ['Other Corporate Website', 'LinkedIn'], source), undefined);
});

test('a longer veteran question, two ways of saying no, and an employer named with "at"', () => {
  const options = ['I am a Veteran', 'I am not a Veteran.', 'I am not a protected veteran'];
  assert.equal(answer('Please select the veteran status which most accurately describes how you identify yourself.', options), 'I am not a Veteran.');
  const page = { fact: () => undefined, labels: [], employers: [{ name: 'Lozier', key: 'work_1_company' }] };
  const worked = { id: 'w', type: 'choice', label: 'Have you previously worked at Lozier?', options: YES_NO, value: '' };
  assert.equal(answerKnown(worked, page)?.value, 'Yes');
  assert.equal(answerKnown({ ...worked, label: 'Have you previously worked at Example?' }, page), undefined);
});

/** Checks many questions at once: [question, options, answer, more]. @param {[string, string[] | undefined, any, any?][]} questions */
const all = (questions) => {
  for (const [label, options, expected, more] of questions) assert.equal(answer(label, options, more), expected, label);
};

test('a degree with its subject after it, and a school listed with its address, are recognised', () => {
  const cs = { facts: { degree: 'B.S. Computer Science, Minor in Economics' } };
  all([
    ['Degree', ['BA', 'BS', 'BSE'], 'BS', cs],
    ['Degree', ['Associates', 'Bachelors', 'Masters'], 'Bachelors', cs],
    ['Degree', ["Bachelor's Degree", "Master's Degree"], "Bachelor's Degree", cs],
    ['Degree', ['Bachelor of Arts', 'Bachelor of Science'], 'Bachelor of Science', cs],
    ['Degree', ['BA', 'BS'], undefined, { facts: { degree: 'B.S.E. Mechanical' } }],
    ['Degree', ['BA', 'BS'], undefined, { facts: { degree: 'BS and MBA' } }],
  ]);
  const school = { facts: { school: 'University of Iowa' } };
  const full = 'University of Iowa United States uiowa.edu';
  all([
    ['School', ['University of Northern Iowa United States uni.edu', full], full, school],
    ['School', ['University of Iowa Online United States', 'Iowa State University'], undefined, school],
  ]);
});

test('graduation dates are matched however the choices are worded', () => {
  const facts = { graduation_date: '2028-05-01' };
  const others = ['School', 'Degree'];
  all([
    ['End date month', ['April', 'May', 'June'], 'May', { facts, others }],
    ['End date month', ['April', 'May', 'June'], undefined, { facts, others: [...others, 'Company'] }],
    ['End date year', ['2027', '2028'], '2028', { facts, others }],
    ['When do you expect to graduate?', ['December 2027', 'May/June 2028'], 'May/June 2028', { facts }],
    ['What is your expected graduation date?', ['Fall 2027', 'Spring 2028'], 'Spring 2028', { facts }],
    ['Expected graduation date', ['April/May 2028', 'May/June 2028'], undefined, { facts }],
    ['Expected graduation date', ['May 2028 or later', 'Before May 2028'], undefined, { facts }],
  ]);
});

test('longer questions about working in the United States keep their meaning', () => {
  const citizen = { facts: { us_citizen: 'Yes' } };
  const long = 'Do you now or will you in the future require immigration sponsorship by the company for continued work-authorization in the US?';
  const visas = 'Will you now or in the future require visa sponsorship (e.g., H-1B, TN, OPT, CPT) to work in the United States?';
  all([
    ['Are you authorized to work for Formlabs in the United States?', YES_NO, 'Yes'],
    ['Are you legally authorized to work in the United States for all employers?', YES_NO, 'Yes'],
    [long, YES_NO, 'No'],
    [long, YES_NO, 'Yes', { facts: { sponsorship_future: 'Yes' } }],
    [visas, YES_NO, undefined],
    [visas, YES_NO, 'No', citizen],
    ['Are you on EAD, OPT or CPT? Or need a H-1B visas transfer?', YES_NO, 'No', citizen],
    ['Are you on EAD, OPT or CPT? Or need a H-1B visas transfer?', YES_NO, undefined],
    ['Are you a U.S. citizen, permanent resident, refugee or asylee?', YES_NO, 'Yes', citizen],
    ['Are you a U.S. Person as defined by ITAR?', YES_NO, 'Yes', citizen],
    ['Are you a U.S. Person as defined by ITAR?', YES_NO, undefined],
    ['Are you a U.S. Person as defined by ITAR?', YES_NO, undefined, { facts: { us_citizen: 'No' } }],
    ['Citizenship/Employment Eligibility', ['U.S. Citizen/Permanent Resident', 'Non-citizen'], 'U.S. Citizen/Permanent Resident', citizen],
    ['Are you a U.S. citizen and not a citizen of any other country?', YES_NO, undefined, citizen],
    ['Will you now or in the future require sponsorship or relocation help in the US?', YES_NO, undefined],
    ['Do you now, or will you in the future, not require sponsorship in the US?', YES_NO, undefined],
    ['Are you authorized to work for any employer in Canada?', YES_NO, undefined],
  ]);
  const here = 'Are you legally authorized to work in the country where this job is based?';
  const asked = { id: 'q', label: here, type: 'yes_no', value: '' };
  const page = { fact: (/** @type {string} */ key) => FACTS[key], labels: [plain(here), 'based in the united states'] };
  assert.equal(answerKnown(asked, page), undefined, 'nothing says which country');
  assert.equal(answerKnown(asked, { ...page, jobCountry: 'US' })?.value, 'Yes');
});

test('availability is only confirmed when every demand follows from a Saved Fact', () => {
  const facts = { onsite_work: 'Yes', full_time_hours: 'Yes', onsite_five_days: 'Yes', relocation: 'Yes', availability_start: '2027-05-17', availability_end: '2027-08-20' };
  const free = { facts };
  const without = (/** @type {string} */ key) => ({ facts: { ...facts, [key]: '' } });
  all([
    ['Are you available to work full-time (40 hours per week)?', YES_NO, 'Yes', free],
    ['Are you available to work full-time (40 hours per week)?', YES_NO, undefined, without('full_time_hours')],
    ['Are you able to work on-site 5 days a week?', YES_NO, 'Yes', free],
    ['Are you able to work on-site 5 days a week?', YES_NO, undefined, without('onsite_five_days')],
    ['Are you able to work in our Chicago office three days per week?', YES_NO, 'Yes', without('relocation')],
    ['Are you available to work onsite in Laramie, WY from June 14th to August 13th?', YES_NO, 'Yes', free],
    ['Are you available to work onsite in Laramie, WY from June 14th to August 13th?', YES_NO, undefined, without('relocation')],
    ['Are you available to work onsite in Laramie, WY from May 1st to August 13th?', YES_NO, undefined, free],
    ['Are you able to participate in the full 12-week internship during May–August of 2027?', YES_NO, 'Yes', free],
    ['Are you able to participate in the full 14-week internship during May–August of 2027?', YES_NO, undefined, free],
    ['Are you available for the full duration of the internship in summer 2027?', YES_NO, 'Yes', free],
    ['Are you available for the full duration of the internship in summer 2028?', YES_NO, undefined, free],
    ['This is a hybrid internship, with 2 days per week in our Lincoln office. Will this work for you?', YES_NO, 'Yes', free],
    ['Are you able to work full-time without a stipend?', YES_NO, undefined, free],
    ['Are you unable to work full-time?', YES_NO, undefined, free],
    ['Are you available for the dates indicated above?', YES_NO, undefined, free],
    ['Are you willing and able to relocate?', YES_NO, 'Yes', free],
    ['Are you willing to relocate to Austin?', YES_NO, 'Yes', free],
    ['Are you willing to relocate to Austin at your own expense?', YES_NO, undefined, free],
    ['Are you willing to relocate to Austin?', YES_NO, undefined],
  ]);
});

test('more ways to ask for contact details, sources, studies and pay', () => {
  const facts = { portfolio: 'https://ada.example', academic_level: 'Senior', school: 'Example College', degree: 'BS', graduation_date: '2090-05-01', heard_about: 'Company career websites', salary_expectation: '$30 an hour', start_date: 'June 2027' };
  const contact = { facts, others: ['First name', 'Email'] };
  all([
    ['Re-enter Email', undefined, 'ada@example.com'], ['Website/Portfolio', undefined, facts.portfolio, contact],
    ['What country do you currently live in?', undefined, 'United States'], ['Current Country', undefined, 'United States'],
    ['Current location', undefined, 'Chicago, Illinois', contact], ['Location', undefined, 'Chicago, Illinois', contact],
    ['Location', undefined, undefined, { facts, others: ['First name', 'Company'] }],
    ['State', ['IA', 'IL', 'IN'], 'IL'],
    ['Ethnicity/Race', ['Asian', 'White'], 'White'],
    ['Please select the gender which most accurately describes how you identify yourself.', ['Male', 'Female'], 'Female'],
    ['Are you 18 years of age or older?', YES_NO, 'Yes'], ['Are you currently at least eighteen years old?', YES_NO, 'Yes'],
    ['Are you in your final year of undergraduate studies?', YES_NO, 'Yes', contact],
    ['Are you currently enrolled in a degree program?', YES_NO, 'Yes', contact],
    ['Are you currently enrolled in a degree program?', YES_NO, undefined, { facts: { ...facts, graduation_date: '2020-05-01' } }],
    ['Where did you hear about this internship?', ['Company website', 'LinkedIn'], 'Company website', contact],
    ['Desired salary range', undefined, '$30 an hour', contact], ['Desired annual salary', undefined, undefined, contact],
    ['When can you start?', undefined, 'June 2027', contact],
    ['Mobile Phone', undefined, '+1 555 010 0000'], ['Mobile Phone', undefined, undefined, { facts: { phone_type: 'Landline' } }],
  ]);
});

test('an answer never implies a more specific identity, skill or commitment', () => {
  assert.equal(answer('Gender', ['Cisgender woman', 'Man'], { facts: { transgender: 'Yes' } }), undefined);
  assert.equal(answer('Race', ['White (Not Hispanic or Latino)', 'Other'], { facts: { hispanic_latino: '' } }), undefined);
  assert.equal(answer('Will you now or in the future require sponsorship?', YES_NO, { facts: { sponsorship_now: 'yes' } }), 'Yes');
  const facts = { onsite_work: 'Yes', relocation: 'Yes', onsite_five_days: 'Yes', gpa: '3.5', graduation_date: '2020-05' };
  assert.equal(answer('Can you work on site 7 days per week?', YES_NO, { facts }), undefined);
  assert.equal(answer('Can you work in rotating shifts?', YES_NO, { facts }), undefined);
  assert.equal(answer('If you are a current student, GPA', undefined, { facts }), undefined);
  const skills = { id: 's', label: 'Skills', type: 'multi_choice', options: ['C#', 'Java'], value: [] };
  assert.equal(answerKnown(skills, { fact: () => 'C++', labels: [] }), undefined);
});
