import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { field, eventually, startForm } from './harness.js';
import { startChecks } from './practice/checks.js';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startChecks>>} */
let practice;
before(async () => {
  [form, practice] = await Promise.all([startForm(), startChecks()]);
});
after(async () => {
  await form?.close();
  await practice?.close();
});

const open = (/** @type {string} */ path) => form.call('open_application', { url: `${practice.url}/${path}` });
const read = (/** @type {number} */ tab) => form.call('read_form', { tab });
const run = (/** @type {string} */ part, /** @type {string} */ script) => form.page(part).evaluate(script);
const summary = (/** @type {any} */ result) => result.checks.map((/** @type {any} */ c) => [c.kind, c.name, c.solved]);

const worker = async () => form.browser.serviceWorkers()[0] ?? form.browser.waitForEvent('serviceworker');
const badge = async () => (await worker()).evaluate(() => chrome.action.getBadgeText({}));
const badgeIs = (/** @type {string} */ text) => eventually(async () => assert.equal(await badge(), text));

const setAside = (/** @type {number} */ tab, /** @type {any} */ details = {}) =>
  form.call('set_aside', { tab, reason: 'captcha', note: 'Solve the CAPTCHA', employer: 'Practice Co', job: 'Designer', ...details });
const handoff = async (/** @type {string} */ id) =>
  (await form.call('list_handoffs')).handoffs.find((/** @type {any} */ open) => open.id === id);
const clear = async () => {
  for (const { id } of (await form.call('list_handoffs')).handoffs) await form.call('finish_handoff', { id });
};
const activeTab = async () =>
  (await worker()).evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id);

test('a CAPTCHA box is reported, and its answer is noticed but never repeated', async () => {
  for (const [kind, name] of [['recaptcha', 'reCAPTCHA'], ['hcaptcha', 'hCaptcha']]) {
    const opened = await open(`${kind}/Box`);
    assert.deepEqual(summary(opened), [['captcha', name, false]]);
    assert.match(opened.checks[0].id, /^0-/);
    await run(`${kind}/Box`, 'solve()');
    const solved = await read(opened.tab);
    assert.deepEqual(summary(solved), [['captcha', name, true]]);
    assert.doesNotMatch(JSON.stringify(solved), /secret-token/);
  }
});

test('an invisible check is reported only once it asks for a person', async () => {
  for (const [kind, name] of [['recaptcha-invisible', 'reCAPTCHA'], ['hcaptcha-invisible', 'hCaptcha']]) {
    const opened = await open(`${kind}/Quiet`);
    assert.deepEqual(opened.checks, []);
    await run(`${kind}/Quiet`, 'showChallenge()');
    assert.deepEqual(summary(await read(opened.tab)), [['captcha', name, false]]);
    await run(`${kind}/Quiet`, 'solve()');
    assert.deepEqual((await read(opened.tab)).checks, []);
  }
});

test('Turnstile is reported only if it does not pass by itself', async () => {
  assert.deepEqual((await open('turnstile-passes/Passes')).checks, []);
  assert.deepEqual((await open('turnstile-invisible/Unseen')).checks, []);
  const opened = await open('turnstile/Stuck');
  assert.deepEqual(summary(opened), [['captcha', 'Cloudflare Turnstile', false]]);
  await run('turnstile/Stuck', 'solve()');
  assert.deepEqual(summary(await read(opened.tab)), [['captcha', 'Cloudflare Turnstile', true]]);
});

test('a page that only asks whether you are human is reported, unless it passes by itself', async () => {
  const stuck = await open('bot-check/Gate');
  assert.deepEqual(summary(stuck), [['bot_check', 'Cloudflare', false]]);
  assert.deepEqual(summary(await open('human/Other')), [['bot_check', 'Human check', false]]);
  const passed = await open('bot-check-passes/Through');
  assert.deepEqual(passed.checks, []);
  assert.equal(passed.title, 'Through at Practice Co');
  assert.equal(field(passed, 'First Name').value, '');
  assert.deepEqual((await open('none/Plain')).checks, []);
});

