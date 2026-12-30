/** The choice to accept every privacy notice. It's off unless the Applicant turns it on, and covers nothing else. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

const NOTICE = 'I have read and agree to the Privacy Policy, under which we share my details with partners worldwide.';
const page = (/** @type {string} */ job) => `<!doctype html><meta charset="utf-8"><title>${job}</title><h1>${job}</h1><form action="/sent">
<label>First name <input name="first"></label>
<label><input type="checkbox" name="privacy" required> ${NOTICE}</label>
<label><input type="checkbox" name="pool"> I agree to the privacy policy and to be contacted about future jobs and marketing.</label>
<label><input type="checkbox" name="arbitration" required> I agree to resolve all disputes by binding arbitration and waive my right to a jury trial.</label>
<button>Submit application</button></form>`;

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {import('node:http').Server} */
let server;
let url = '';
before(async () => {
  server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(page((request.url ?? '/').slice(1)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  form = await startForm();
});
after(async () => {
  await form?.close();
  server?.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

/** @param {any} read */
const boxes = ({ fields }) => fields.filter((/** @type {any} */ item) => item.type === 'checkbox').map((/** @type {any} */ item) => item.value);
const afterAutofill = async (/** @type {string} */ job) => {
  const { tab } = await form.call('open_application', { url: `${url}/${job}` });
  const { results } = await form.call('autofill', { tab });
  if (job === 'One') {
    const pending = results.find((/** @type {any} */ item) => item.question === NOTICE);
    assert.equal(pending.status, 'unanswered');
    assert.match(pending.message, /decision/);
  }
  return form.call('read_form', { tab });
};

test('it starts off, and then every notice is asked about', async () => {
  assert.equal((await form.call('form_status')).acceptPrivacy, false);
  assert.deepEqual(boxes(await afterAutofill('One')), [false, false, false]);
});

test('a notice accepted for a job is remembered when that job is opened again, and only there', async () => {
  const { tab, ...opened } = await form.call('open_application', { url: `${url}/Two` });
  await form.call('fill_form', { tab, answers: [{ field: field(opened, NOTICE).id, value: true }] });
  assert.deepEqual(boxes(await afterAutofill('Two')), [true, false, false]);
  assert.deepEqual(boxes(await afterAutofill('Three')), [false, false, false]);
});

test('turned on by the Applicant, it accepts any privacy notice, but no marketing and no agreement', async () => {
  const memory = await form.formPage('memory.html');
  await memory.getByRole('switch', { name: 'Accept every privacy notice for me' }).setChecked(true);
  await memory.locator('#accept-privacy-state', { hasText: 'Saved' }).waitFor();
  assert.equal((await form.call('form_status')).acceptPrivacy, true);
  assert.deepEqual(boxes(await afterAutofill('Four')), [true, false, false]);
});
