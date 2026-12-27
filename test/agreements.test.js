/** Pages that used to be handed to the Applicant for things Form can do: agreeing to terms, and Oracle's dropdowns and chat box, number boxes, and cover letters. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { field, startForm } from './harness.js';

const HEAD = '<!doctype html><meta charset="utf-8"><title>Apply</title>';

/** Oracle's dropdown: a box holding the answer, and a button named after the question that clears it. */
const oracle = `${HEAD}<main>${[['Country', 'United States'], ['State', 'FL'], ['County', '']].map(([name, value]) => `<div class="row"><label for="${name}">${name}<span>*</span></label><div class="cx-select">
<input id="${name}" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-required="true" value="${value}">
<button type="button" class="x" aria-label="Remove value for the ${name} field." ${value ? '' : 'hidden'}>x</button><button type="button" aria-label="Open the drop-down list for ${name}.">v</button><div class="menu"></div></div></div>`).join('')}</main>
<script>
const all = { Country: ['United States', 'Canada'], State: ['FL', 'GA'], County: ['Alachua, FL', 'Baker, FL'] };
for (const row of document.querySelectorAll('.cx-select')) {
  const input = row.querySelector('input'); const menu = row.querySelector('.menu'); const x = row.querySelector('.x');
  const set = (text) => { input.value = text; x.hidden = !text; menu.innerHTML = ''; };
  input.onclick = () => { menu.innerHTML = '<div role="listbox">' + all[input.id].map((text) => '<div role="option">' + text + '</div>').join('') + '</div>';
    for (const option of menu.querySelectorAll('[role=option]')) option.onclick = () => set(option.textContent); };
  input.onkeydown = (event) => { if (event.key === 'Escape') menu.innerHTML = ''; };
  x.onclick = () => set('');
}
</script>`;

const disney = `${HEAD}<form><label for="n">First Name*</label><input id="n" required>
<section><div><p>By submitting this form, you consent to us using your information to consider your application.</p></div>
<div><div><input type="checkbox" id="c" required aria-describedby="d"><label for="c">Please check the box to confirm your consent.*</label><span id="d" hidden>Please check the box to confirm your consent.*</span></div></div></section>
<div><input type="checkbox" id="m"><label for="m">Send me text messages about other jobs</label></div><button type="button">Next</button></form>`;

const terms = `${HEAD}<h1>Create an Account</h1><div><label for="e">Email Address*</label><input id="e" type="email" required>
<label for="p">Password*</label><input id="p" type="password"><label for="q">Retype Password*</label><input id="q" type="password">
<label for="f">First Name*</label><input id="f" required><label for="l">Last Name*</label><input id="l" required>
<a href="#" role="button" id="read">Read and accept the data privacy statement.</a><button type="button" id="go">Create Account</button></div><div id="pop"></div>
<script>document.querySelector('#read').onclick = (event) => { event.preventDefault();
  document.querySelector('#pop').innerHTML = '<div role="dialog"><h2>Data Privacy Statement</h2><p>We keep your details.</p><button type="button" id="yes">Accept</button></div>';
  document.querySelector('#yes').onclick = () => { document.querySelector('#pop').innerHTML = '<p>Accepted</p>'; }; };</script>`;

/** Here "Accept" could be the last step of applying. */
const last = `${HEAD}<label for="n">First Name*</label><input id="n" required><label for="w">Why us?</label><textarea id="w"></textarea>
<div role="dialog"><p>By accepting, you apply for this job.</p><button type="button">Accept</button></div>`;

/** Oracle's chat box, which sits beside every page of an employer's site and takes a message and a résumé. */
const chat = `<ai-assistant-container><ai-assistant-widget><p>Accept the terms and conditions before you can proceed.</p>
<div><input type="file" accept=".pdf"></div><div><textarea id="widget-input" placeholder="Ask me anything"></textarea><button class="send-button">Send</button></div></ai-assistant-widget></ai-assistant-container>`;
const posting = `${HEAD}<main><h1>Front-End Intern</h1><p>Build our site.</p><button onclick="location.href='/chatform'">APPLY NOW</button></main>${chat}`;
const chatForm = `${HEAD}<main><label for="n">First Name*</label><input id="n" required><label for="r">Resume</label><input id="r" type="file"><button>APPLY NOW</button></main>${chat}`;

/** Workday's number box: it drops everything but digits and adds its own commas on the way out. The second takes any text. */
const pay = `${HEAD}<main><label for="s">Desired annual salary*</label><input id="s" required><label for="z">Zip code</label><input id="z"><label for="w">Why us?</label><textarea id="w"></textarea></main>
<script>s.onblur = () => { const digits = s.value.replace(/[^0-9]/g, ''); s.value = digits && Number(digits).toLocaleString('en-US'); };
z.onblur = () => { z.value = z.value.replace(/^0+/, ''); };</script>`;