test('the Bot is never offered the boxes inside a CAPTCHA', async () => {
  const opened = await open('hcaptcha/Inside');
  assert.deepEqual(opened.fields.map((/** @type {any} */ f) => f.label), ['First Name', 'Do you have a forklift licence?']);
});

test('a CAPTCHA waits for the Applicant while other applications carry on', async () => {
  const waiting = await open('hcaptcha/Waiting');
  await form.call('fill_form', { tab: waiting.tab, answers: [{ field: field(waiting, 'First Name').id, value: 'Ada' }] });
  const saved = await setAside(waiting.tab, { job: 'Waiting' });
  await badgeIs('1');

  const other = await open('none/Meanwhile');
  const filled = await form.call('fill_form', { tab: other.tab, answers: [{ field: field(other, 'First Name').id, value: 'Ada' }] });
  assert.equal(filled.results[0].status, 'filled');

  const listed = await handoff(saved.id);
  assert.deepEqual({ ...listed, since: undefined }, {
    id: saved.id, employer: 'Practice Co', job: 'Waiting', reason: 'captcha', note: 'Solve the CAPTCHA',
    url: `${practice.url}/hcaptcha/Waiting`, tab_open: true, tab: waiting.tab, captcha_solved: false, since: undefined,
  });

  await run('hcaptcha/Waiting', 'solve()');
  assert.equal((await handoff(saved.id)).captcha_solved, true);
  assert.equal(field(await read(waiting.tab), 'First Name').value, 'Ada');

  await form.call('finish_handoff', { id: saved.id });
  await badgeIs('');
  for (const id of [saved.id, '../settings']) assert.match((await form.call('finish_handoff', { id })).message, /wasn't on the list/);
});

test('a challenge the Applicant closed without solving is not called solved', async () => {
  const opened = await open('recaptcha-invisible/Closed');
  await run('recaptcha-invisible/Closed', 'showChallenge()');
  const { id } = await setAside(opened.tab);
  await run('recaptcha-invisible/Closed', 'closeChallenge()');
  assert.equal((await handoff(id)).captcha_solved, false);
  await run('recaptcha-invisible/Closed', 'solve()');
  assert.equal((await handoff(id)).captcha_solved, true);
});

test('a bot check page counts as solved once the application appears', async () => {
  const opened = await open('bot-check/Cleared');
  const { id } = await setAside(opened.tab);
  assert.equal((await handoff(id)).captcha_solved, false);
  await run('bot-check/Cleared', 'solve()');
  await eventually(async () => assert.equal((await handoff(id)).captcha_solved, true));
});

test('Form does not claim to know about a CAPTCHA it cannot see', async () => {
  const opened = await open('none/Unknown');
  const { id } = await setAside(opened.tab);
  assert.equal((await handoff(id)).captcha_solved, null);
});

test('a question is answered once, then the application is finished with its other answers intact', async () => {
  const opened = await open('none/Driver');
  await form.call('fill_form', { tab: opened.tab, answers: [{ field: field(opened, 'First Name').id, value: 'Ada' }] });
  const question = 'Do you have a forklift licence?';
  await assert.rejects(setAside(opened.tab, { reason: 'question' }), { code: 'bad_handoff' });
  const { id } = await setAside(opened.tab, { reason: 'question', question, note: 'Answer one question' });
  assert.equal((await handoff(id)).question, question);
  assert.equal('captcha_solved' in (await handoff(id)), false);

  await form.call('save_fact', { key: 'forklift_licence', question, value: 'Yes', source: 'applicant' });
  const back = await read(opened.tab);
  assert.equal(field(back, 'First Name').value, 'Ada');
  const filled = await form.fill(back, { [question]: 'Yes' });
  assert.equal(filled.results[0].status, 'filled');
  assert.equal(field(await read(opened.tab), question).value, 'Yes');
  await form.call('finish_handoff', { id });
  assert.equal(await handoff(id), undefined);
  assert.equal((await form.call('get_memory')).facts.find((/** @type {any} */ f) => f.key === 'forklift_licence').value, 'Yes');
});

test('setting a tab aside twice updates its one Handoff, and Chrome keeps the tab loaded', async () => {
  await clear();
  const opened = await open('none/Twice');
  const first = await setAside(opened.tab);
  const second = await setAside(opened.tab, { reason: 'other', note: 'Choose a start date' });
  assert.equal(second.id, first.id);
  const { handoffs } = await form.call('list_handoffs');
  assert.deepEqual(handoffs.map((/** @type {any} */ h) => [h.reason, h.note]), [['other', 'Choose a start date']]);
  const discardable = await (await worker()).evaluate(async (tab) => (await chrome.tabs.get(tab)).autoDiscardable, opened.tab);
  assert.equal(discardable, false);
  await assert.rejects(setAside(999999), { code: 'tab_gone' });

  const folder = join(form.formHome, 'handoffs');
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(folder), [`${first.id}.json`]);
  assert.equal(statSync(join(folder, `${first.id}.json`)).mode & 0o777, 0o600);
});

