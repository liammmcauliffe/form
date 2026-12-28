/** Problems found by applying to real jobs, each on a small page built the way that site builds it. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loginSite } from '../extension/shared/login-site.js';
import { findConflicts } from '../src/mcp/conflicts.js';
import { firstDay } from '../src/mcp/dates.js';
import { plain } from '../src/mcp/known-questions.js';
import { needsDecision } from '../src/mcp/sensitive.js';
import { field, startForm } from './harness.js';

const NOTICE = 'you agree to our Terms of Service and acknowledge our Privacy Notice.';
const box = (/** @type {string} */ label, more = '') => `<label>${label}<input ${more}></label>`;
const names = box('First Name*', 'required') + box('Email*', 'type=email required');

/** A calendar the way component libraries draw one: a month at a time, with the days of the months beside it. */
const calendarScript = `
  function calendar(input, chosen) {
    const write = () => { if (chosen) input.value = chosen.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }); };
    write();
    input.onclick = () => {
      document.querySelector('.pop')?.remove();
      const pop = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'pop' }));
      let month = new Date((chosen ?? new Date()).getFullYear(), (chosen ?? new Date()).getMonth(), 1);
      const draw = () => {
        const first = new Date(month); first.setDate(1 - month.getDay());
        const days = Array.from({ length: 42 }, (_, index) => { const day = new Date(first); day.setDate(first.getDate() + index); return day; });
        pop.innerHTML = '<div><button type=button aria-label="Previous month">‹</button><span>' + month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) + '</span><button type=button aria-label="Next month">›</button></div><div class=days></div>';
        const [back, forward] = pop.querySelectorAll('button');
        back.onclick = () => { month.setMonth(month.getMonth() - 1); draw(); };
        forward.onclick = () => { month.setMonth(month.getMonth() + 1); draw(); };
        for (const day of days) {
          const cell = pop.lastElementChild.appendChild(Object.assign(document.createElement('button'), { type: 'button', textContent: day.getDate() }));
          cell.onclick = () => { chosen = day; write(); input.dispatchEvent(new Event('change', { bubbles: true })); pop.remove(); };
        }
      };
      draw();
    };
  }`;

/**
 * Tesla's calendar: the buttons to the months before and after are named after them, and nothing gives
 * a button a type. `pair` shows two months, each under its name, and `bare` never names the month on show.
 */
const namedMonths = (/** @type {'one' | 'pair' | 'bare'} */ kind) => `<form>${names}
  <label for=start>When are you available to start an internship?*</label><div><input id=start readonly required placeholder="Select a date"></div>
  <label for=grad>What is your anticipated graduation date?</label><div><input id=grad readonly placeholder="Select a date"></div>
  <button type=button onclick="moved.value++">Previous</button><button type=button onclick="moved.value++">Next</button><button>Submit application</button></form>
  <output id=moved></output><script>
  moved.value = 0; let sent = 0; document.querySelector('form').onsubmit = (event) => { event.preventDefault(); sent++; document.body.dataset.sent = sent; };
  for (const input of [start, grad]) input.onclick = () => {
    if (document.querySelector('.x1')) document.querySelector('.x1').remove();
    const pop = document.querySelector('form').insertBefore(document.createElement('div'), input.form.children[2]); pop.className = 'x1';
    const month = new Date(2026, 11, 1), name = (by) => new Date(month.getFullYear(), month.getMonth() + by, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const draw = () => {
      const count = ${kind === 'pair'} ? 2 : 1;
      pop.innerHTML = '<div><button>' + name(-1) + '</button><button>' + name(count) + '</button></div>' + Array.from({ length: count }, (_, at) => '<section>' + (${kind === 'bare'} ? '' : '<h4>' + name(at) + '</h4>') + '<div class=days></div></section>').join('');
      const [back, forward] = pop.querySelectorAll('button');
      const go = (by) => (event) => { event.preventDefault(); month.setMonth(month.getMonth() + by); draw(); };
      back.onclick = go(-1); forward.onclick = go(1);
      pop.querySelectorAll('.days').forEach((days, at) => {
        const last = new Date(month.getFullYear(), month.getMonth() + at + 1, 0);
        for (let day = 1; day <= last.getDate(); day++) {
          const cell = days.appendChild(Object.assign(document.createElement('button'), { textContent: day }));
          cell.onclick = (event) => { event.preventDefault(); input.value = (last.getMonth() + 1) + '/' + day + '/' + last.getFullYear(); pop.remove(); };
        }
      });
    };
    draw();
  };</script>`;

