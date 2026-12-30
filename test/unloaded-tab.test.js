import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from './parts.js';
import { field, closeServer, listen, startForm } from './harness.js';

/** Every request for a page, in order. @type {string[]} */
const seen = [];
const html = (/** @type {string} */ body) => `<!doctype html><title>Job</title>${body}`;
const first = '<h1>Apply</h1><form method="post"><label>First name * <input name="first" required></label><label>Resume <input type="file" name="resume"></label><button>Submit application</button></form>';
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '', 'http://x');
  if (pathname === '/favicon.ico') return response.end();
  seen.push(`${request.method} ${pathname}`);
  request.resume();
  response.setHeader('content-type', 'text/html');
  const isPost = request.method === 'POST';
  if (pathname === '/moved' && seen.filter((line) => line === 'GET /moved').length > 1) return response.writeHead(302, { location: '/home' }).end();
  if (pathname === '/home') return response.end(html('<h1>Welcome to Practice Co</h1><p>Careers</p>'));
  if (pathname === '/continue') return response.end(html(first.replace('Submit application', 'Continue') +
    `<script>document.querySelector('form').onsubmit = event => { event.preventDefault(); fetch('/hit', { method: 'POST' }); };</script>`));
  if (pathname === '/steps') return response.end(html('<h1>Step 1</h1><form method="post" action="/step-two"><label>First name * <input name="first" required></label><button>Next</button></form>'));
  if (pathname === '/step-two') {
    return isPost
      ? response.end(html('<h1>Step 2</h1><form method="post" action="/done"><label>Why us? * <textarea name="why" required></textarea></label><button>Submit application</button></form>'))
      : response.writeHead(405).end(html('<h1>Method not allowed</h1>'));
  }
  if (pathname === '/sign-in') return response.end(html('<h1>Sign in</h1><form method="post"><label>Email <input type="email" name="email"></label><label>Password <input type="password" name="password"></label><button>Sign in</button></form>'));
  if (isPost && pathname === '/silent') return response.end(html('<h1>One moment</h1>'));
  if (isPost) return response.end(html('<h1>Thank you for applying</h1><p>Your application was submitted.</p>'));
  response.end(html(first));
});

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let base = '';
before(async () => {
  base = await listen(server);
  // Newer Chromes keep a tab's number when they unload it. Playwright turns off what's still being rolled out.
  form = await startForm({ autoSubmit: true, chromeArgs: ['--enable-features=WebContentsDiscard'] });
});
after(async () => {
  await form?.close();
  closeServer(server);
});

/** Runs in the Extension. @param {(arg: any) => any} work @param {any} [arg] */
const inWorker = async (work, arg) => (form.browser.serviceWorkers()[0] ?? (await form.browser.waitForEvent('serviceworker'))).evaluate(work, arg);
const tabOf = (/** @type {number} */ tab) => inWorker((id) => chrome.tabs.get(id), tab);
async function empty(/** @type {number} */ tab, /** @type {'unload' | 'crash'} */ how = 'unload') {
  if (how === 'unload') await inWorker((id) => chrome.tabs.discard(id).then(() => undefined), tab);
  else {
    const page = form.page((await tabOf(tab)).url);
    const crashed = page.waitForEvent('crash');
    void (await form.browser.newCDPSession(page)).send('Page.crash').catch(() => {});
    await crashed;
  }
  for (let tries = 0; tries < 50 && (await tabOf(tab)).status !== 'unloaded'; tries++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await tabOf(tab)).status, 'unloaded');
}
const open = async (/** @type {string} */ path) => form.call('open_application', { url: `${base}${path}` });
const fill = (/** @type {any} */ page, label = 'First name', value = 'Ada') => form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, label).id, value }] });
const button = (/** @type {any} */ page, /** @type {string} */ label) => page.buttons.find((/** @type {any} */ item) => item.label === label).id;
/** Reads a tab, which has to take less than Form's wait for a page that never loads. @param {number} tab @returns {Promise<any>} */
async function readSoon(tab, tool = 'read_form') {
  const started = performance.now();
  try {
    return await form.call(tool, { tab });
  } catch (/** @type {any} */ error) {
    return { error: error.code, message: error.message };
  } finally {
    const took = performance.now() - started;
    assert.ok(took < 15_000, `${tool} took ${Math.round(took)} ms`);
  }
}
const requests = (/** @type {string} */ path) => seen.filter((line) => line.endsWith(` ${path}`));