/** Workday takes every document in one place and lists them. The second place holds one file, and choosing another replaces it. */
const papers = `${HEAD}<main><section><h3>Resume/CV</h3><div class="up"><div>Drop files here</div><input id="many" type="file" multiple style="display:none"><div id="list"></div></div></section>
<section><h3>Supporting document</h3><div><input id="one" type="file"></div></section></main>
<script>many.onchange = () => { for (const { name } of many.files) list.insertAdjacentHTML('beforeend', '<div class="item"><div>' + name + '</div><div>Successfully Uploaded!</div></div>'); many.value = ''; };</script>`;

/** Like Rippling: Apply stays off until every question has an answer, one of them isn't marked, and a long file name is cut short. */
const silent = `${HEAD}<main><label for="n">First name*</label><input id="n" required><label for="p">Pronouns</label><input id="p">
<fieldset id="f"><legend>Which interview do you prefer?</legend><label><input type="radio" name="i" value="a">Code walkthrough</label><label><input type="radio" name="i" value="b">Live coding</label></fieldset>
<section><h3>Resume</h3><div><input id="file" type="file" style="display:none"><div id="shown"></div></div></section>
<button id="go" disabled>Submit application</button></main>
<script>const check = () => { go.disabled = !(n.value && document.querySelector('[name=i]:checked')); };
n.oninput = check; f.onchange = check; file.onchange = () => { shown.innerHTML = '<button type="button">Ada_Lovelace_...pdf</button>'; file.value = ''; };
go.onclick = () => { document.querySelector('main').innerHTML = '<h1>Thank you for applying</h1>'; };</script>`;

/** @type {Record<string, string>} */
const pages = { '/oracle': oracle, '/disney': disney, '/terms': terms, '/last': last, '/posting': posting, '/chatform': chatForm, '/pay': pay, '/papers': papers, '/silent': silent };
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(pages[request.url ?? ''] ?? '');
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
const open = (/** @type {string} */ path) => form.call('open_application', { url: url + path });
const fill = (/** @type {any} */ page, /** @type {string} */ label, /** @type {any} */ value) =>
  form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, label).id, value }] });
const button = (/** @type {any} */ page, /** @type {string} */ label) => page.buttons.find((/** @type {any} */ item) => item.label === label);

test("Oracle's dropdowns show their answer, not the name of the button that clears it", async () => {
  const page = await open('/oracle');
  assert.deepEqual(['Country', 'State', 'County'].map((name) => [field(page, name).type, field(page, name).value]), [['choice', 'United States'], ['choice', 'FL'], ['choice', '']]);
  const filled = await fill(page, 'County', 'Alachua, FL');
  assert.equal(filled.results[0].status, 'filled');
  assert.equal(field(filled, 'County').value, 'Alachua, FL');
  const changed = await fill(page, 'Country', 'Canada');
  assert.deepEqual([changed.results[0].status, field(changed, 'Country').value], ['filled', 'Canada']);
  const cleared = await fill(page, 'State', '');
  assert.deepEqual([cleared.results[0].status, field(cleared, 'State').value], ['empty', '']);
});

test('a consent box comes with the text above it that says what it agrees to', async () => {
  const page = await open('/disney');
  const consent = field(page, 'Please check the box to confirm your consent.');
  assert.equal(consent.required, true);
  assert.equal(consent.description, 'By submitting this form, you consent to us using your information to consider your application.');
  assert.equal((await fill(page, consent.label, true)).results[0].status, 'filled');
  assert.doesNotMatch(field(page, 'Send me text messages about other jobs').description ?? '', /consider your application/);
});

test('terms can be opened and accepted while making an account, but never where it could send an application', async () => {
  const page = await open('/terms');
  const read = await form.call('press_button', { tab: page.tab, button: button(page, 'Read and accept the data privacy statement.').id });
  assert.equal(read.status, 'pressed');
  const accepted = await form.call('press_button', { tab: page.tab, button: button(read.form, 'Accept').id });
  assert.equal(accepted.status, 'pressed');
  assert.equal(await form.page('/terms').locator('#pop').textContent(), 'Accepted');

  const risky = await open('/last');
  assert.equal((await form.call('press_button', { tab: risky.tab, button: button(risky, 'Accept').id })).status, 'refused');
});