/** @type {Record<string, string>} */
const PAGES = {
  // A job, with everything else a career site puts around it.
  isolation: `<main><h1>Baker</h1><p>Bake bread.</p><a href="/clean" class=btn>Apply Now</a></main>
    <form><h3>Sign up for job alerts</h3>${box('Email')}${box('First Name')}<button>Sign up</button></form>
    <form><h2>Contact us</h2><p>What can we help you with?</p>${box('Full name')}${box('Email')}<textarea aria-label="Comments / Questions"></textarea><button>Send message</button></form>
    <div class="newsletter-box">${box('Email')}<button>Join</button></div>
    <label>Link to this job<input readonly value="https://example.com/job"></label>
    <div id="cookie-banner"><label><input type=checkbox>Marketing cookies</label></div>
    <label><input type=checkbox>Show Map</label><label>Language<select><option>English</option><option>Français</option></select></label>`,
  clean: `<main><h1>Baker</h1><form>${names}<label>Language<select><option></option><option>English</option></select></label><button>Submit application</button></form></main>`,

  // A notice that names one button.
  notice: `<main><form onsubmit="event.preventDefault(); document.body.innerHTML = '<h1>Thank you for applying</h1>'">${names}
    <button type=button onclick="this.after('Saved')">Next</button><p>By clicking “Submit application”, ${NOTICE}</p><button>Submit application</button></form></main>`,
  applying: `<main><h1>Baker</h1><p>By applying, ${NOTICE}</p><a href="/clean" class=btn>Apply Now</a></main>`,
  signup: `<main><form onsubmit="event.preventDefault(); document.body.innerHTML = '<h1>My Information</h1><label>First Name<input></label><textarea></textarea>'"><h1>Create your account</h1>
    <label>Email<input type=email></label><label>Password<input type=password autocomplete=new-password></label><p>By creating an account, ${NOTICE}</p><button>Create account</button></form></main>`,

  // Workable: the box around each answer has the role, and only the hidden radio button's label takes a click.
  toggles: `<form>${names}<fieldset role=radiogroup aria-labelledby=q><span id=q>Are you authorized to work in the US?*</span>
    ${['YES', 'NO'].map((word) => `<div role=radio aria-checked=false tabindex=0 aria-labelledby="l${word}"><input type=radio name=auth id="r${word}" value="${word}" style="position:absolute;opacity:0"><label for="r${word}" id="l${word}">${word}</label></div>`).join('')}
    </fieldset><button>Submit application</button></form>`,
  // Comeet: links in a menu for a dropdown, a signature named only by the terms above it, and a dialing code shown twice.
  comeet: `<form>${names}
    <fieldset><legend>Choose answer for Veteran Status</legend><a href="" aria-haspopup=true onclick="event.preventDefault(); this.nextElementSibling.hidden = false"><span>Choose</span></a>
      <ul hidden>${['Yes, I am a protected veteran', 'No, I am not a protected veteran', 'I prefer not to answer'].map((word) => `<li><a href="" onclick="event.preventDefault(); this.closest('fieldset').querySelector('span').textContent = this.textContent; this.closest('ul').hidden = true">${word}</a></li>`).join('')}</ul></fieldset>
    <fieldset><legend>Authorization *</legend><p>The facts set forth in this application are true and complete.</p><p>Signature (type name)</p><input required></fieldset>
    <button type=button>ALL JOBS</button><button>Submit application</button></form>`,
  // Rippling: three boxes for a date, named only "month", "day" and "year".
  dates: `<form>${names}<div><div><p>Start date</p><div><input placeholder=Month><input placeholder=Year></div></div><div><p>End date</p><div><input placeholder=Month><input placeholder=Year></div></div></div>
    <label><input type=checkbox>I agree to receive text messages about my application</label><button>Submit application</button></form>`,
  // A list that opens on "No answer", one the Applicant changed, and boxes the page keeps off.
  defaults: `<form>${names}<label>Gender<select><option>Male</option><option>Female</option><option selected>No answer</option></select></label>
    <label>City<input disabled></label><label>Veteran status<select><option>I am a veteran</option><option>I am not a veteran</option><option>Decline to answer</option></select></label><button>Submit application</button></form>`,
  // BambooHR and Paylocity name their uploads for the code behind them.
  uploads: `<form>${names}<div><h3>Resume</h3><input type=file name="file-input" aria-label="file-input"></div><div><h3>Cover Letter</h3><input type=file name="file-input" aria-label="file-input"></div>
    <div><h3>Transcript</h3><input type=file name="file-input" aria-label="file-input"></div><button>Submit application</button></form>`,
  // The site has read the résumé, and got it wrong.
  parsed: `<form>${box('First Name', 'value=Ada')}${box('LinkedIn', 'value="https://linkedin.com/in/someone-else"')}
    <section>${box('Company', 'value="Example University"')}${box('Job Title', 'value="Research Assistant"')}${box('Start date', 'type=month value=2026-01')}${box('End date', 'type=month value=2026-12')}</section>
    <section>${box('Company', 'value="Oak School"')}${box('Job Title', 'value="Web Developer"')}</section><button>Submit application</button></form>`,
  // It turns its boxes off while it reads the résumé.
  parsing: `<form>${['First Name', 'Last Name', 'Email', 'Phone'].map((label) => box(label, 'disabled')).join('')}<label>Resume<input type=file id=r></label><button>Submit application</button></form>
    <script>const files = new DataTransfer(); files.items.add(new File(['x'], 'resume.pdf')); r.files = files.files;
    setTimeout(() => document.querySelectorAll('[disabled]').forEach((input) => { input.disabled = false; }), 2500)</script>`,
  based: `<script type="application/ld+json">{"@type":"JobPosting","jobLocation":{"address":{"addressCountry":"US"}}}</script><form>${names}
    <label>Are you legally authorized to work in the country where this job is based?<select><option></option><option>Yes</option><option>No</option></select></label><button>Submit application</button></form>`,
  sections: `<form>${names}<section><h3>Education</h3><p>Tell us about your studies.</p><button type=button onclick="this.closest('section').insertAdjacentHTML('beforeend', '<label>School<input></label><label>Degree<input></label>')">Add</button></section>
    <section><h3>Work Experience</h3><p>Baker, 2020</p><button type=button>Add</button></section><button>Submit application</button></form>`,
  // RTX, on Phenom: everything but Apply is there at first.
  'global/en/job/1/late': `<header><button>English</button><a href="/saved" class=btn>Saved jobs</a></header><main><h1>Baker</h1><p>Bake bread.</p><div id=actions></div></main>
    <script>setTimeout(() => { actions.innerHTML = '<a href="/clean" class=btn>Apply Now</a>'; }, 8000)</script>`,
  'global/en/job/2/later': `<header><button>English</button><a href="/saved" class=btn>Saved jobs</a></header><main><h1>Baker</h1><p>Bake bread.</p><div id=actions></div></main>
    <script>setTimeout(() => { actions.innerHTML = '<a href="/clean" class=btn>Apply Now</a>'; }, 19000)</script>`,
  'global/en/job/3/never': `<header><button>English</button><a href="/saved" class=btn>Saved jobs</a></header><main><h1>Baker</h1><p>Bake bread.</p></main>`,
  // Tesla: a box nobody can type in, which opens on today and changes only through its calendar.
  'months-one': namedMonths('one'), 'months-pair': namedMonths('pair'), 'months-bare': namedMonths('bare'),
  calendar: `<form>${names}
    <label for=start>When are you available to start an internship?*</label><div><input id=start readonly required></div>
    <label for=grad>If you are a current university student, please provide your anticipated graduation date?</label><div><input id=grad readonly placeholder="Select a date"></div>
    <label for=slot>Interview slot</label><div><input id=slot readonly></div><button>Submit application</button></form><script>${calendarScript}
    calendar(start, new Date()); calendar(grad);</script>`,
};

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let origin = '';
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(`<!doctype html><meta charset=utf-8><title>Baker</title>${PAGES[(request.url ?? '').slice(1)] ?? ''}`);
});
const FACTS = {
  first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com', phone: '+1 555 010 0000', city: 'Chicago', state_region: 'Illinois', country: 'United States', gender: 'Woman', veteran_status: 'Not a veteran',
  work_authorization: 'United States', linkedin: 'https://www.linkedin.com/in/ada', school: 'Example College', degree: 'BS',
  work_1_company: 'Example University', work_1_title: 'Research Assistant', work_1_start_date: '2026-01', work_1_current: 'Yes',
  work_2_company: 'Oak School', work_2_title: 'Tutor', work_3_company: 'Code Club', work_3_title: 'Web Developer',
};
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  origin = `http://localhost:${/** @type {any} */ (server.address()).port}/`;
  form = await startForm({ autoSubmit: true });
  for (const [key, value] of Object.entries(FACTS)) await form.call('save_fact', { key, question: key, value, source: 'applicant' });
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