test('ordinary answers and uploads leave Chrome free to reclaim memory', async () => {
  const page = await open('/protected');
  assert.equal((await tabOf(page.tab)).autoDiscardable, true);
  await fill(page);
  assert.equal((await tabOf(page.tab)).autoDiscardable, true);

  const file = join(form.formHome, 'resume.pdf');
  writeFileSync(file, '%PDF-1.4');
  await form.call('save_resume', { path: file });
  const other = await open('/protected-file');
  assert.equal((await form.call('attach_resume', { tab: other.tab, field: other.uploads[0].id })).status, 'attached');
  assert.equal((await tabOf(other.tab)).autoDiscardable, true);
});

for (const how of /** @type {const} */ (['unload', 'crash'])) {
  test(`after ${how === 'unload' ? 'Chrome unloaded it' : 'a crash'}, a page is opened again by its address, and the Bot is told`, async () => {
    const path = `/apply-${how}`;
    const page = await open(`${path}#/questions`);
    await fill(page);
    await empty(page.tab, how);

    const refused = await form.call('fill_form', { tab: page.tab, answers: [{ field: page.fields[0].id, value: 'Ada' }] }).catch((error) => error);
    assert.equal(refused.code, 'page_unloaded');
    const pressed = await form.call('submit_application', { tab: page.tab }).catch((error) => error);
    assert.equal(pressed.code, 'page_unloaded');
    assert.equal(requests(path).length, 1);

    const again = await readSoon(page.tab);
    assert.equal(again.reopened, true);
    assert.match(again.message, /unsaved answers may be gone/i);
    assert.equal(field(again, 'First name').value, '');
    assert.deepEqual(requests(path), [`GET ${path}`, `GET ${path}`]);

    await fill(again);
    const reread = await readSoon(page.tab);
    assert.equal(field(reread, 'First name').value, 'Ada');
    assert.equal(reread.reopened, undefined);
    assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'submitted');
    assert.equal(requests(path).filter((line) => line.startsWith('POST')).length, 1);
  });
}

test('autofill says that the page was opened again', async () => {
  const page = await open('/autofill');
  await empty(page.tab);
  const again = await readSoon(page.tab, 'autofill');
  assert.equal(again.reopened, true);
  assert.match(again.message, /opened it again/);
});

test('a page that came from sending a step is left alone', async () => {
  const page = await open('/steps');
  await fill(page);
  const second = await form.call('press_button', { tab: page.tab, button: button(page, 'Next') });
  await fill(second.form, 'Why us?', 'Because');
  await empty(page.tab, 'crash');
  const again = await readSoon(page.tab);
  assert.equal(again.error, 'page_unloaded');
  assert.deepEqual(requests('/step-two'), ['POST /step-two']);
  assert.deepEqual(requests('/done'), []);
});

test('a page that now leads elsewhere, and a sign-in page, are read as they are', async () => {
  const moved = await open('/moved');
  await empty(moved.tab);
  const home = await readSoon(moved.tab);
  assert.equal(home.reopened, true);
  assert.match(home.url, /\/home$/);
  assert.equal(home.submitted, undefined);

  const signIn = await open('/sign-in');
  await empty(signIn.tab);
  const again = await readSoon(signIn.tab);
  assert.equal(again.reopened, true);
  assert.equal(again.login.length, 1);
});

test('an application that was sent is never opened again', async () => {
  const sent = await open('/sent');
  await fill(sent);
  assert.equal((await form.call('submit_application', { tab: sent.tab })).status, 'submitted');
  await empty(sent.tab, 'crash');
  const known = await readSoon(sent.tab);
  assert.equal(known.submitted, true);
  assert.match(known.evidence, /Thank you|submitted/i);
  assert.equal((await readSoon(sent.tab, 'submit_application')).status, 'submitted');
  assert.deepEqual(requests('/sent'), ['GET /sent', 'POST /sent']);
});

