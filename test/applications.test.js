/** The Application Log, reading postings without Chrome, and working out what a batch will ask. */
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const home = mkdtempSync('/tmp/form-applications-');
process.env.FORM_HOME = home;
const { listApplications, mayRetry, recordApplications, summarize } = await import('../src/store/applications.js');
const { checkHistory } = await import('../src/mcp/history.js');
const { readPostings } = await import('../src/mcp/postings.js');
const { forecast } = await import('../src/mcp/forecast.js');
const { saveFact } = await import('../src/store/facts.js');
const { recallDecision, saveDecision } = await import('../src/store/decisions.js');

const realFetch = globalThis.fetch;
const log = join(home, 'applications.md');
const HEAD = '| Date | Employer | Job | Location | URL | Outcome | Notes |\n| --- | --- | --- | --- | --- | --- | --- |\n';
const url = (/** @type {number | string} */ id) => `https://careers.example.org/jobs/${id}`;
const job = (/** @type {number | string} */ id, /** @type {any} */ more = {}) => ({ url: url(id), employer: `Employer ${id}`, job: 'Designer', outcome: 'started', ...more });

before(() => writeFileSync(log, `${HEAD}| 2026-12-01 | Acme | Writer | Remote | ${url('old')} | submitted | Sent \\| confirmed |\n| 2026-12-02 | Globex | Editor | Remote | ${url('down')} | failed | The site could not be reached |\n`));
beforeEach(() => { globalThis.fetch = realFetch; });
after(() => rmSync(home, { recursive: true, force: true }));

test('the log from before is taken in once, kept as a copy, and still written for people', () => {
  assert.deepEqual(listApplications().map(({ employer, outcome, cause }) => [employer, outcome, cause]), [['Acme', 'submitted', undefined], ['Globex', 'failed', 'unreachable']]);
  assert.equal(existsSync(join(home, 'applications-before-records.md')), true);
  recordApplications([job(1)]);
  assert.match(readFileSync(log, 'utf8'), /Employer 1 \| Designer/);
  assert.match(readFileSync(log, 'utf8'), /Sent \\\| confirmed/);
});

test('a line an older Bot adds to the log by hand is not lost', () => {
  writeFileSync(log, `${readFileSync(log, 'utf8').trimEnd()}\n| 2026-12-27 | Initech | Tester | Remote | ${url('hand')} | submitted | By hand |\n`);
  assert.equal(listApplications().find(({ employer }) => employer === 'Initech')?.outcome, 'submitted');
  recordApplications([job(2)]);
  assert.match(readFileSync(log, 'utf8'), /Initech/);
});

test('only failures that can go away are tried again, each time later', () => {
  const [first] = recordApplications([job(3, { outcome: 'failed', cause: 'unreachable' })]);
  const at = Date.parse(first.retryAt ?? '');
  assert.equal(mayRetry(first, at - 1000), false);
  assert.equal(mayRetry(first, at + 1000), true);
  assert.equal(checkHistory({ url: url(3), employer: 'Employer 3' }), 'retry_later');
  recordApplications([job(3)]);
  const [second] = recordApplications([job(3, { outcome: 'failed', cause: 'unreachable' })]);
  assert.ok(Date.parse(second.retryAt ?? '') - Date.parse(second.updatedAt) > at - Date.parse(first.updatedAt), 'the second wait is longer');

  const [closed] = recordApplications([job(4, { outcome: 'failed', cause: 'closed' })]);
  assert.equal(mayRetry(closed, Date.now() + 1e12), false);
  const [ours] = recordApplications([job(5, { outcome: 'failed', cause: 'form_problem' })]);
  assert.equal(mayRetry(ours), false);
  assert.equal(mayRetry({ ...ours, version: '0.0.1' }), true, 'a newer Form gets another go');
  assert.throws(() => recordApplications([job(6, { outcome: 'failed' })]), { code: 'cause_needed' });
});

test('a submitted job stays submitted', () => {
  const before = /** @type {Record<string, number>} */ (summarize()).submitted ?? 0;
  recordApplications([job(7, { outcome: 'submitted', evidence: 'Thank you' })]);
  assert.throws(() => recordApplications([job(7, { outcome: 'failed', cause: 'other' })]), { code: 'already_submitted' });
  assert.equal(checkHistory({ url: `${url(7)}?utm_source=x` }), 'duplicate_job');
  assert.equal(/** @type {Record<string, number>} */ (summarize()).submitted, before + 1);
});

/** Answers instead of the internet. @param {Record<string, [number, any]>} pages */
const pretend = (pages) => {
  /** @type {string[]} */
  const asked = [];
  globalThis.fetch = /** @type {any} */ (async (/** @type {URL} */ address) => {
    asked.push(String(address));
    const [status, body] = pages[String(address)] ?? [404, 'Not found'];
    if (status === 0) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: body === 'challenge' ? { 'cf-mitigated': 'challenge' } : {} });
  });
  return asked;
};
const greenhouse = (/** @type {number} */ id) => `https://boards-api.greenhouse.io/v1/boards/acme/jobs/${id}?questions=true`;