const open = (/** @type {string} */ path) => form.call('open_application', { url: origin + path });
const labels = (/** @type {any} */ page) => page.fields.map((/** @type {any} */ { label }) => label);
const button = (/** @type {any} */ page, /** @type {string} */ label) => page.buttons.find((/** @type {any} */ item) => item.label === label) ?? assert.fail(JSON.stringify(page.buttons));

test("a site's own alerts, contact form and settings are not questions", async () => {
  const page = await open('isolation');
  assert.deepEqual(labels(page), []);
  assert.deepEqual((await form.call('autofill', { tab: page.tab })).filled, []);
  assert.equal(button(page, 'Apply Now').kind, 'start');
  assert.deepEqual(labels(await open('clean')), ['First Name', 'Email', 'Language'], 'a language asked beside other questions');
});

test('a notice applies to the button it names, and only a Yes gets past it', async () => {
  const page = await open('notice');
  const { tab } = page;
  assert.equal(button(page, 'Submit application').implicitConsent, true);
  assert.equal(button(page, 'Next').implicitConsent, undefined);
  await form.call('autofill', { tab });
  const refused = await form.call('submit_application', { tab });
  assert.equal(refused.status, 'needs_applicant');
  assert.match(refused.message, /noticeAccepted.*Privacy Notice/);
  assert.equal((await form.call('submit_application', { tab, noticeAccepted: true })).status, 'submitted');
});