test('an application that may have been sent is never opened again', async () => {
  const silent = await open('/silent');
  await fill(silent);
  assert.equal((await form.call('submit_application', { tab: silent.tab })).status, 'unclear');
  await empty(silent.tab, 'crash');
  const unsure = await readSoon(silent.tab);
  assert.equal(unsure.submitted, undefined);
  assert.match(unsure.message, /already pressed submit.*couldn't tell/);
  const refused = await readSoon(silent.tab, 'submit_application');
  assert.equal(refused.status, 'unclear');
  assert.deepEqual(requests('/silent'), ['GET /silent', 'POST /silent']);
});

test('a later read cannot make a silent Continue safe to repeat', async () => {
  const page = await open('/continue');
  await fill(page);
  const next = page.buttons.find((/** @type {any} */ item) => item.label === 'Continue');
  assert.equal(next.mayBeLast, true);
  await form.call('press_button', { tab: page.tab, button: next.id });
  assert.equal((await readSoon(page.tab)).url, page.url);
  await empty(page.tab, 'crash');
  for (const tool of ['read_form', 'autofill']) assert.equal((await readSoon(page.tab, tool)).error, 'page_unloaded');
  assert.deepEqual(requests('/continue'), ['GET /continue']);
  assert.deepEqual(requests('/hit'), ['POST /hit']);
});

test('a Handoff or a visit by the Applicant prevents recovery even after another read', async () => {
  for (const looked of [false, true]) {
    const path = `/waiting-${looked}`;
    const page = await open(path);
    await fill(page);
    if (!looked) await form.call('set_aside', { tab: page.tab, reason: 'question', question: 'Which office?', note: 'Pick an office', employer: `Practice ${looked}`, job: 'Engineer' });
    if (!looked) {
      assert.equal((await tabOf(page.tab)).autoDiscardable, false);
      await inWorker((id) => chrome.tabs.update(id, { autoDiscardable: true }), page.tab);
    } else {
      const [{ id }] = await inWorker(() => chrome.tabs.query({ active: true }));
      await inWorker((tab) => chrome.tabs.update(tab, { active: true }).then(() => undefined), page.tab);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await inWorker((tab) => chrome.tabs.update(tab, { active: true }).then(() => undefined), id);
    }
    assert.equal((await readSoon(page.tab)).url, page.url);
    await empty(page.tab, 'crash');
    const again = await readSoon(page.tab);
    assert.equal(again.error, 'page_unloaded');
    assert.equal(requests(path).length, 1);
    if (looked) continue;
    const { handoffs } = await form.call('list_handoffs');
    assert.equal(handoffs.find((/** @type {any} */ item) => item.employer === `Practice ${looked}`).tab, page.tab);
  }
});

test('a different address in the same background tab is never opened again', async () => {
  const page = await open('/original');
  await form.page('/original').evaluate(() => history.replaceState({}, '', '/other'));
  assert.equal((await readSoon(page.tab)).url, base + '/other');
  await empty(page.tab);
  assert.equal((await readSoon(page.tab)).error, 'page_unloaded');
  assert.deepEqual(requests('/other'), []);
});

test('a page left for the Applicant to submit stays closed', async () => {
  const setup = await form.formPage('memory.html');
  const autoSubmit = (/** @type {boolean} */ enabled) => setup.evaluate((value) =>
    chrome.runtime.sendMessage({ type: 'form.ask', method: 'settings.save', params: { autoSubmit: value } }), enabled);
  try {
    await autoSubmit(false);
    const page = await open('/ready');
    const { tab } = page;
    await fill(page);
    assert.equal((await form.call('submit_application', { tab })).status, 'ready_to_submit');
    await empty(tab, 'crash');
    assert.match((await readSoon(tab)).message, /waited for the Applicant/);
    assert.equal((await readSoon(tab, 'submit_application')).status, 'unclear');
    assert.deepEqual(requests('/ready'), ['GET /ready']);
  } finally {
    await autoSubmit(true);
    await setup.close();
  }
});
