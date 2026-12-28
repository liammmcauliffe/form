import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { field, startForm } from './harness.js';
import { startPractice } from './practice/server.js';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startPractice>>} */
let practice;
before(async () => {
  [form, practice] = await Promise.all([startForm(), startPractice()]);
});
after(async () => {
  await form?.close();
  await practice?.close();
});

const open = (/** @type {string} */ path) => form.call('open_application', { url: `${practice.url}/${path}` });

/** Fills fields by label and returns the statuses with the full reply. @param {any} page @param {Record<string, any>} answers */
async function fill(page, answers) {
  const reply = await form.call('fill_form', {
    tab: page.tab,
    answers: Object.entries(answers).map(([label, value]) => ({ field: field(page, label).id, value })),
  });
  return { ...reply, statuses: reply.results.map((/** @type {any} */ result) => result.status) };
}

/** Presses the site's own submit button and returns what the site received. @param {string} job @param {any} [frame] */
async function submitted(job, frame = form.page(job)) {
  // Playwright joins tabs that Chrome opened a moment late, and can then mistake a hidden frame's
  // request for the whole page navigating. Its own click would wait for that forever.
  await frame.locator('button:has-text("Submit"), button:has-text("Send")').dispatchEvent('click');
  return practice.arrival(job);
}

const outline = (/** @type {any} */ page) => page.fields.map((/** @type {any} */ f) => [f.label, f.type, f.required]);

test('a Greenhouse application is read with every kind of question', async () => {
  const page = await open('greenhouse/GH-read?questions=all');
  assert.deepEqual(outline(page), [
    ['First Name', 'text', true],
    ['Last Name', 'text', true],
    ['Email', 'text', true],
    ['Phone', 'text', false],
    ['Country', 'choice', true],
    ['State or province', 'search', false],
    ['Location (City)', 'search', true],
    ['Website', 'text', false],
    ['Preferred name', 'text', false],
    ['Will you now or in the future require sponsorship?', 'choice', true],
    ['Which languages do you use?', 'multi_choice', false],
    ['Which offices could you work from?', 'multi_choice', true],
    ['Years of experience', 'choice', false],
    ['Why do you want to work here?', 'long_text', false],
  ]);
  assert.deepEqual(field(page, 'Country').options, ['Canada', 'United Kingdom', 'United States', 'United States Minor Outlying Islands']);
  assert.deepEqual(field(page, 'Which offices could you work from?').options, ['Berlin', 'London', 'Remote']);
  assert.equal(field(page, 'Website').description, 'Include the full address, starting with https://');
});

test('a Greenhouse application can be completed', async () => {
  const page = await open('greenhouse/GH-fill?questions=all');
  const filled = await fill(page, {
    'First Name': 'Ada', 'Last Name': 'Lovelace', Email: 'ada@example.com', Phone: '+1 555 010 9999',
    Country: 'united states', 'Location (City)': 'San Francisco, California, United States',
    'Preferred name': 'Countess', 'Will you now or in the future require sponsorship?': 'Yes',
    'Which languages do you use?': ['C++', 'Go'], 'Which offices could you work from?': ['London', 'Remote'],
    'Years of experience': '> 10 years',
  });
  assert.deepEqual(filled.statuses, Array(11).fill('filled'));
  assert.equal(field(filled, 'Country').value, 'United States');
  assert.deepEqual(field(filled, 'Which languages do you use?').value, ['C++', 'Go']);
  assert.deepEqual(field(filled, 'State or province').options, ['California', 'Texas']);

  const visa = field(filled, 'Which visa do you hold?');
  assert.deepEqual(filled.appeared, [visa.id]);
  await fill(filled.form, { 'Which visa do you hold?': 'H-1B', 'State or province': 'Texas' });
  assert.deepEqual(await submitted('GH-fill'), {
    first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com', phone: '+1 555 010 9999',
    country: 'United States', 'candidate-location': 'San Francisco, California, United States', nickname: 'Countess',
    sponsorship: 'Yes', languages: ['C++', 'Go'], offices: ['London', 'Remote'], experience: '> 10 years',
    visa: 'H-1B', state: 'Texas',
  });
});