test('postings are read without Chrome, and each says what it can', async () => {
  const uuid = '00000000-aaaa-bbbb-cccc-000000000000';
  const asked = pretend({
    [greenhouse(1)]: [200, { title: 'Designer', location: { name: 'Remote' }, content: '&lt;p&gt;Must have a degree in design.&lt;/p&gt;', questions: [{ label: 'Why us?', required: true, fields: [{ type: 'textarea' }] }] }],
    [`https://api.lever.co/v0/postings/acme/${uuid}`]: [200, { text: 'Writer', categories: { location: 'Oslo' }, descriptionPlain: 'Write.' }],
    'https://careers.example.org/ld': [200, '<script type="application/ld+json">{"@type":"JobPosting","title":"Editor","description":"Edit things"}</script>'],
    'https://careers.example.org/past': [200, '<script type="application/ld+json">{"@type":"JobPosting","title":"Editor","validThrough":"2020-01-01"}</script>'],
    'https://careers.example.org/gone': [200, '<h1>Sorry</h1><p>This position has been filled.</p>'],
    'https://careers.example.org/app': [200, '<div id="root"></div>'],
    'https://careers.example.org/dns': [0, ''],
    'https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/Jobs/job/Oslo/Tester_R1': [429, 'challenge'],
  });
  const urls = ['https://boards.greenhouse.io/acme/jobs/1', 'https://boards.greenhouse.io/acme/jobs/2', `https://jobs.lever.co/acme/${uuid}`,
    ...['ld', 'past', 'gone', 'app', 'dns'].map((path) => `https://careers.example.org/${path}`), 'http://127.0.0.1/admin', 'http://192.168.1.1/', 'https://acme.wd1.myworkdayjobs.com/en-US/Jobs/job/Oslo/Tester_R1'];
  const found = await readPostings(urls);
  assert.deepEqual(found.map(({ status }) => status), ['open', 'closed', 'open', 'open', 'closed', 'closed', 'unreadable', 'unreachable', 'unreadable', 'unreadable', 'unreadable']);
  assert.equal(asked.filter((address) => address.includes('workday')).length, 1, 'a bot check is not asked again');
  assert.match(found[0].text ?? '', /degree in design/);
  assert.equal(asked.some((address) => /127\.0\.0\.1|192\.168/.test(address)), false, 'nothing on this network is asked');
});

test('a second attempt at an Ashby board makes a fresh request after a connection failure', async () => {
  const id = '00000000-aaaa-bbbb-cccc-000000000000';
  let tries = 0;
  globalThis.fetch = async () => {
    if (++tries === 1) throw new TypeError('connection lost');
    return Response.json({ jobs: [{ id, title: 'Writer', descriptionPlain: 'Write.' }] });
  };
  const [posting] = await readPostings([`https://jobs.ashbyhq.com/acme/${id}`]);
  assert.equal(posting.title, 'Writer');
  assert.equal(tries, 2);
});

test('a batch says once what it will ask, and leaves out what Form knows', () => {
  saveFact({ key: 'first_name', question: 'First name', value: 'Robin', source: 'applicant' });
  const question = (/** @type {string} */ label, type = 'text', more = {}) => ({ label, type, required: true, ...more });
  const posting = (/** @type {any[]} */ questions) => ({ url: '', status: /** @type {const} */ ('open'), questions });
  const { open, answeredByForm, decisions } = forecast([
    { employer: 'Acme', posting: posting([question('First Name'), question('What is your desired salary?'), question('What is your desired salary?'), question('Résumé', 'file'), question('Sample', 'file'), question('Sample'), question('Why do you want to work here?', 'long_text')]) },
    { employer: 'Globex', posting: posting([question('First Name'), question('What is your desired salary?'), question('I have read the privacy policy', 'checkbox')]) },
  ]);
  assert.equal(answeredByForm, 2);
  assert.equal(decisions, 1);
  const salary = open.filter((item) => /salary/.test(item.question));
  assert.deepEqual(open.filter((item) => item.question === 'Sample').map((item) => item.type).sort(), ['file', 'text']);
  assert.equal(open.some((item) => item.question === 'Résumé'), false);
  assert.equal(salary.length, 1);
  assert.equal(salary[0].jobs, 2);
  assert.equal(open.find((item) => /Why/.test(item.question))?.kind, 'write');
});

test('a decision counts for one job and its exact words', () => {
  saveDecision(url(1), 'We keep your data for a year.', true);
  assert.equal(recallDecision(`${url(1)}?utm_source=x`, 'We keep  your data for a year. ')?.answer, true);
  assert.equal(recallDecision(url(1), 'We keep your data for two years.'), null);
  assert.equal(recallDecision(url(2), 'We keep your data for a year.'), null);
});

