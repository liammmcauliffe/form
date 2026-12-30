import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

/**
 * Pages that go to another address while Form waits in them. Chrome keeps such a page for the Back
 * button, and a script that was waiting in it never answers.
 */
const page = (/** @type {string} */ title, /** @type {string} */ body, script = '') =>
  `<!doctype html><title>${title}</title><h1>${title}</h1>${body}<script>${script}</script>`;
/** Form keeps a page where it is until 300 ms after an answer, and this one is still changing by then. @param {string} next */
const step = (next) => page('Step 1', '<form><label>First name <input></label></form><p></p>', `
  document.querySelector('input').oninput = () => {
    setInterval(() => { document.querySelector('p').textContent += '.'; }, 100);
    setTimeout(() => { location.href = '${next}'; }, 600);
  };`);
const PAGES = /** @type {Record<string, string>} */ ({
  '/check': page('Just a moment...', '<p>Checking your browser before you continue</p>', "setTimeout(() => { location.href = '/apply'; }, 800);"),
  '/code': page('Verify your email', '<p>Enter the verification code we sent you.</p><label for="code">Verification code</label><input id="code" maxlength="6" autocomplete="one-time-code">', `
    code.oninput = async () => { if (code.value.length === 6) { await fetch('/sent', { method: 'POST' }); location.href = '/apply'; } };`),
  '/answer': step('/apply'),
  '/lost': step('/unreachable'),
  '/slow': page('Your application', '<form><label>First name <input></label><button>Submit application</button></form><p></p>', `
    leaveSoon = () => {
      setInterval(() => { document.querySelector('p').textContent += '.'; }, 100);
      setTimeout(() => { location.href = '/apply'; }, 1000);
    };`),
  '/apply': page('Your application', '<form><label>First name <input></label><button>Submit application</button></form>', `
    document.querySelector('form').onsubmit = (event) => { event.preventDefault(); void fetch('/applied', { method: 'POST' }); };`),
});
let codes = 0;
let applied = 0;
const server = createServer((request, response) => {
  if (request.url === '/sent') codes++;
  if (request.url === '/applied') applied++;
  if (request.url === '/unreachable') return void response.destroy();
  response.setHeader('content-type', 'text/html');
  response.end(PAGES[request.url ?? ''] ?? '');
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let port = 0;
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  port = /** @type {any} */ (server.address()).port;
  form = await startForm({ autoSubmit: true });
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

const open = (/** @type {string} */ name) => form.call('open_application', { url: `http://${name}.localhost:${port}/${name}` });

/** Form gives a page that says nothing 45 s. @template T @param {Promise<T>} work @returns {Promise<T>} */
async function soon(work) {
  const started = performance.now();
  try {
    return await work;
  } finally {
    const took = performance.now() - started;
    assert.ok(took < 20_000, `it took ${Math.round(took)} ms`);
  }
}

describe('a page that goes to another address while Form waits in it', { concurrency: true, timeout: 120_000 }, () => {
  test('is followed when a check passes by itself', async () => {
    const opened = await soon(open('check'));
    assert.equal(opened.title, 'Your application');
    assert.equal(field(opened, 'First name').value, '');
  });

  test('takes an emailed code that sends itself once', async () => {
    const { tab } = await open('code');
    const entered = await soon(form.call('enter_code', { tab, code: '493027' }));
    assert.equal(entered.status, 'accepted');
    assert.equal(entered.form.title, 'Your application');
    assert.equal(codes, 1);
  });

  test('never has an answer reported as filled that the new page doesn’t hold', async () => {
    const opened = await open('answer');
    const { results, form: now } = await soon(form.call('fill_form', { tab: opened.tab, answers: [{ field: field(opened, 'First name').id, value: 'Ada' }] }));
    assert.equal(results[0].status, 'not_found');
    assert.equal(now.title, 'Your application');
    assert.equal(field(now, 'First name').value, '');
  });

  test('is reported as unreachable when the new address is', async () => {
    const opened = await open('lost');
    const filling = form.call('fill_form', { tab: opened.tab, answers: [{ field: field(opened, 'First name').id, value: 'Ada' }] });
    await soon(assert.rejects(filling, (/** @type {any} */ error) => error.code === 'page_unavailable'));
  });

  test('never has the page that came instead submitted', async () => {
    const opened = await open('slow');
    await form.page('//slow.').evaluate('leaveSoon()');
    const submitting = form.call('submit_application', { tab: opened.tab });
    await soon(assert.rejects(submitting, (/** @type {any} */ error) => error.code === 'page_changed'));
    assert.equal(applied, 0);
  });
});
