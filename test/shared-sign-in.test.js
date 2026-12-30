/** One sign-in page shared by many employers, as UKG has, over https because Form never types a password without it. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startForm } from './harness.js';

const SIGN_UP = `<!doctype html><title>Create account</title><h1>Create your account</h1><form method=post action=/done>
<label>Email<input type=email name=email></label><label>Password<input type=password name=password autocomplete=new-password></label>
<label>Confirm password<input type=password name=again autocomplete=new-password></label><button>Create account</button></form>`;
/** @type {{path: string, password: string | null}[]} */
const received = [];
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {import('node:https').Server} */
let server;
let port = 0;

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'form-cert-'));
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=practice', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (request, response) => {
    const host = request.headers.host ?? '';
    const path = request.url ?? '';
    let body = '';
    for await (const chunk of request) body += chunk;
    response.setHeader('content-type', 'text/html');
    if (request.method === 'POST') {
      const values = new URLSearchParams(body);
      const password = values.get('password');
      if (!password || values.get('again') !== password) return response.end('Passwords do not match');
      received.push({ path, password });
      return response.end('<!doctype html><title>Apply</title><h1>My Information</h1><label>First Name<input></label><button>Next</button>');
    }
    // The job page names the employer, and the sign-in page it leads to doesn't.
    if (host.startsWith('recruiting.')) return response.end(`<!doctype html><title>Job</title><script>setTimeout(() => { location.href = 'https://signin-us.ultipro.com:${port}/u/signup?state=opaque'; }, 100)</script>`);
    response.end(SIGN_UP);
  });
  rmSync(dir, { recursive: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  port = /** @type {any} */ (server.address()).port;
  form = await startForm({ chromeArgs: ['--ignore-certificate-errors', '--host-resolver-rules=MAP *.ultipro.com 127.0.0.1'] });
  await form.call('save_fact', { key: 'email', question: 'Email?', value: 'ada@example.com', source: 'applicant' });
});
after(async () => {
  const service = form?.env.FORM_KEYCHAIN_SERVICE;
  await form?.close();
  server?.closeAllConnections();
  server?.close();
  if (service && process.platform === 'darwin') while (spawnSync('/usr/bin/security', ['delete-generic-password', '-s', service]).status === 0);
});

/** Opens a page and waits for its sign-in form. @param {string} url */
async function open(url) {
  let page = await form.call('open_application', { url });
  for (let tries = 0; !page.login?.length && tries < 10; tries++) page = await form.call('read_form', { tab: page.tab });
  assert.ok(page.login?.length, JSON.stringify(page));
  return page;
}
const job = (/** @type {string} */ code) => `https://recruiting.ultipro.com:${port}/${code}/JobBoard/1/Apply`;

test('each employer behind one shared sign-in page gets its own login', async () => {
  const one = await open(job('ONE1000ONE'));
  assert.equal(one.login[0].saved, false);
  assert.equal(one.loginEmployer, undefined);
  const made = await form.call('sign_in', { tab: one.tab, mode: 'create' });
  assert.equal(made.status, 'signed_in', JSON.stringify(made));

  const two = await open(job('TWO2000TWO'));
  assert.equal(two.login[0].saved, false);
  assert.equal((await form.call('sign_in', { tab: two.tab, mode: 'create' })).status, 'signed_in');
  assert.deepEqual(received.map(({ path }) => path), ['/done', '/done']);
  assert.notEqual(received[0].password, received[1].password);

  assert.equal((await open(job('ONE1000ONE'))).login[0].saved, true);
  const { logins } = JSON.parse(readFileSync(join(form.formHome, 'logins.json'), 'utf8'));
  assert.deepEqual(logins.map((/** @type {any} */ { origin }) => new URL(origin).search).sort(), ['?employer=ONE1000ONE', '?employer=TWO2000TWO']);
});

test('a shared sign-in page reached any other way is still left to the Applicant', async () => {
  const page = await open(`https://signin-us.ultipro.com:${port}/u/signup?state=opaque`);
  assert.equal((await form.call('sign_in', { tab: page.tab, mode: 'create' })).status, 'needs_applicant');
});
