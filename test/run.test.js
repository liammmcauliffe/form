/**
 * The 20-job run: every part of Form working together, once with Auto-submit on and
 * once with it off. All the employers are practice sites on this Mac.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { startForm } from './harness.js';
import { startBot } from './practice/bot.js';
import { startLogins } from './practice/logins.js';
import { startPractice } from './practice/server.js';
import { startSubmitting } from './practice/submitting.js';

const RESUME = Buffer.from('%PDF-1.7 Ada');
const EMAIL = 'ada@example.com';
/** What the Applicant told Form, and what the Bot read in the résumé. */
const FACTS = {
  first_name: 'Ada', last_name: 'Lovelace', preferred_name: 'Addie', email: EMAIL, phone: '(312) 555-0142',
  city: 'London', country: 'United States', state_region: 'Texas', linkedin: 'https://linkedin.com/in/ada', portfolio: 'https://ada.example.com',
  sponsorship_future: 'No', work_authorization: 'United States', start_date: 'Within a month', heard_about: 'LinkedIn',
  commute_london: 'Yes', offices: 'London, Remote', spoken_languages: 'English (ENG), French (FRA)', code_languages: 'C++, Go', tools: 'Figma',
  university: 'University of London', motivation: 'I like machines that can do more than sums.',
};

const CLEARANCE = 'Do you hold a security clearance?';

/** @param {string} home @param {string} logins @param {string} steps */
function listJobs(home, logins, steps) {
  /** @param {string} site @param {string} title @param {string} [options] */
  const at = (site, title, options = '') => ({ employer: `${title} Co`, title, url: `${home}/${site}/${title}?${options}` });
  const ask = (/** @type {string} */ question) => `ask=${encodeURIComponent(question)}`;
  /** An application behind an account. @param {any} job @param {string} employer @param {string} path */
  const behind = (job, employer, path) => ({ ...job, employer, url: `${logins.replace('EMPLOYER', employer)}${path}then=${encodeURIComponent(job.url)}` });
  return [
    at('greenhouse', 'Designer', 'resume'),
    at('lever', 'Editor', 'resume'),
    at('ashby', 'Researcher', 'resume'),
    at('plain', 'Baker', 'resume'),
    at('greenhouse', 'Analyst', 'questions=all&resume'),
    at('lever', 'Archivist', 'resume&captcha=recaptcha'),
    at('ashby', 'Chemist', `resume&${ask(CLEARANCE)}`),
    at('greenhouse', 'Pilot', `resume&${ask('Have you been security vetted?')}`),
    at('greenhouse', 'Mechanic', 'resume&fussy'),
    behind(at('lever', 'Curator', 'resume'), 'museum', 'join?full&'),
    behind(at('ashby', 'Botanist', 'resume'), 'garden', 'join?code&'),
    at('employer', 'Gardener'),
    at('greenhouse', 'Printer', 'resume&captcha=turnstile'),
    behind(at('greenhouse', 'Restorer', 'resume'), 'museum', 'steps?'),
    at('ashby', 'Tailor', 'resume&captcha=hcaptcha'),
    at('plain', 'Guard', `resume&${ask('Current clearance, if any')}`),
    at('greenhouse', 'Sailor', 'questions=all&resume&fussy'),
    at('lever', 'Weaver', 'resume&captcha=turnstile-passes'),
    at('plain', 'Cook', 'resume'),
    { employer: 'Engineer Co', title: 'Engineer', url: `${steps}/steps/Engineer/1` },
  ];
}

const FILE = { name: 'Ada Lovelace.pdf', size: RESUME.length };
const PHONE = FACTS.phone;

const NAME = 'Ada Lovelace';
const LONDON = 'London, England, United Kingdom';