test('answers can be changed, cleared and filled twice', async () => {
  const page = await open('greenhouse/GH-change?questions=all');
  const first = await fill(page, {
    Country: 'Canada', 'Which languages do you use?': ['C', 'C#'], 'Which offices could you work from?': ['Berlin', 'London'],
    'Preferred name': 'Ada', 'Years of experience': '5-10 years', Website: 'https://a.example',
  });
  assert.deepEqual(first.statuses, Array(6).fill('filled'));
  const second = await fill(page, {
    Country: 'United Kingdom', 'Which languages do you use?': ['C#', 'TypeScript'], 'Which offices could you work from?': ['London'],
    'Preferred name': 'Grace', 'Years of experience': '5-10 years', Website: '',
  });
  assert.deepEqual(second.statuses, ['filled', 'filled', 'filled', 'filled', 'filled', 'empty']);
  const third = await fill(page, { 'Which languages do you use?': [], 'Years of experience': '' });
  assert.deepEqual(third.statuses, ['empty', 'empty']);
  assert.deepEqual(await submitted('GH-change'), {
    country: 'United Kingdom', languages: [], offices: ['London'], nickname: 'Grace', experience: '', website: '',
  });
});

test('an answer with no matching option is never replaced by a near one', async () => {
  const page = await open('greenhouse/GH-nomatch?questions=all');
  const { results, form: now } = await fill(page, {
    Country: 'United', 'Years of experience': '5 years', 'Which languages do you use?': ['Go', 'Rust'],
    'Which offices could you work from?': ['London', 'Paris'], 'Location (City)': 'Springfield',
  });
  assert.deepEqual(results.map((/** @type {any} */ r) => [r.status, r.options]), [
    ['no_match', ['Canada', 'United Kingdom', 'United States', 'United States Minor Outlying Islands']],
    ['no_match', ['< 5 years', '5-10 years', '> 10 years']],
    ['no_match', ['C', 'C++', 'C#', 'Go', 'TypeScript']],
    ['no_match', ['Berlin', 'London', 'Remote']],
    ['no_match', ['Springfield, Illinois, United States', 'Springfield, Missouri, United States']],
  ]);
  assert.deepEqual(now.fields.map((/** @type {any} */ f) => f.value).filter((/** @type {any} */ v) => v.length), []);
});

test('the Bot can search a list that loads as you type', async () => {
  for (const [path, label] of [
    ['greenhouse/GH-search?questions=all', 'Location (City)'],
    ['lever/LV-search', 'Current location'],
    ['ashby/AS-search', 'Where do you plan on working from?'],
  ]) {
    const page = await open(path);
    const { id, type } = field(page, label);
    assert.equal(type, 'search', path);
    const found = await form.call('search_options', { tab: page.tab, field: id, query: 'London' });
    assert.deepEqual(found, { field: id, options: ['London, England, United Kingdom', 'London, Ontario, Canada'] });
    const none = await form.call('search_options', { tab: page.tab, field: id, query: 'Atlantis' });
    assert.deepEqual(none.options, []);
    const filled = await fill(page, { [label]: 'London, Ontario, Canada' });
    assert.deepEqual(filled.statuses, ['filled']);
    assert.equal(field(filled, label).value, 'London, Ontario, Canada');
  }
});

test('Lever Select2 school picker keeps the question and submits the selected college', async () => {
  const page = await open('lever/LV-school');
  const label = 'Which school do you attend?';
  const school = field(page, label);
  assert.equal(school.required, true);
  assert.equal(school.value, '');
  assert.equal(school.optionsTotal, 151);
  const found = await form.call('search_options', { tab: page.tab, field: school.id, query: 'College 143' });
  assert.deepEqual(found.options, ['College 143']);
  assert.deepEqual((await fill(page, { [label]: 'College 143' })).statuses, ['filled']);
  const site = form.page('LV-school');
  assert.equal(await site.locator('#school-value').innerText(), 'College 143');
  assert.equal(await site.evaluate(() => new FormData(document.forms[0]).get('school')), 'College 143');
  assert.deepEqual((await fill(page, { [label]: 'Unknown College' })).statuses, ['no_match']);
});

