/** The private link: another device answers and solves what's waiting on the agent's computer. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { schnorr } from '../extension/vendor/secp256k1.js';
import { Peer } from '../extension/shared/peer.js';
import { encodeLine, lineDecoder } from '../src/shared/framing.js';
import { pollEvery, startForm } from './harness.js';
import { startRelay } from './practice/relay.js';

const site = fileURLToPath(new URL('../site', import.meta.url));
const TYPES = /** @type {Record<string, string>} */ ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml' });
/** What the application's own server got. @type {string[]} */
const sent = [];
/** @type {string[]} */
const presses = [];

/** hCaptcha's box, on another site than the application, as the real one is. It only takes real clicks. */
const widget = `<!doctype html><body style="margin:0;background:#eee"><button id="box" style="position:absolute;left:20px;top:20px;width:40px;height:40px">ok</button><script>
  box.onclick = (event) => { if (event.isTrusted) parent.postMessage('solved', '*'); };
  onpointerdown = (event) => fetch('/pressed?' + Math.round(event.clientX) + ',' + Math.round(event.clientY));
</script>`;
const application = (/** @type {string} */ job, /** @type {number} */ port) => `<!doctype html><meta charset="utf-8"><title>${job} at Practice Co</title><h1>${job}</h1>
  <form method="post" action="/sent/${job}"><label>First Name <input name="first" value="Robin"></label><div style="height:1800px"></div>
  ${job.startsWith('Letters')
    ? '<div><img alt="" width="160" height="50" src="data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'160\' height=\'50\'><text x=\'10\' y=\'35\' font-size=\'30\'>X7KQ</text></svg>"><label>Enter the characters shown in the image <input name="captcha" id="captcha"></label></div>'
    : `<div class="h-captcha"><iframe title="Widget containing checkbox for hCaptcha security challenge" style="width:303px;height:78px;border:0" src="http://127.0.0.1:${port}/captcha/v1/0a/static/hcaptcha.html#frame=checkbox&size=normal"></iframe><textarea name="h-captcha-response" style="display:none"></textarea></div>`}
  <button>Submit application</button></form>
  <script>onmessage = ({ data }) => { if (data === 'solved') document.querySelector('[name=h-captcha-response]').value = 'token'; };</script>`;

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startRelay>>} */
let relay;
/** @type {import('playwright').Browser} */
let phones;
/** @type {import('node:http').Server} */
let server;
let url = '';
before(async () => {
  relay = await startRelay();
  server = createServer((request, response) => {
    const { pathname, search } = new URL(request.url ?? '/', 'http://localhost');
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    if (pathname.startsWith('/live') || pathname.startsWith('/vendor')) {
      const path = join(site, pathname === '/live' || pathname === '/live/' ? 'live/index.html' : pathname);
      response.setHeader('content-type', TYPES[extname(path)] ?? 'text/plain');
      try { response.end(readFileSync(path)); } catch { response.writeHead(404).end(); }
      return;
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (pathname === '/pressed') presses.push(search.slice(1));
    if (pathname.startsWith('/captcha/')) response.end(widget);
    else if (pathname.startsWith('/sent/')) {
      sent.push(pathname.slice(6));
      response.end('<!doctype html><title>Thank you</title><h1>Thank you for applying</h1><p>Your application has been submitted.</p>');
    } else response.end(application(pathname.slice(1), port));
  });
  await new Promise((resolve) => server.listen(0, () => resolve(undefined)));
  url = `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  form = await startForm({ autoSubmit: true, env: { FORM_RELAYS: relay.url, FORM_LIVE_SITE: `${url}/live/` } });
  phones = await chromium.launch({ channel: 'chromium', headless: !process.env.HEADED });
});
after(async () => {
  await form?.close();
  await phones?.close();
  await relay?.close();
  server?.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const open = (/** @type {string} */ job) => form.call('open_application', { url: `${url}/${job}` });
const setAside = (/** @type {number} */ tab, /** @type {any} */ details) => form.call('set_aside', { tab, note: 'Needs you', employer: 'Practice Co', ...details });
/** Opens the link on a phone. @param {string} link @param {string} [extra] */
async function phone(link, extra = '') {
  const page = await phones.newPage({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await page.addInitScript(() => {
    const Real = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Real {
      /** @param {any} setup */
      constructor(setup) {
        super(setup);
        /** @type {any} */ (window).peer = this;
      }
    };
  });
  await page.goto(link.replace('#', `?relays=${encodeURIComponent(relay.url)}${extra}#`));
  return page;
}
const until = pollEvery(100, 15_000);
const waiting = async (/** @type {string} */ id) => (await form.call('list_handoffs')).handoffs.find((/** @type {any} */ item) => item.id === id);
const clear = async () => {
  for (const { id } of (await form.call('list_handoffs')).handoffs) await form.call('finish_handoff', { id });
};
/** Taps the box in the picture of the check. @param {import('playwright').Page} page */
async function tapBox(page) {
  const picture = page.locator('.picture');
  await picture.waitFor({ timeout: 20_000 });
  const box = /** @type {{x: number, y: number, width: number, height: number}} */ (await picture.boundingBox());
  // The box's middle is 40px into a 303px widget, which has 6px around it.
  await page.touchscreen.tap(box.x + (46 / 315) * box.width, box.y + (46 / 90) * box.height);
}

for (const [way, extra] of [['straight to each other', ''], ['through the relays only', '&relayed']]) {
  test(`a phone answers, solves a CAPTCHA and the next one comes up: ${way}`, async () => {
    await clear();
    const name = extra ? 'Relayed' : 'Direct';
    const [asks, checks] = [await open(`${name}Asks`), await open(`${name}Checks`)];
    const question = await setAside(asks.tab, { reason: 'question', question: 'When could you start?', choices: ['Now', 'In two weeks'], job: 'Writer' });
    const captcha = await setAside(checks.tab, { reason: 'captcha', job: `${name} Designer`, sendWhenSolved: true });
    assert.match(question.phoneLink, /\/live\/#[\w-]{43}$/);

    const page = await phone(question.phoneLink, extra);
    await page.getByRole('heading', { name: '2 jobs need you' }).waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: 'In two weeks' }).tap();
    await page.getByRole('heading', { name: '1 job needs you' }).waitFor();
    assert.equal((await waiting(question.id)).answer, 'In two weeks');

    const isDirect = () => page.evaluate(() => /** @type {any} */ (window).peer.connectionState === 'connected');
    assert.equal(await until(isDirect, extra ? 500 : 10_000), !extra);
    const before = presses.length;
    await tapBox(page);
    await page.getByText('You’re all caught up').waitFor({ timeout: 20_000 });
    const result = await until(async () => (await waiting(captcha.id)).result, 40_000);
    assert.equal(result?.status, 'submitted', JSON.stringify(result));
    assert.ok(sent.includes(`${name}Checks`));
    assert.ok(presses.length > before);
    const [x, y] = (presses.at(-1) ?? '').split(',').map(Number);
    assert.ok(Math.abs(x - 40) < 4 && Math.abs(y - 40) < 4, `pressed at ${x},${y}`);

    const { ready } = await form.call('wait_for_applicant');
    assert.deepEqual(ready.map((/** @type {any} */ item) => item.id).sort(), [question.id, captcha.id].sort());
    assert.equal((await form.call('list_applications', { employer: 'Practice Co' })).jobs.some((/** @type {any} */ job) => job.job === `${name} Designer` && job.outcome === 'submitted'), true);
    await page.close();
  });
}

test('letters typed on the phone reach a Text CAPTCHA, and nothing else on the page', async () => {
  await clear();
  const { tab } = await open('Letters');
  const { id, phoneLink } = await setAside(tab, { reason: 'captcha', job: 'Editor' });
  const page = await phone(phoneLink);
  await page.getByLabel('Type what you see').fill('X7KQ', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Done' }).click();
  assert.ok(await until(async () => (await waiting(id)).captcha_solved));
  assert.equal(await form.page('/Letters').locator('#captcha').inputValue(), 'X7KQ');
  assert.equal(await form.page('/Letters').locator('[name=first]').inputValue(), 'Robin');
  assert.equal(sent.includes('Letters'), false, 'it was not asked to send this one');
  await page.close();
});

test('relays see nothing readable, and every message is properly signed', async () => {
  assert.ok(relay.seen.length > 10);
  const text = JSON.stringify(relay.seen);
  for (const word of ['Practice Co', 'Designer', 'two weeks', 'X7KQ', 'cards']) assert.equal(text.includes(word), false, word);
  const bytes = (/** @type {string} */ hex) => Uint8Array.from(Buffer.from(hex, 'hex'));
  for (const event of relay.seen) assert.equal(await schnorr.verifyAsync(bytes(event.sig), bytes(event.id), bytes(event.pubkey)), true);
});

test('a new link shuts out the old one, and turning it off closes the connection', async () => {
  await clear();
  const { tab } = await open('Late');
  const { phoneLink } = await setAside(tab, { reason: 'question', question: 'Still there?', job: 'Late' });
  const memory = await form.formPage('memory.html');
  await memory.getByRole('button', { name: 'Phone', exact: true }).click();
  await memory.getByRole('button', { name: 'Show QR code' }).click();
  const code = memory.locator('#qr canvas');
  await code.waitFor({ timeout: 5000 });
  assert.equal(await code.evaluate((canvas) => {
    const ctx = /** @type {HTMLCanvasElement} */ (canvas).getContext('2d');
    return ctx?.getImageData(0, 0, 1, 1).data[0] === 255 && ctx.getImageData(54, 54, 1, 1).data[0] < 32;
  }), true);
  await memory.getByRole('button', { name: 'Make a new link' }).click();
  assert.equal(await code.isVisible(), false);
  await memory.getByText('The old link no longer works.').waitFor();
  const old = await phone(phoneLink);
  const next = (await form.call('list_handoffs')).phoneLink;
  assert.notEqual(next, phoneLink);
  const current = await phone(next);
  await current.getByText('Still there?').waitFor({ timeout: 20_000 });
  assert.equal(await old.getByText('Still there?').count(), 0);

  await memory.getByRole('switch', { name: 'Answer from your phone' }).setChecked(false);
  await until(async () => !(await form.call('list_handoffs')).phoneLink);
  assert.equal('phoneLink' in (await form.call('list_handoffs')), false);
  assert.equal((await form.call('form_status')).phoneAccess, false);
  await memory.locator('#link-tools').waitFor({ state: 'hidden' });
  await current.getByText('Reconnecting…').waitFor({ timeout: 60_000 });
  await memory.getByRole('switch', { name: 'Answer from your phone' }).setChecked(true);
  await memory.locator('#link-copy').waitFor();
  for (const page of [old, current, memory]) await page.close();
});

test('another Chrome that has Form shows the same cards in its panel, with nothing to set up', async () => {
  await clear();
  const { tab } = await open('Linked');
  const { id, phoneLink } = await setAside(tab, { reason: 'question', question: 'Which city are you in?', job: 'Linked' });
  const profile = mkdtempSync('/tmp/form-laptop-');
  const extension = fileURLToPath(new URL('../extension', import.meta.url));
  // This one has only the extension: no Form app, and no agent.
  const laptop = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: !process.env.HEADED, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    const worker = laptop.serviceWorkers()[0] ?? await laptop.waitForEvent('serviceworker');
    // What Chrome's own sync brings over. The test's relay stands in for the public ones.
    await worker.evaluate((item) => chrome.storage.sync.set({ 'live.0a1b2c3d': item }), { secret: phoneLink.split('#')[1], name: 'agent', relays: [relay.url], stun: false });
    const panel = await laptop.newPage();
    await panel.goto(new URL('panel.html', worker.url()).href);
    const box = panel.getByRole('textbox', { name: 'Which city are you in?' });
    await box.waitFor({ timeout: 20_000 });
    assert.equal(await panel.locator('#install').isVisible(), false);
    await box.fill('Oslo');
    await panel.getByRole('button', { name: 'Send answer' }).click();
    assert.equal(await until(async () => (await waiting(id)).answer), 'Oslo');
  } finally {
    await laptop.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('the download people install has no links in it, which the Windows installer refuses', () => {
  const list = execFileSync('sh', ['-c', 'git archive --worktree-attributes HEAD | tar -tvf -'], { cwd: join(site, '..'), encoding: 'utf8', maxBuffer: 1e8 }).split('\n');
  assert.ok(list.length > 100);
  assert.deepEqual(list.filter((line) => line.startsWith('l')), []);
});

test('the Bot cannot answer for the Applicant, or open their link', async () => {
  await clear();
  const { tab } = await open('Agree');
  const { id, phoneLink } = await setAside(tab, { reason: 'agreement', question: 'Do you agree to sign?', job: 'Agree', deferPrompt: true });
  const bot = new Peer((message) => socket.write(encodeLine(message)), () => {});
  const socket = connect(join(form.formHome, 'form.sock'));
  const decode = lineDecoder((message) => void bot.receive(message));
  socket.on('data', decode);
  for (const [method, params] of /** @type {[string, any][]} */ ([['handoffs.answer', { id, answer: 'Yes' }], ['handoffs.result', { id, result: { status: 'submitted' } }], ['handoffs.send', { id }], ['live.read', {}], ['live.replace', {}]])) {
    await assert.rejects(bot.request(method, params), { code: 'not_allowed' }, method);
  }
  socket.destroy();
  assert.equal('answer' in (await waiting(id)), false);
  await assert.rejects(form.call('open_application', { url: phoneLink }), { code: 'not_allowed' });
});