test('finished tabs can be closed, but not one that waits for the Applicant or that Form did not open', async () => {
  await clear();
  const [done, waiting] = [await open('recaptcha/Done'), await open('recaptcha/Waiting')];
  const { id } = await setAside(waiting.tab);
  const own = await (await worker()).evaluate(async () => (await chrome.tabs.create({ url: 'about:blank', active: false })).id ?? -1);
  const listed = async () => (await form.call('list_tabs')).tabs;
  const before = await listed();
  const find = (/** @type {number} */ tab) => before.find((/** @type {any} */ item) => item.tab === tab);
  assert.deepEqual([find(done.tab).submitted, find(done.tab).waiting_on_applicant], [false, false]);
  assert.equal(find(waiting.tab).waiting_on_applicant, true);
  assert.equal(find(own), undefined);

  const { results } = await form.call('close_tabs', { tabs: [done.tab, waiting.tab, own] });
  assert.deepEqual(results.map((/** @type {any} */ result) => result.status), ['closed', 'kept', 'not_open']);
  await (await worker()).evaluate((tab) => chrome.tabs.get(tab), own);
  await eventually(async () => assert.ok(!(await listed()).some((/** @type {any} */ item) => item.tab === done.tab)));

  await form.call('finish_handoff', { id });
  assert.equal((await form.call('close_tabs', { tabs: [waiting.tab] })).results[0].status, 'closed');
});

test('the panel shows one thing at a time, takes the answer and moves on', async () => {
  await clear();
  const panel = await form.formPage('panel.html');
  await panel.getByText('Nothing needs you right now.').waitFor();

  const [one, two, three] = [await open('hcaptcha/One'), await open('none/Two'), await open('none/Three')];
  const { id } = await setAside(two.tab, { reason: 'question', question: 'When could you start?', choices: ['Now', 'In a month'], job: 'Writer', employer: 'Globex' });
  await setAside(one.tab, { job: 'Product Designer', employer: 'Acme' });
  const startDate = await setAside(three.tab, { reason: 'question', question: 'When can you start?', job: 'Editor', employer: 'Initech', deferPrompt: true });
  await panel.getByRole('heading', { name: '3 jobs need you' }).waitFor();
  assert.deepEqual(await panel.locator('.list .open').allInnerTexts(), ['Product Designer\nAcme\nCAPTCHA', 'Editor\nInitech\nWhen can you start?']);
  assert.equal(await badge(), '3');

  // A half-typed answer survives the list changing underneath it.
  const box = panel.getByRole('textbox', { name: 'When could you start?' });
  await box.fill('In two');
  await form.call('finish_handoff', { id: startDate.id });
  await panel.getByRole('heading', { name: '2 jobs need you' }).waitFor();
  assert.equal(await box.inputValue(), 'In two');
  await box.fill('In two weeks');
  await box.press('Enter');
  await panel.getByRole('heading', { name: '1 job needs you' }).waitFor();
  assert.equal((await handoff(id)).answer, 'In two weeks');
  await badgeIs('1');

  await panel.getByRole('button', { name: 'Solve it' }).click();
  await eventually(async () => assert.equal(await activeTab(), one.tab));
  await run('hcaptcha/One', 'solve()');
  await panel.getByText('Nothing needs you right now.').waitFor();
  await badgeIs('');
  const { ready } = await form.call('wait_for_applicant');
  assert.equal(ready.length, 2);
  await panel.close();
});