test('a Lever application can be read and completed', async () => {
  const page = await open('lever/LV-fill');
  assert.deepEqual(outline(page), [
    ['Full name', 'text', true],
    ['Email', 'text', true],
    ['Phone', 'text', false],
    ['Current location', 'search', true],
    ['LinkedIn URL', 'text', false],
    ['GitHub URL', 'text', false],
    ['Language Skill(s) (Check all that apply)', 'multi_choice', true],
    ['Preferred Name | What would you like us to call you?', 'text', false],
    ['Are you legally authorized to work in the country for which you are applying?', 'yes_no', true],
    ['When could you start?', 'choice', false],
    ['Which university did you last attend?', 'choice', true],
    ['What are you most proud of?', 'long_text', false],
    ['Additional information', 'long_text', false],
    ['Keep my details for future jobs', 'checkbox', false],
  ]);
  assert.equal(field(page, 'When could you start?').description, 'A rough idea is fine.');
  const university = field(page, 'Which university did you last attend?');
  assert.equal(university.optionsTotal, 151);
  assert.equal(university.options.length, 100);
  const found = await form.call('search_options', { tab: page.tab, field: university.id, query: 'not listed' });
  assert.deepEqual(found.options, ['Other (School Not Listed)']);

  const filled = await fill(page, {
    'Full name': 'Ada Lovelace', Email: 'ada@example.com', 'Current location': 'San Diego, California, United States',
    'Language Skill(s) (Check all that apply)': ['English (ENG)', 'French (FRA)'],
    'Are you legally authorized to work in the country for which you are applying?': true,
    'When could you start?': 'within a month', 'Which university did you last attend?': 'Other - school not listed',
    'What are you most proud of?': 'One.\nTwo.', 'Keep my details for future jobs': true,
  });
  assert.deepEqual(filled.statuses, Array(9).fill('filled'));
  const again = await fill(page, {
    'Language Skill(s) (Check all that apply)': ['Other'],
    'Are you legally authorized to work in the country for which you are applying?': 'No',
    'Keep my details for future jobs': false,
  });
  assert.deepEqual(again.statuses, ['filled', 'filled', 'filled']);
  assert.deepEqual(await submitted('LV-fill'), {
    name: 'Ada Lovelace', email: 'ada@example.com', phone: '', location: 'San Diego, California, United States',
    selectedLocation: '{"name":"San Diego, California, United States"}', 'urls[LinkedIn]': '', 'urls[GitHub]': '',
    'cards[1][field0]': 'Other', 'cards[1][field1]': '', 'cards[2][field0]': 'No', 'cards[2][field1]': 'Within a month',
    'cards[3][field0]': 'Other (School Not Listed)', 'cards[4][field0]': 'One.\r\nTwo.', comments: '',
  });
});

test('an Ashby application can be read and completed', async () => {
  const page = await open('ashby/AS-fill');
  assert.deepEqual(outline(page), [
    ['Legal Name', 'text', true],
    ['Email', 'text', true],
    ['Where do you plan on working from?', 'search', true],
    ['How did you hear about us?', 'choice', false],
    ['Are you able to commute to our London office?', 'yes_no', true],
    ['Which level fits you best?', 'choice', false],
    ['Which tools have you used?', 'multi_choice', true],
    ['Earliest start date', 'date', false],
    ['Describe a recent project', 'long_text', false],
  ]);
  assert.equal(field(page, 'Which level fits you best?').description, 'We use this to choose your interviewers.');
  assert.deepEqual(field(page, 'How did you hear about us?').options, ['A friend', 'Job board', 'LinkedIn']);
  const filled = await fill(page, {
    'Legal Name': 'Ada Lovelace', Email: 'ada@example.com',
    'Where do you plan on working from?': 'New York, New York, United States', 'How did you hear about us?': 'job board',
    'Are you able to commute to our London office?': 'No', 'Which level fits you best?': 'Mid level',
    'Which tools have you used?': ['Figma', 'Framer'], 'Earliest start date': '2026-09-01', 'Describe a recent project': 'An engine.',
  });
  assert.deepEqual(filled.statuses, Array(9).fill('filled'));
  assert.deepEqual(filled.appeared, [field(filled, 'Tell us where you would work instead').id]);
  const again = await fill(filled.form, {
    'Are you able to commute to our London office?': true, 'How did you hear about us?': 'LinkedIn',
    'Which tools have you used?': ['Sketch'], 'Which level fits you best?': 'Senior',
  });
  assert.deepEqual(again.statuses, Array(4).fill('filled'));
  assert.deepEqual(await submitted('AS-fill'), {
    _systemfield_name: 'Ada Lovelace', _systemfield_email: 'ada@example.com',
    _systemfield_location: 'New York, New York, United States', source: 'LinkedIn', commute: true,
    level: ['Senior'], tools: ['Sketch'], start: '2026-09-01', project: 'An engine.',
  });
});