/** What each kind of site should be sent when every answer is right. Questions left blank aren't listed. @type {Record<string, any>} */
const EXPECTED = {
  greenhouse: { first_name: 'Ada', last_name: 'Lovelace', email: EMAIL, phone: PHONE, question_1: FACTS.motivation, resume: FILE },
  lever: {
    name: NAME, email: EMAIL, phone: PHONE, location: LONDON, selectedLocation: JSON.stringify({ name: LONDON }), 'urls[LinkedIn]': FACTS.linkedin,
    'cards[1][field0]': ['English (ENG)', 'French (FRA)'], 'cards[1][field1]': 'Addie', 'cards[2][field0]': 'Yes',
    'cards[2][field1]': 'Within a month', 'cards[3][field0]': 'Other (School Not Listed)', resume: FILE,
  },
  ashby: {
    _systemfield_name: NAME, _systemfield_email: EMAIL, _systemfield_location: LONDON, source: 'LinkedIn', commute: true, tools: ['Figma'], resume: FILE,
  },
  plain: { who: NAME, town: 'London', mobile: PHONE, page: FACTS.portfolio, resume: FILE.name },
};
const ALL_QUESTIONS = {
  country: 'United States', state: 'Texas', 'candidate-location': LONDON, website: FACTS.portfolio, nickname: 'Addie',
  sponsorship: 'No', languages: ['C++', 'Go'], offices: ['London', 'Remote'],
};
const INTERNATIONAL = { phone: '+13125550142' };
/** Where a job differs from the rest of its kind. @type {Record<string, any>} */
const DIFFERENT = {
  Analyst: ALL_QUESTIONS, Gardener: { ...ALL_QUESTIONS, resume: undefined }, Sailor: { ...ALL_QUESTIONS, ...INTERNATIONAL }, Mechanic: INTERNATIONAL,
  Chemist: { asked: 'No' }, Pilot: { asked: 'No' }, Guard: { asked: 'No' },
};
const answered = (/** @type {any} */ values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '' && value !== undefined));

/** @param {boolean} autoSubmit */
async function run(autoSubmit) {
  const [form, practice, logins, steps] = await Promise.all([startForm({ autoSubmit: false }), startPractice(), startLogins(), startSubmitting()]);
  /** Everything the Bot was told, to search for passwords. */
  let heard = '';
  const call = async (/** @type {string} */ name, /** @type {any} */ args) => {
    const result = await form.call(name, args);
    heard += JSON.stringify(result);
    return result;
  };
  /** @type {any[]} */
  const messages = [];
  const bot = startBot({ call, message: (text) => messages.push(text), readInbox: () => '493027' });
  const jobs = listJobs(practice.url, logins.at('EMPLOYER', ''), steps.url);

  try {
    const setup = await form.formPage('memory.html');
    await setup.locator('#sections:not([disabled])').waitFor();
    await setup.getByLabel('Résumé file').setInputFiles({ name: FILE.name, mimeType: 'application/pdf', buffer: RESUME });
    await setup.locator('#resume-state', { hasText: 'Saved' }).waitFor();
    if (autoSubmit) {
      await setup.getByRole('switch', { name: 'Submit applications for me' }).setChecked(true);
      await setup.locator('#auto-submit-state', { hasText: 'Saved' }).waitFor();
    }
    await setup.close();
    for (const [key, value] of Object.entries(FACTS)) await call('save_fact', { key, question: `${key.replaceAll('_', ' ')}?`, value, source: 'applicant' });

    /** The Applicant deals with whatever they've been messaged about. */
    let dealtWith = 0;
    const applicantCatchesUp = async () => {
      for (; dealtWith < messages.length; dealtWith++) {
        const { job, reason, question } = messages[dealtWith];
        if (reason === 'question') await bot.hear(question, 'No');
        else if (reason === 'captcha') await form.page(`/${job}?`).evaluate('solve()');
      }
      await bot.catchUp();
    };

    for (const [index, job] of jobs.entries()) {
      await bot.apply(job);
      if (index % 5 === 3 || index === jobs.length - 1) {
        await applicantCatchesUp();
      }
    }

    return { form, practice, logins, steps, bot, messages, heard: () => heard, jobs };
  } catch (error) {
    await stop({ form, practice, logins, steps });
    throw error;
  }
}