test('opening an application is not applying', async () => {
  const page = await open('applying');
  const start = button(page, 'Apply Now');
  assert.deepEqual([start.kind, start.implicitConsent, start.privacy], ['start', undefined, undefined]);
  assert.equal((await form.call('press_button', { tab: page.tab, button: start.id })).form.fields.length, 3);
});

test('creating an account that accepts terms needs a Yes too', async () => {
  const page = await open('signup');
  const refused = await form.call('sign_in', { tab: page.tab, mode: 'create' });
  assert.equal(refused.status, 'needs_applicant');
  assert.match(refused.message, /noticeAccepted.*Terms of Service/);
  const accepted = await form.call('sign_in', { tab: page.tab, mode: 'create', noticeAccepted: true });
  assert.notEqual(accepted.status, 'needs_applicant', JSON.stringify(accepted));
  assert.deepEqual(labels(accepted.form)[0], 'First Name');
});

test('choices that only take a click on their hidden button are filled', async () => {
  const page = await open('toggles');
  const reply = await form.call('autofill', { tab: page.tab });
  assert.ok(reply.filled.some((/** @type {any} */ item) => item.question === 'Are you authorized to work in the US?' && item.value === 'YES'), JSON.stringify(reply));
  assert.equal(await form.page('/toggles').locator('#rYES').isChecked(), true);
});