test("Oracle's chat box isn't part of the application, so Apply on a job posting can be pressed", async () => {
  const page = await open('/posting');
  assert.deepEqual([page.fields ?? [], page.uploads ?? []], [[], []]);
  assert.deepEqual(page.buttons.map((/** @type {any} */ item) => [item.label, item.kind]), [['APPLY NOW', 'start']]);
  const pressed = await form.call('press_button', { tab: page.tab, button: button(page, 'APPLY NOW').id });
  assert.equal(pressed.status, 'pressed');
  // The same words beside the application's own questions still send it.
  const applying = await form.call('read_form', { tab: page.tab });
  assert.deepEqual([applying.fields.length, applying.uploads.length], [1, 1]);
  assert.deepEqual(applying.buttons.map((/** @type {any} */ item) => [item.label, item.kind]), [['APPLY NOW', 'submit']]);
  assert.equal((await form.call('press_button', { tab: page.tab, button: button(applying, 'APPLY NOW').id })).status, 'refused');
});

test('a number box may add its own commas, but may not turn the answer into another number', async () => {
  const page = await open('/pay');
  const salary = 'Desired annual salary';
  for (const sent of ['70720', '$70,720', '70,720.00']) assert.equal((await fill(page, salary, sent)).results[0].status, sent.endsWith('.00') ? 'rejected' : 'filled', sent);
  const [mangled] = (await fill(page, salary, '$70,720 ($34/hr)')).results;
  assert.equal(mangled.status, 'rejected');
  assert.match(mangled.message, /only a number.*"7,072,034".*just the number/);
  const again = await fill(page, salary, '70720');
  assert.deepEqual([again.results[0].status, field(again, salary).value], ['filled', '70,720']);
  // A zip code isn't an amount, so losing its zero matters.
  assert.equal((await fill(page, 'Zip code', '01234')).results[0].status, 'rejected');
});

test('a cover letter goes beside the résumé, and never replaces it', async () => {
  const folder = mkdtempSync('/tmp/form-letter-');
  try {
    const path = (/** @type {string} */ name) => join(folder, name);
    mkdirSync(path('.hidden'));
    for (const name of ['Ada Resume.pdf', 'Ada Cover Letter.pdf', 'keys.txt', '.hidden/a.pdf']) writeFileSync(path(name), `%PDF-1.7 ${name}`);
    await form.call('save_resume', { path: path('Ada Resume.pdf') });
    const page = await open('/papers');
    const [many, one] = page.uploads;
    const letter = (/** @type {any} */ upload, name = 'Ada Cover Letter.pdf') => form.call('attach_cover_letter', { tab: page.tab, field: upload.id, path: path(name) });
    assert.equal((await form.call('attach_resume', { tab: page.tab, field: many.id })).status, 'attached');
    const both = await letter(many);
    assert.equal(both.status, 'attached');
    assert.deepEqual(both.form.uploads[0].files, ['Ada Resume.pdf', 'Ada Cover Letter.pdf']);
    assert.equal(await form.page('/papers').locator('.item').count(), 2);

    assert.equal((await form.call('attach_resume', { tab: page.tab, field: one.id })).status, 'attached');
    const refused = await letter(one);
    assert.deepEqual([refused.status, refused.form.uploads[1].file], ['rejected', 'Ada Resume.pdf']);
    for (const name of ['keys.txt', '.hidden/a.pdf', 'gone.pdf']) await assert.rejects(letter(many, name), { code: 'bad_file' }, name);
    // It was written for one job, so Form doesn't keep it.
    const { resume, documents } = await form.call('get_memory');
    assert.deepEqual([resume.name, documents], ['Ada Resume.pdf', []]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('when the site keeps Submit off without a reason, the Bot learns which questions are still empty', async () => {
  const page = await open('/silent');
  await fill(page, 'First name', 'Ada');
  const stuck = await form.call('submit_application', { tab: page.tab });
  assert.equal(stuck.status, 'rejected');
  assert.match(stuck.message, /Still empty: "Pronouns"; "Which interview do you prefer\?"; "Resume"/);
  assert.doesNotMatch(stuck.message, /First name/);
  const done = await fill(page, 'Which interview do you prefer?', 'Code walkthrough');
  assert.equal(done.results[0].status, 'filled');
  assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'submitted');
});

test('a file name the page cuts short still counts as the file', async () => {
  const folder = mkdtempSync('/tmp/form-cut-');
  try {
    writeFileSync(join(folder, 'Ada_Lovelace_Resume.pdf'), '%PDF-1.7 Ada');
    await form.call('save_resume', { path: join(folder, 'Ada_Lovelace_Resume.pdf') });
    const page = await open('/silent');
    const result = await form.call('attach_resume', { tab: page.tab, field: page.uploads[0].id });
    assert.equal(result.status, 'attached');
    assert.deepEqual(result.form.uploads.map((/** @type {any} */ { label, file }) => [label, file]), [['Resume', 'Ada_Lovelace_...pdf']]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
