/** Chrome refuses to send a form with a required answer missing, and only shows a bubble, which isn't part of the page. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startForm } from './harness.js';

const NEXT_STEP = "document.body.innerHTML = '<h1>Step 2</h1><label>City <input></label>'";
/** What the page does itself when Next is pressed. What comes late takes 2 s, unless it says otherwise. @type {Record<string, string>} */
const SCRIPTS = {
  '/plain': '',
  '/counts': "next.onclick = () => navigator.sendBeacon('/count')",
  '/checks-itself': `next.onclick = () => { form.checkValidity(); setTimeout(() => { ${NEXT_STEP} }, 2000); }`,
  '/fetches': `next.onclick = async () => { await null; await fetch('/slow'); ${NEXT_STEP} }`,
  '/saved-fetch': `const saved = fetch.bind(window); next.onclick = async () => { await saved('/slow'); ${NEXT_STEP} }`,
  '/very-late': `next.onclick = () => setTimeout(() => { ${NEXT_STEP} }, 5000)`,
  '/timer': `next.onclick = () => setTimeout(() => { ${NEXT_STEP} }, 2000)`,
  '/goes': "next.onclick = () => { location.href = '/slow'; }",
  '/other-form': `next.onclick = (event) => { event.preventDefault(); other.reportValidity(); setTimeout(() => { ${NEXT_STEP} }, 2000); }`,
  '/no-check': `form.noValidate = true; form.onsubmit = (event) => { event.preventDefault(); form.reportValidity(); setTimeout(() => { ${NEXT_STEP} }, 2000); }`,
  '/own-errors': `form.addEventListener('invalid', (event) => {
    event.preventDefault();
    later ??= setTimeout(() => { problem.textContent = 'A name is required here'; first.setAttribute('aria-invalid', 'true'); }, 2000);
  }, true); let later;`,
};
const server = createServer(async (request, response) => {
  response.setHeader('content-type', 'text/html');
  if (request.url === '/slow') {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return response.end('<!doctype html><title>Step 2</title><h1>Step 2</h1><label>City <input></label>');
  }
  if (request.url === '/framed') return response.end('<!doctype html><title>Job</title><h1>Job</h1><iframe src="/plain" width="600" height="600"></iframe>');
  response.end(`<!doctype html><title>Step 1</title><h1>Step 1</h1>
    <form id="form" action="/slow"><label>First name <input id="first" required aria-describedby="problem"></label><p id="problem" role="alert"></p><label>Last name <input></label><button id="next">Next</button></form>
    <form id="other"><input required aria-label="Search"></form>
    <script>const [form, other, first, problem, next] = ['form', 'other', 'first', 'problem', 'next'].map((id) => document.getElementById(id)); ${SCRIPTS[request.url ?? ''] ?? ''}</script>`);
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let url = '';
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {any} */ (server.address()).port}`;
  form = await startForm();
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

/** @param {string} path */
async function pressNext(path) {
  const page = await form.call('open_application', { url: url + path });
  const { id } = page.buttons.find((/** @type {any} */ { label }) => label === 'Next');
  const started = performance.now();
  const reply = await form.call('press_button', { tab: page.tab, button: id });
  return { reply, ms: performance.now() - started };
}

for (const path of ['/plain', '/counts', '/framed']) {
  test(`a Next that Chrome itself holds back is answered without waiting for a page that can't come: ${path}`, async () => {
    const { reply, ms } = await pressNext(path);
    assert.equal(reply.status, 'rejected');
    assert.match(reply.message, /"First name" \(required and still empty\)/);
    assert.doesNotMatch(reply.message, /Last name/);
    // It takes about 3.5 s. Waiting for the next page takes 10 s.
    assert.ok(ms < 8000, `it took ${Math.round(ms)} ms`);
  });
}

for (const path of ['/checks-itself', '/fetches', '/saved-fetch', '/timer', '/goes', '/other-form', '/no-check']) {
  test(`a page that moves on by itself is still waited for: ${path}`, async () => {
    const { reply } = await pressNext(path);
    assert.equal(reply.status, 'pressed', reply.message);
    assert.ok(reply.form.fields.some((/** @type {any} */ { label }) => label === 'City'), JSON.stringify(reply.form.fields));
  });
}

test('a page that shows its own error instead of the bubble is still waited for', async () => {
  const { reply } = await pressNext('/own-errors');
  assert.equal(reply.status, 'rejected');
  assert.match(reply.message, /"First name" \(A name is required here\)/);
});

test('an answer that came too early still leads to the page that follows', async () => {
  const { reply } = await pressNext('/very-late');
  assert.equal(reply.status, 'rejected');
  assert.match(reply.message, /If the page has moved on by then, carry on from there instead\./);
  await form.page('/very-late').getByRole('heading', { name: 'Step 2' }).waitFor();
  const filled = await form.call('fill_form', { tab: reply.form.tab, answers: [{ field: reply.form.fields[0].id, value: 'Ada' }] });
  assert.equal(filled.results[0].status, 'not_found');
  assert.deepEqual(filled.form.fields.map((/** @type {any} */ { label }) => label), ['City']);
});