test('a menu of links is a dropdown, and a signature named by its terms is an agreement', async () => {
  const page = await open('comeet');
  const veteran = field(page, 'Veteran Status');
  assert.deepEqual([veteran.type, veteran.value, veteran.options?.length], ['choice', '', 3]);
  assert.equal(field(page, 'Signature (type name)').agreement, true);
  assert.equal(button(page, 'ALL JOBS').kind, 'other');
  const reply = await form.call('autofill', { tab: page.tab });
  assert.ok(reply.filled.some((/** @type {any} */ item) => item.question === 'Veteran Status' && /^No/.test(item.value)), JSON.stringify(reply));
  assert.equal(field(reply, 'Signature (type name)').value, '');
});

test('each part of a date says which date it belongs to, and texting needs its own Yes', async () => {
  const page = await open('dates');
  assert.deepEqual(labels(page).slice(2, 6).map((/** @type {string} */ label) => label.toLowerCase()), ['start date month', 'start date year', 'end date month', 'end date year']);
  assert.equal(page.fields.at(-1).privacy, true);
});

test('a list still on "No answer" is open, and a box that is off is left alone', async () => {
  const page = await open('defaults');
  await form.page('/defaults').getByLabel('Veteran status').selectOption('I am a veteran');
  await form.page('/defaults').getByLabel('Veteran status').selectOption('Decline to answer');
  const reply = await form.call('autofill', { tab: page.tab });
  assert.deepEqual(reply.filled.map((/** @type {any} */ item) => item.question), ['First Name', 'Email', 'Gender'], JSON.stringify(reply));
});

test('uploads take their name from the heading above them', async () => {
  const page = await open('uploads');
  assert.deepEqual(page.uploads.map((/** @type {any} */ { label }) => label), ['Resume', 'Cover Letter', 'Transcript']);
});

test('what a site misread from the résumé is reported, and nothing is overwritten', async () => {
  const page = await open('parsed');
  const reply = await form.call('autofill', { tab: page.tab });
  const conflicts = reply.results.filter((/** @type {any} */ { status }) => status === 'conflict');
  assert.deepEqual(conflicts.map((/** @type {any} */ { question, suggested }) => [question, suggested]), [
    ['LinkedIn', FACTS.linkedin], ['End date', undefined], ['Job Title', 'Tutor'],
  ], JSON.stringify(reply.results));
  assert.match(conflicts[2].message, /Code Club/);
  assert.equal(field(reply, 'LinkedIn').value, 'https://linkedin.com/in/someone-else');
});

test('autofill waits while the site reads the résumé', async () => {
  const page = await open('parsing');
  const reply = await form.call('autofill', { tab: page.tab });
  assert.equal(reply.filled.length, 4, JSON.stringify(reply));
});

test('the job page says which country a job is in', async () => {
  const page = await open('based');
  assert.equal(page.jobCountry, 'US');
  assert.ok((await form.call('autofill', { tab: page.tab })).filled.some((/** @type {any} */ item) => item.value === 'Yes'));
});

test('an empty section opens by itself, and one with a record does not', async () => {
  const page = await open('sections');
  const reply = await form.call('autofill', { tab: page.tab });
  assert.deepEqual(reply.filled.map((/** @type {any} */ item) => item.value), ['Ada', 'ada@example.com', 'Example College', 'BS'], JSON.stringify(reply));
  assert.deepEqual(page.buttons.filter((/** @type {any} */ item) => item.kind === 'add').map((/** @type {any} */ item) => Boolean(item.emptySection)), [true, false]);
});

test('employers that share a Workday address each have their own login', () => {
  const site = (/** @type {string} */ path) => loginSite('https://wd5.myworkdaysite.com' + path);
  assert.notEqual(site('/en-US/recruiting/acme/careers/login'), site('/en-US/recruiting/other/careers/login'));
  assert.equal(site('/en-US/recruiting/acme/careers/login'), site('/recruiting/acme/careers/job/1/apply'));
});