test('Clear all dismisses local requests and leaves chat agreements and tabs alone', async () => {
  await clear();
  const { tab } = await open('none/Sign');
  const { id } = await setAside(tab, { reason: 'agreement', question: 'Do you agree to sign?', job: 'Sign', deferPrompt: true });
  const privacy = await setAside((await open('none/Privacy')).tab, { reason: 'question', question: 'Accept the privacy notice?', chatOnly: true });
  for (const job of ['One', 'Two']) await setAside((await open('none/' + job)).tab, { job, reason: 'other' });
  const panel = await form.formPage('panel.html');
  await panel.getByRole('heading', { name: '2 jobs need you' }).waitFor();
  await panel.getByRole('button', { name: 'Clear all' }).click();
  await panel.getByText('Nothing needs you right now.').waitFor();
  await badgeIs('');
  assert.equal('can_sign' in (await handoff(id)), false);
  assert.equal((await handoff(privacy.id)).chatOnly, true);
  assert.equal((await form.call('wait_for_applicant')).still_waiting, 2);
  assert.equal(form.page('none/Two').isClosed(), false);
  await panel.close();
  await clear();
});

test('a final log entry clears only its own request', async () => {
  const { tab } = await open('none/Logged');
  const { id } = await setAside(tab, { reason: 'other' });
  await form.call('log_jobs', { jobs: [{ url: practice.url + '/none/Logged', employer: 'Practice Co', job: 'Designer', outcome: 'submitted' }] });
  await badgeIs('');
  assert.equal(await handoff(id), undefined);
});

test('skipping and dismissing work from the keyboard and leave the tab alone', async () => {
  await clear();
  const [one, two] = [await open('hcaptcha/First'), await open('none/Second')];
  await setAside(one.tab, { job: 'First', employer: 'Acme' });
  await setAside(two.tab, { reason: 'other', note: 'Upload your portfolio.', job: 'Second', employer: 'Globex' });
  const panel = await form.formPage('panel.html');
  await panel.getByRole('button', { name: 'Skip for now' }).focus();
  await panel.keyboard.press('Enter');
  await panel.locator('.focus .job', { hasText: 'Second' }).waitFor();
  await panel.getByRole('button', { name: 'Dismiss Second at Globex' }).focus();
  await panel.keyboard.press('Enter');
  await panel.locator('.focus .job', { hasText: 'First' }).waitFor();
  await panel.getByRole('button', { name: 'Dismiss First at Acme' }).focus();
  await panel.keyboard.press('Enter');
  await panel.getByText('Nothing needs you right now.').waitFor();
  await badgeIs('');
  assert.equal(form.page('hcaptcha/First').isClosed(), false);
  await panel.close();
});

test('the panel opens the memory page and can turn off Auto-submit', async () => {
  for (const page of form.browser.pages().filter((candidate) => candidate.url().endsWith('/memory.html'))) await page.close();
  const panel = await form.formPage('panel.html');
  await panel.getByRole('button', { name: 'Memory' }).click();
  await eventually(() => assert.ok(form.browser.pages().some((page) => page.url().endsWith('/memory.html'))));
  await panel.getByRole('switch', { name: 'Submit applications for me' }).setChecked(false);
  await eventually(async () => assert.equal((await form.call('form_status')).autoSubmit, false));
  await panel.getByRole('switch', { name: 'Submit applications for me' }).setChecked(true);
  await eventually(async () => assert.equal((await form.call('form_status')).autoSubmit, true));
  await panel.close();
});