test('an unfamiliar form can be read and completed', async () => {
  const page = await open('plain/PL-fill');
  assert.deepEqual(outline(page), [
    ['Your name', 'text', true],
    ['Town', 'text', false],
    ['Badge number', 'text', false],
    ['Mobile:', 'text', false],
    ['Hours per week:', 'text', false],
    ['Date of birth', 'date', false],
    ['Available from', 'date', false],
    ['Which shift?', 'choice', false],
    ['Shop', 'choice', false],
    ['Days you can work', 'multi_choice', false],
    ['Role', 'choice', false],
    ['About you', 'long_text', false],
    ['Which machines can you use?', 'multi_choice', false],
    ['Own page', 'text', false],
    ['Interview slot', 'text', false],
    ['Do you smoke?', 'yes_no', false],
    ['I have a driving licence', 'checkbox', false],
    ['Greeting', 'text', false],
  ]);
  assert.deepEqual(field(page, 'Which shift?').options, ['Morning', 'Evening']);
  const filled = await fill(page, {
    'Your name': 'Ada', 'Mobile:': '555 010 9999', 'Hours per week:': 20, 'Date of birth': '1990-12-10', 'Available from': '2026-09-01',
    'Which shift?': 'Evening', Shop: 'South', 'Days you can work': ['Monday', 'Wednesday'], Role: 'Baker',
    'About you': 'I like bread.', 'I have a driving licence': true, 'Which machines can you use?': ['Mixer'],
  });
  assert.deepEqual(filled.statuses, Array(12).fill('filled'));
  assert.equal(field(filled, 'Available from').value, '2026-09-01');
  assert.deepEqual((await fill(filled.form, { 'Years driving': '7', 'Days you can work': ['Tuesday'], Role: 'Cashier' })).statuses, Array(3).fill('filled'));
  assert.equal(await form.page('PL-fill').locator('#about').innerText(), 'I like bread.');
  assert.deepEqual(await submitted('PL-fill'), {
    who: 'Ada', town: '', mobile: '555 010 9999', hours: '20', born: '1990-12-10', from: '09/01/2026', shift: '2', shop: 'South',
    days: 'Tuesday', role: 'Cashier', mixer: 'on', page: '', slot: '', licence: 'on', years: '7', greeting: '', url: '', site: '', extra: '',
  });
});

test('Form reports what the page kept, not what it sent', async () => {
  const page = await open('plain/PL-refuse');
  const { results } = await fill(page, {
    Greeting: 'Good day', Town: 'A town with a very long name', 'Hours per week:': 'plenty', 'Badge number': '7', 'Date of birth': 'last May',
    'Own page': 'my page', 'Interview slot': 'Monday', 'Do you smoke?': 'No',
  });
  assert.deepEqual(results.map((/** @type {any} */ r) => [r.status, r.message]), [
    ['rejected', 'The page now holds "Hello" instead.'],
    ['rejected', 'This field takes at most 12 characters. Send a shorter answer.'],
    ['empty', "The page didn't keep that answer. Try again, or ask the Applicant to fill it."],
    ['rejected', 'The page has this field turned off. It may depend on another answer.'],
    ['rejected', 'Send this as YYYY-MM-DD.'],
    ['rejected', 'The page says: Please enter a URL.'],
    ['not_understood', "Form can't type in this field. Ask the Applicant to fill it."],
    ['not_understood', "Form pressed the button, but the page doesn't show which one is chosen. Ask the Applicant to check it."],
  ]);
  const job = await open('greenhouse/GH-error');
  const bad = await fill(job, { Email: 'ada' });
  assert.equal(bad.results[0].status, 'rejected');
  assert.equal(field(bad, 'Email').error, 'Enter a valid email address.');
  const good = await fill(job, { Email: 'ada@example.com' });
  assert.deepEqual(good.statuses, ['filled']);
  assert.equal(field(good, 'Email').error, undefined);
});