test('consent to texts and privacy is recognised in the wordings that were missed', () => {
  const asks = (/** @type {string} */ label, /** @type {any} */ more = {}) => Boolean(needsDecision({ label, type: 'checkbox', ...more }));
  for (const label of ['May we text you about your application?', 'I agree to receive SMS messages', 'He leído y acepto la política de privacidad']) assert.equal(asks(label), true, label);
  for (const label of ['Are you comfortable reading technical texts?', 'I currently work here']) assert.equal(asks(label), false, label);
});

test('saved jobs are only compared where they can be', () => {
  /** @type {Record<string, string>} */
  const saved = {
    phone: '+1 555 010 0000', state_region: 'Florida', heard_about: 'LinkedIn',
    work_1_company: 'Acme', work_1_title: 'Baker', work_1_start_date: '2024-05', work_1_end_date: '2024-08', work_1_description: 'Baked four hundred loaves of rye bread every morning.',
    work_2_company: 'Beta', work_2_title: 'Cook', work_2_description: 'Cooked dinner for the whole neighbourhood every week.',
  };
  const check = (/** @type {[string, any][]} */ boxes) => {
    const fields = boxes.map(([label, value], index) => ({ id: String(index), label, value, type: 'text' }));
    return findConflicts(fields, { fact: (key) => saved[key], labels: fields.map(({ label }) => plain(label)) }, () => false).map(({ question, suggested }) => [question, suggested]);
  };
  const job = (/** @type {string} */ company, /** @type {string} */ title) => /** @type {[string, any][]} */ ([['Company', company], ['Job Title', title]]);
  assert.deepEqual(check([['Phone', '(555) 010-0000'], ['How did you hear about us?', 'Friend'], ...job('Acme, Inc.', 'Baker'), ['Start date', '05/2024'], ['End date', 'Aug 2024']]), []);
  assert.deepEqual(check([...job('Acme', 'Baker'), ['Start date', '2024-05-01'], ['End date', '2024-09-01']]), [['End date', '2024-08']]);
  assert.deepEqual(check([...job('Acme', 'Baker'), ['Description', saved.work_1_description + ' ' + saved.work_2_description]]), [['Description', saved.work_1_description]]);
  assert.deepEqual(check(job('Gamma', 'Cook')), [['Company', 'Beta']]);
  // A school's dates aren't a job's.
  assert.deepEqual(check([...job('Acme', 'Baker'), ['School', 'Example College'], ['Start date', '2020-01'], ['End date', '2023-01']]), []);
});

test('a job page is given time to draw its Apply button before it is called missing', async () => {
  const starts = (/** @type {any} */ page) => page.buttons.filter((/** @type {any} */ item) => item.kind === 'start').map((/** @type {any} */ item) => item.label);
  const [late, later, never] = await Promise.all(['late', 'later', 'never'].map((name, index) => open(`global/en/job/${index + 1}/${name}`)));
  assert.deepEqual([starts(late), late.loading], [['Apply Now'], undefined], JSON.stringify(late));
  for (const page of [later, never]) assert.deepEqual([starts(page), page.loading], [[], true], JSON.stringify(page));
  const [again, still] = await Promise.all([later, never].map(({ tab }) => form.call('read_form', { tab })));
  assert.deepEqual([starts(again), again.loading], [['Apply Now'], undefined], JSON.stringify(again));
  assert.deepEqual([starts(still), still.loading], [[], undefined], 'a page that has settled is not called loading for ever');
});