test('if a tab is gone, choosing its Handoff opens the application again', async () => {
  const opened = await open('none/Lost');
  const { id } = await setAside(opened.tab, { job: 'Lost' });
  await form.page('none/Lost').close();
  await eventually(async () => assert.equal((await handoff(id)).tab_open, false));
  assert.equal('tab' in (await handoff(id)), false);

  const panel = await form.formPage('panel.html');
  await panel.getByRole('button', { name: 'Solve it' }).click();
  await eventually(async () => assert.equal((await handoff(id)).tab_open, true));
  const { tab } = await handoff(id);
  assert.equal(await activeTab(), tab);
  assert.equal((await read(tab)).title, 'Lost at Practice Co');
  await clear();
});

test('the number on the toolbar button is right after the service worker restarts', async () => {
  const opened = await open('none/Badge');
  await setAside(opened.tab);
  await (await worker()).evaluate(() => chrome.action.setBadgeText({ text: '9' }));
  const session = await /** @type {import('playwright').Browser} */ (form.browser.browser() ?? null)?.newBrowserCDPSession?.();
  assert.ok(session, 'needs a browser session');
  const { targetInfos } = await session.send('Target.getTargets');
  const target = targetInfos.find((info) => info.type === 'service_worker' && info.url.endsWith('/background.js'));
  await session.send('Target.closeTarget', { targetId: target?.targetId ?? '' });
  const page = await form.formPage('panel.html');
  await eventually(async () => assert.equal(await page.evaluate(() => chrome.action.getBadgeText({})), '1'));
  await page.close();
  assert.equal((await form.call('list_handoffs')).handoffs[0].tab_open, true);
  await clear();
});

test('Handoffs survive a restart of Chrome and never point at another tab', async () => {
  const opened = await open('none/Survivor');
  const { id } = await setAside(opened.tab, { job: 'Survivor' });
  await form.restartBot();
  await form.restartBrowser();
  assert.equal((await form.call('form_status')).connected, true);
  await badgeIs('1');

  // Whatever has that number now, it isn't this application.
  const path = join(form.formHome, 'handoffs', `${id}.json`);
  const stranger = await open('none/Stranger');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), tab: stranger.tab }));
  assert.equal((await handoff(id)).tab_open, false);

  const again = await form.call('open_application', { url: (await handoff(id)).url });
  assert.equal((await handoff(id)).tab_open, true);
  assert.equal((await handoff(id)).tab, again.tab);
  assert.equal((await setAside(again.tab, { job: 'Survivor' })).id, id);
});

test('if the connector stops, the list says so and comes back by itself', async () => {
  const panel = await form.formPage('panel.html');
  await panel.locator('.focus .job', { hasText: 'Survivor' }).waitFor();
  const { result } = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'form.ask', method: 'host.ping' }));
  const wrapper = join(dirname(form.formHome), 'host.sh');
  renameSync(wrapper, `${wrapper}.off`);
  process.kill(result.pid);
  await panel.getByText('Form can’t show your list right now').waitFor();
  const offline = await panel.locator('#offline').innerText();
  assert.match(offline, /reconnect Form/);
  assert.doesNotMatch(offline, /form check/);
  assert.equal(await panel.locator('#mine').isVisible(), false);
  renameSync(`${wrapper}.off`, wrapper);
  await panel.locator('.focus .job', { hasText: 'Survivor' }).waitFor({ timeout: 60_000 });
  assert.equal(await panel.locator('#offline').isVisible(), false);
  await panel.close();
});

test('the Bot can list and finish Handoffs while Chrome is closed', async () => {
  await form.browser.close();
  const { handoffs, problem } = await form.call('list_handoffs');
  assert.deepEqual(handoffs.map((/** @type {any} */ h) => [h.job, h.tab_open]), [['Survivor', null]]);
  assert.match(problem, /Chrome/);
  await form.call('finish_handoff', { id: handoffs[0].id });
  assert.deepEqual((await form.call('list_handoffs')).handoffs, []);
});