test('an application embedded in an employer page can be completed', async () => {
  const page = await open('employer/EM-embed');
  assert.deepEqual(page.fields.filter((/** @type {any} */ f) => f.label === 'Your name'), []);
  assert.equal(field(page, 'Newsletter email').type, 'text');
  const filled = await fill(page, {
    'First Name': 'Ada', Country: 'Canada', 'Location (City)': 'London, Ontario, Canada', 'Which offices could you work from?': ['Remote'],
  });
  assert.deepEqual(filled.statuses, Array(4).fill('filled'));
  const frame = form.page('EM-embed').frames().find((/** @type {any} */ candidate) => candidate.url().includes('/greenhouse/'));
  assert.deepEqual(await submitted('EM-embed', frame), {
    first_name: 'Ada', country: 'Canada', 'candidate-location': 'London, Ontario, Canada', offices: ['Remote'],
  });
});

test('an answer undone by a later one is not reported as filled', async () => {
  const page = await open('greenhouse/GH-undone?questions=all');
  const first = await fill(page, { Country: 'United States', 'Will you now or in the future require sponsorship?': 'Yes' });
  const second = await fill(first.form, {
    'State or province': 'Texas', 'Which visa do you hold?': 'H-1B', Country: 'Canada', 'Will you now or in the future require sponsorship?': 'No',
  });
  assert.deepEqual(second.statuses, ['empty', 'not_found', 'filled', 'filled']);
  assert.deepEqual(field(second, 'State or province').options, ['Ontario', 'Quebec']);
});

test('a question answered twice in one go is checked against each answer', async () => {
  const page = await open('plain/P-twice');
  const town = field(page, 'Town').id;
  const { results } = await form.call('fill_form', { tab: page.tab, answers: [{ field: town, value: 'Leeds' }, { field: town, value: 'York' }] });
  assert.deepEqual(results.map((/** @type {any} */ { field: id, status }) => [id, status]), [[town, 'rejected'], [town, 'filled']]);
});

test('ids from an earlier page never reach a field on the next one', async () => {
  const page = await open('plain/PL-ids');
  await form.page('PL-ids').goto(`${practice.url}/lever/LV-ids`);
  const { results } = await fill(page, { 'Your name': 'Ada' });
  assert.equal(results[0].status, 'not_found');
  assert.equal(await form.page('LV-ids').locator('[name=name]').inputValue(), '');
});

test('filling works in a tab the Applicant is not looking at', async () => {
  const page = await open('greenhouse/GH-behind?questions=all');
  // Playwright makes every tab act as if it's in front. Turn that off for this one.
  const session = await form.browser.newCDPSession(form.page('GH-behind'));
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await form.browser.newPage();
  const filled = await fill(page, { 'First Name': 'Ada', Country: 'Canada', 'Which languages do you use?': ['Go'], 'Location (City)': 'San Diego, California, United States' });
  assert.deepEqual(filled.statuses, Array(4).fill('filled'));
  assert.equal(await form.page('GH-behind').evaluate(() => document.hasFocus()), false);
  // The site checks an email address when you leave the box, which Chrome doesn't report in the background.
  assert.deepEqual((await fill(page, { Email: 'ada' })).statuses, ['rejected']);
});

test('questions that arrive after a CAPTCHA are waited for', async () => {
  const page = await open('ashby/AS-captcha?captcha=hcaptcha');
  assert.equal(page.checks[0].solved, false);
  assert.ok(field(page, 'Legal Name'));
});

test('an error about the old answer does not count against the new one', async () => {
  const page = await open('greenhouse/GH-stale?fussy');
  const phone = field(page, 'Phone').id;
  await form.call('fill_form', {
    tab: page.tab,
    answers: Object.entries({ 'First Name': 'Ada', 'Last Name': 'Lovelace', Email: 'ada@example.com', Phone: '3125550142' }).map(([label, value]) => ({ field: field(page, label).id, value })),
  });
  const site = form.page('greenhouse/GH-stale');
  await site.getByRole('button', { name: 'Submit application' }).click();
  await site.getByText('Enter a valid phone number').waitFor();
  const again = async (/** @type {string} */ value) => (await form.call('fill_form', { tab: page.tab, answers: [{ field: phone, value }] })).results[0];
  assert.equal((await again('3125550142')).status, 'rejected');
  const better = await again('+13125550142');
  assert.equal(better.status, 'filled');
  assert.match(better.message, /from before this answer/);
});

test('a search that finds nothing says what to try next', async () => {
  const page = await open('lever/LV-nothing?questions=all');
  const list = page.fields.find((/** @type {any} */ item) => item.optionsTotal > 100);
  const found = await form.call('search_options', { tab: page.tab, field: list.id, query: 'zzz' });
  assert.deepEqual(found.options, []);
  assert.match(found.message, /Other/);
});