test('a calendar that takes no typing is filled from a saved start date and graduation date', async () => {
  const START = 'When are you available to start an internship?';
  const GRADUATION = 'If you are a current university student, please provide your anticipated graduation date?';
  const page = await open('calendar');
  assert.deepEqual([field(page, START).type, field(page, START).untouched, field(page, GRADUATION).type], ['date', true, 'date'], JSON.stringify(page.fields));
  await form.call('save_facts', { facts: [['start_date', 'At the start of summer 2031'], ['graduation_date', 'May 2032']].map(([key, value]) => ({ key, question: key, value, source: 'applicant' })) });
  const reply = await form.call('autofill', { tab: page.tab });
  const filled = Object.fromEntries(reply.filled.map((/** @type {any} */ item) => [item.label ?? item.question, item.value]));
  assert.equal(filled[START], '2031-06-01', JSON.stringify(reply));
  assert.equal(filled[GRADUATION], '2032-05-01', JSON.stringify(reply));
  const site = form.page('/calendar');
  assert.deepEqual(await site.evaluate(() => ['start', 'grad'].map((id) => /** @type {any} */ (document.getElementById(id)).value)), ['June 1, 2031', 'May 1, 2032']);

  // The Bot can send the date too, in words, and is told when a calendar needs more than it was given.
  const again = await form.call('fill_form', { tab: page.tab, answers: [
    { field: field(page, START).id, value: 'May 15, 2031' }, { field: field(page, GRADUATION).id, value: 'May 2032' }, { field: field(page, 'Interview slot').id, value: 'Monday' }] });
  assert.deepEqual(again.results.map((/** @type {any} */ item) => item.status), ['filled', 'filled', 'not_understood'], JSON.stringify(again.results));
  assert.equal(await site.evaluate(() => /** @type {any} */ (document.getElementById('start')).value), 'May 15, 2031');
  assert.equal(again.results[1].message, 'Filled in as 2032-05-01.');
});

test('a calendar whose month buttons are named after months is filled, and they are never taken for submit', async () => {
  const START = 'When are you available to start an internship?';
  const GRADUATION = 'What is your anticipated graduation date?';
  for (const kind of ['one', 'pair', 'bare']) {
    const page = await open(`months-${kind}`);
    const filled = await form.call('fill_form', { tab: page.tab, answers: [
      { field: field(page, START).id, value: 'At the start of summer 2027' }, { field: field(page, GRADUATION).id, value: 'May 2028' }] });
    assert.deepEqual(filled.results.map((/** @type {any} */ item) => item.status), ['filled', 'filled'], kind + JSON.stringify(filled.results));
    const site = form.page(`/months-${kind}`);
    const held = () => site.evaluate(() => [...['start', 'grad'].map((id) => /** @type {any} */ (document.getElementById(id)).value), document.body.dataset.sent, /** @type {any} */ (document.getElementById('moved')).value]);
    assert.deepEqual(await held(), ['6/1/2027', '5/1/2028', undefined, '0'], kind);

    // Left open, its buttons can be pressed one at a time, and going back works too.
    await site.evaluate(() => document.getElementById('start')?.click());
    const read = await form.call('read_form', { tab: page.tab });
    const named = (/** @type {any} */ result, /** @type {string} */ label) => (result.form ?? result).buttons.find((/** @type {any} */ item) => item.label === label);
    const forward = kind === 'pair' ? 'February 2027' : 'January 2027';
    assert.deepEqual([named(read, 'November 2026').kind, named(read, forward).kind, named(read, '15').kind, named(read, 'Submit application').kind], ['other', 'other', 'other', 'submit']);
    const pressed = await form.call('press_button', { tab: page.tab, button: named(read, forward).id });
    assert.equal(pressed.status, 'pressed', JSON.stringify(pressed));
    assert.ok(named(pressed, kind === 'pair' ? 'March 2027' : 'February 2027'), JSON.stringify(pressed.form.buttons));
    const back = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, START).id, value: '2026-10-09' }] });
    assert.equal(back.results[0].status, 'filled', kind + JSON.stringify(back.results));
    assert.deepEqual(await held(), ['10/9/2026', '5/1/2028', undefined, '0'], kind);
  }
});

test('a saved date is read however it was put, and never guessed', () => {
  for (const [saved, day] of [['At the start of summer 2027', '2027-06-01'], ['May 2028', '2028-05-01'], ['2028-05', '2028-05-01'], ['May 15th, 2028', '2028-05-15'], ['6/1/2027', '2027-06-01'],
    ['two weeks after an offer', undefined], ['after May 2028', undefined], ['end of May 2028', undefined], ['2027-02-31', undefined], ['fall 2027', undefined]]) assert.equal(firstDay(saved), day, saved);
});