/** @param {{form: any, practice: any, logins: any, steps: any}} parts */
async function stop({ form, practice, logins, steps }) {
  const service = form.env.FORM_KEYCHAIN_SERVICE;
  await form.close();
  await Promise.all([practice.close(), logins.close(), steps.close()]);
  while (spawnSync('/usr/bin/security', ['delete-generic-password', '-s', service]).status === 0);
}

describe('20 jobs', { concurrency: true }, () => {
  for (const autoSubmit of [true, false]) {
    test(`with Auto-submit ${autoSubmit ? 'on' : 'off'}`, { timeout: 280_000 }, async () => {
      const result = await run(autoSubmit);
      try {
        await check(result, autoSubmit);
      } finally {
        await stop(result);
      }
    });
  }
});

/** @param {Awaited<ReturnType<typeof run>>} result @param {boolean} autoSubmit */
async function check({ form, bot, jobs, messages, practice, logins, steps, heard }, autoSubmit) {
  const outcome = autoSubmit ? 'submitted' : 'ready to submit';
  assert.deepEqual(Object.fromEntries(bot.log), Object.fromEntries(jobs.map(({ title }) => [title, { outcome }])));

  // Four messages for 20 jobs: three CAPTCHAs, and one question that three employers asked in their own words.
  assert.deepEqual(messages.map(({ job, reason, question }) => [job, reason, question]), [
    ['Archivist', 'captcha', undefined],
    ['Chemist', 'question', CLEARANCE],
    ['Printer', 'captcha', undefined],
    ['Tailor', 'captcha', undefined],
  ]);
  assert.deepEqual((await form.call('list_handoffs')).handoffs, []);

  if (!autoSubmit) {
    assert.deepEqual([practice.received, practice.refused, steps.received], [[], [], {}]);
    // The Applicant submits one of each kind, and Form notices.
    const { tabs } = bot;
    for (const title of ['Designer', 'Editor', 'Researcher', 'Baker']) {
      await form.page(`/${title}?`).locator('button:has-text("Submit"), button:text-is("Send")').dispatchEvent('click');
      await practice.arrival(title);
      const { submitted, evidence } = await form.call('read_form', { tab: tabs.get(title) });
      assert.equal(submitted, true, title);
      assert.match(evidence, /Thank you|submitted/);
    }
  }

  const sent = autoSubmit ? jobs.map(({ title }) => title) : ['Designer', 'Editor', 'Researcher', 'Baker'];
  assert.deepEqual([...practice.received.map(({ job }) => job), ...Object.keys(steps.received)].sort(), sent.sort());
  for (const { site, job, values } of practice.received) {
    assert.deepEqual(answered(values), answered({ ...EXPECTED[site], ...DIFFERENT[job] }), job);
  }
  if (autoSubmit) {
    assert.deepEqual(steps.received, { Engineer: 1 });
    assert.deepEqual(practice.refused.map(({ job, reason }) => [job, reason]), [['Mechanic', 'phone'], ['Sailor', 'phone']]);
  }

  // Two employers wanted accounts. One was used twice, with the same password.
  assert.deepEqual(logins.received.map(({ host }) => host).sort(), ['garden.localhost', 'museum.localhost', 'museum.localhost']);
  const museum = logins.received.filter(({ host }) => host === 'museum.localhost');
  assert.equal(museum[0].password, museum[1].password);
  const passwords = new Map(logins.received.map(({ host, email, password }) => (assert.equal(email, EMAIL), [host, password])));
  assert.deepEqual([...logins.accounts.keys()].sort(), [`garden.localhost ${EMAIL}`, `museum.localhost ${EMAIL}`]);
  assert.equal(new Set(passwords.values()).size, 2);
  for (const password of passwords.values()) {
    assert.ok(password.length >= 12);
    assert.ok(!heard().includes(password), 'The Bot was told a password');
  }
}
