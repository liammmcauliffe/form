/**
 * Form looks at a waiting CAPTCHA every second while the Applicant solves it, in the same page. It
 * can't go over every question each time, and it still has to know exactly when the CAPTCHA is done.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { startForm } from './harness.js';
import { startChecks, WIDGETS } from './practice/checks.js';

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

const run = (/** @type {string} */ part, /** @type {string} */ script) => form.page(part).evaluate(script);

/** Opens a practice page and sets it aside. `prepare` runs in the page first. @param {string} path @param {string} [prepare] */
async function waitFor(path, prepare) {
  const { tab } = await form.call('open_application', { url: `${practice.url}/${path}` });
  if (prepare) await run(path, prepare);
  const { id } = await form.call('set_aside', { tab, reason: 'captcha', note: 'Solve the CAPTCHA', employer: 'Practice Co', job: path });
  const isSolved = async () => (await form.call('list_handoffs')).handoffs.find((/** @type {any} */ open) => open.id === id).captcha_solved;
  return { tab, isSolved };
}

/** Counts how often Form goes over every question in a tab, from now on. @param {number} tab */
async function countPasses(tab) {
  const worker = form.browser.serviceWorkers()[0] ?? await form.browser.waitForEvent('serviceworker');
  const inPage = (/** @type {boolean} */ isStart) => worker.evaluate(async ([id, start]) => {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: /** @type {number} */ (id) },
      args: [Boolean(start)],
      func: (begin) => {
        const page = /** @type {any} */ (globalThis);
        if (begin) {
          page.passes = 0;
          let ms = page.__form.lookMs;
          Object.defineProperty(page.__form, 'lookMs', {
            get: () => ms,
            set: (value) => { ms = value; page.passes++; },
          });
        }
        return Number(page.passes);
      },
    });
    return result;
  }, [tab, isStart]);
  await inPage(true);
  return () => inPage(false);
}

test('looking at an unsolved CAPTCHA never goes over every question', async () => {
  for (const kind of ['recaptcha', 'hcaptcha', 'turnstile']) {
    const { tab, isSolved } = await waitFor(`application/${kind}/Watched`);
    const passes = await countPasses(tab);
    for (let look = 0; look < 5; look++) assert.equal(await isSolved(), false);
    assert.equal(await passes(), 0, kind);
    await form.call('read_form', { tab });
    assert.ok(Number(await passes()) > 0, kind);
    await run(`application/${kind}/Watched`, 'solve()');
    assert.equal(await isSolved(), true, kind);
  }
});

test('an answer that ran out, a new widget and a second CAPTCHA all count as unsolved', async () => {
  const path = 'recaptcha/Changing';
  const { isSolved } = await waitFor(path);
  await run(path, 'solve()');
  assert.equal(await isSolved(), true);
  await run(path, `document.querySelector('[name="g-recaptcha-response"]').value = ''`);
  assert.equal(await isSolved(), false);

  await run(path, 'solve()');
  await run(path, `{
    const old = document.querySelector('.g-recaptcha');
    const next = old.cloneNode(true);
    next.querySelector('textarea').value = '';
    old.replaceWith(next);
  }`);
  assert.equal(await isSolved(), false);

  await run(path, 'solve()');
  assert.equal(await isSolved(), true);
  await run(path, `document.querySelector('form').insertAdjacentHTML('beforeend', ${JSON.stringify(WIDGETS.hcaptcha)})`);
  assert.equal(await isSolved(), false);
  await run(path, 'solve()');
  assert.equal(await isSolved(), true);
});

test('a solved CAPTCHA beside an empty Text CAPTCHA is not done', async () => {
  const path = 'hcaptcha/Both';
  const { isSolved } = await waitFor(path);
  await run(path, `document.querySelector('form').insertAdjacentHTML('beforeend', '<label>Enter the characters shown in the image <input id="letters"></label>')`);
  await run(path, 'solve()');
  assert.equal(await isSolved(), false);
  await run(path, `document.querySelector('#letters').value = 'X7KQ'`);
  assert.equal(await isSolved(), true);
});

test('a Turnstile that comes back gets time to pass by itself before it counts as unsolved', async () => {
  const path = 'turnstile/Again';
  const { isSolved } = await waitFor(path);
  await run(path, 'solve()');
  assert.equal(await isSolved(), true);
  await run(path, `{
    const holder = document.querySelector('#turnstile');
    const next = holder.cloneNode();
    next.attachShadow({ mode: 'closed' }).innerHTML = ${JSON.stringify(WIDGETS.turnstile)}.match(/<iframe.*?<[/]iframe>/)[0];
    next.innerHTML = '<input type="hidden" name="cf-turnstile-response">';
    holder.replaceWith(next);
    setTimeout(() => { next.querySelector('input').value = 'secret-token'; }, 1200);
  }`);
  assert.equal(await isSolved(), true);
});