test('a résumé replaced under different capitalization keeps a single file with the new contents', async () => {
  const { saveResume } = await import('../src/store/documents.js');
  saveResume('CV.pdf', Buffer.from('%PDF-1.7 old'));
  saveResume('cv.pdf', Buffer.from('%PDF-1.7 new'));
  assert.deepEqual(readdirSync(join(home, 'resume')), ['CV.pdf']);
  assert.equal(readFileSync(join(home, 'resume', 'CV.pdf'), 'utf8'), '%PDF-1.7 new');
});

test('a bad row leaves the entire batch unsaved', () => {
  assert.throws(() => recordApplications([job(80), job(81, { outcome: 'failed' })]), { code: 'cause_needed' });
  assert.ok(!listApplications().some((item) => item.url === url(80)));
});

test('a refusal overrides blanket acceptance, and text messages need their own decision', async () => {
  const { pressWithNotice, decided } = await import('../src/mcp/decisions.js');
  const { saveSettings } = await import('../src/store/settings.js');
  saveSettings({ acceptPrivacy: true });
  try {
    const notice = 'I consent to the processing of personal data';
    saveDecision(url(99), notice, 'No');
    const link = /** @type {any} */ ({ request: async (_method = '', input = { noticeAccepted: false }) =>
      input.noticeAccepted ? { status: 'pressed' } : { status: 'needs_applicant', notice, form: { jobUrl: url(99) } } });
    assert.equal((await pressWithNotice(link, 'form.press', { tab: 99 })).status, 'needs_applicant');
    assert.equal(decided({ label: 'Privacy preferences', required: true, type: 'choice', options: ['Yes, send SMS messages', 'No'] }, url(99)), undefined);
  } finally {
    saveSettings({ acceptPrivacy: false });
  }
});

test('preflight separates unpublished questions, unknown sites and required documents', async () => {
  const { preflight } = await import('../src/mcp/postings.js');
  const posting = { url: 'https://jobs.lever.co/acme/00000000-0000-4000-9000-000000000000', status: /** @type {const} */ ('open') };
  assert.deepEqual(preflight(posting), { reader: 'dedicated', questionCoverage: 'not_published' });
  assert.deepEqual(preflight({ url: url(9), status: 'unreadable' }), { reader: 'generic', questionCoverage: 'unavailable', needsBrowser: true });
  const result = preflight({ ...posting, questions: [
    { label: 'Transcript', required: true, type: 'file' }, { label: 'Cover letter', required: false, type: 'file' },
    { label: 'Two references', required: true, type: 'text' }, { label: 'I agree to interview recording', required: true, type: 'checkbox' },
  ] });
  assert.deepEqual(result.requiredUploads, ['Transcript']);
  assert.deepEqual(result.requiredReferences, ['Two references']);
  assert.deepEqual(result.consents?.[0].types, ['recording']);
});

test('only explicit, narrow choices allow automatic consent', async () => {
  const { decided } = await import('../src/mcp/decisions.js');
  const { saveSettings } = await import('../src/store/settings.js');
  const field = { label: 'I consent to AI screening', required: true, type: 'checkbox' };
  saveSettings({ acceptPrivacy: true });
  assert.equal(decided(field, url(80)), undefined);
  saveSettings({ allowAI: true, allowRecording: true, allowBackground: true });
  try {
    for (const label of [field.label, 'I consent to a background check', 'I agree to interview recording']) {
      assert.equal(decided({ ...field, label }, url(80))?.value, true);
    }
    for (const more of [{ required: false }, { initiallyChecked: true }, { description: 'and arbitration' }, { label: 'I agree to the privacy policy and AI screening' }, { label: 'I agree to a background check and a drug test' }]) {
      assert.equal(decided({ ...field, ...more }, url(80)), undefined);
    }
  } finally {
    saveSettings({ acceptPrivacy: false, allowAI: false, allowRecording: false, allowBackground: false });
  }
});

test('an older started record is superseded across Ashby URL variants without losing evidence', () => {
  const address = 'https://jobs.ashbyhq.com/example/558c0c16-5fde-407a-966b-7a2255d3531b';
  const [sent] = recordApplications([job(91, { url: address, outcome: 'submitted', evidence: 'Received' })]);
  const id = '1234567890abcdef1234567890abcdef';
  writeFileSync(join(home, 'applications', id + '.json'), JSON.stringify({ ...sent, id, url: address + '/application?refSource=board', outcome: 'started', evidence: undefined }));
  const matching = listApplications().filter(row => row.employer === sent.employer);
  assert.deepEqual(matching, [sent]);
  assert.throws(() => recordApplications([job(91, { url: address + '/apply' })]), /submitted/);
});
