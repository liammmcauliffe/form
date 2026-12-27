import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

/** Workday's searchable list, with the structure its pages have. It searches on Enter, and chooses by itself if there's one match. */
const workday = `<!doctype html><meta charset="utf-8"><title>Apply</title>
<ol><li>step 1 of 4 Create Account/Sign In</li><li>current step 2 of 4 My Information</li><li>step 3 of 4 My Experience</li><li>step 4 of 4 Review</li></ol>
<h2>My Information</h2>
<div data-automation-id="formField-firstName"><label for="name">First Name<abbr>*</abbr></label><input id="name" aria-required="true"></div>
<div data-automation-id="formField-countryPhoneCode"><label for="code"><span>Country Phone Code<abbr aria-hidden="true">*</abbr></span></label>
<div tabindex="-1" data-automation-id="multiSelectContainer" id="box" data-uxi-widget-type="multiselect"><div data-automation-id="multiselectInputContainer">
<div><input id="code" placeholder="Search" aria-required="true" aria-describedby="note" autocomplete="off" data-uxi-widget-type="selectinput">
<div id="note" aria-hidden="true" data-automation-id="promptAriaInstruction" style="display:none"></div></div>
<div><ul role="listbox" data-automation-id="selectedItemList" aria-label="items selected" id="chosen"></ul></div></div></div></div>
<div id="popup"></div>
${[['Do you live near the office?', 'q1'], ['Do you have a 3.0 gpa or higher?', 'q2']].map(([question, id]) => `<div><fieldset><legend><div><p>${question}<abbr title="required">*</abbr></p></div></legend><div><button aria-haspopup="listbox" type="button" aria-label=" Select One Required" id="${id}" class="ask">Select One</button></div></fieldset></div>`).join('')}
<button type="button" id="next">Save and Continue</button>
<script>
const $ = (id) => document.getElementById(id);
const all = ['Canada (+1)', 'France (+33)', 'Guernsey (+44)', 'United Kingdom (+44)', 'United States of America (+1)'];
const choose = (text) => {
  $('chosen').innerHTML = text ? '<li role="presentation" data-automation-id="menuItem"><div role="option" tabindex="-1" data-automation-id="selectedItem" aria-label="' + text + ', press delete to clear value."><div data-automation-id="DELETE_charm" role="presentation" aria-hidden="true"><span>x</span></div><p data-automation-id="promptOption">' + text + '</p></div></li>' : '';
  $('note').textContent = (text ? 1 : 0) + ' items selected ' + text;
  const x = document.querySelector('[data-automation-id=DELETE_charm]');
  if (x) x.onclick = () => choose('');
  $('popup').innerHTML = '';
  $('code').value = '';
};
const show = (options) => {
  $('popup').innerHTML = '<div role="listbox">' + options.map((text) => '<div role="option" data-automation-id="promptLeafNode">' + text + '</div>').join('') + '</div>';
  for (const option of $('popup').querySelectorAll('[role=option]')) option.onclick = () => choose(option.textContent);
};
$('code').onclick = () => show(all.slice(0, 2));
$('code').onkeydown = (event) => {
  if (event.key === 'Escape') $('popup').innerHTML = '';
  if (event.key !== 'Enter') return;
  const found = all.filter((text) => text.toLowerCase().includes($('code').value.toLowerCase()));
  if (found.length === 1) choose(found[0]); else show(found);
};
$('code').onblur = () => setTimeout(() => { $('popup').innerHTML = ''; }, 20);
for (const button of document.querySelectorAll('.ask')) button.onclick = () => {
  if ($('popup').innerHTML) { $('popup').innerHTML = ''; return; }
  show(['Yes', 'No']);
  for (const option of $('popup').querySelectorAll('[role=option]')) option.onclick = () => {
    button.textContent = option.textContent;
    button.setAttribute('aria-label', ' ' + option.textContent + ' Required');
    $('popup').innerHTML = '';
  };
};
$('next').onclick = () => { document.querySelector('h2').textContent = 'My Experience'; };
choose('United States of America (+1)');
</script>`;

/** Workday's questions page. It shows an error beside the question and stays where it is. */
const held = `<!doctype html><meta charset="utf-8"><title>Apply</title>
<header><a href="#main">Skip to main content</a><button type="button" aria-haspopup="listbox">Settings</button></header>
<div id="main"><h2>Application Questions</h2><div id="page">
<div><label for="auth">Are you authorized to work?<abbr>*</abbr></label><select id="auth" aria-required="true"><option value="">Select One</option><option>Yes</option><option>No</option></select><div id="error"></div></div>
<div><label for="major">Major<abbr>*</abbr></label><input id="major" aria-required="true" value="Computer Science"></div></div>
<button type="button" id="next">Save and Continue</button></div>
<script>
const $ = (id) => document.getElementById(id);
$('next').onclick = () => setTimeout(() => {
  if (!$('auth').value) { $('error').innerHTML = '<p role="alert">Error: The field is required and must have a value.</p>'; return; }
  document.querySelector('h2').textContent = 'Voluntary Disclosures';
  $('page').innerHTML = '<div><label for="vet">Veteran Status<abbr>*</abbr></label><select id="vet" aria-required="true"><option value="">Select One</option><option>I am not a veteran</option></select></div>';
}, 300);
</script>`;

/** Greenhouse marks every box in a group as required, and its button sends the form itself. */
const greenhouse = `<!doctype html><meta charset="utf-8"><title>Apply</title><main><form>
<label for="n">First Name</label><input id="n" required>
<fieldset><legend>Preferred locations*</legend>${['Chicago', 'New York', 'Austin'].map((city, index) => `<div><input type="checkbox" required name="q[]" id="q${index}" value="${index}"><label for="q${index}">${city}</label></div>`).join('')}</fieldset>
<button type="submit">Submit application</button></form></main>
<script>document.querySelector('button').onclick = (event) => { event.preventDefault(); document.querySelector('main').innerHTML = '<h1>Thank you for applying</h1>'; };</script>`;

/** Workday's upload: the drop area sits beside its file input, and the file's name appears below. */
const upload = `<!doctype html><meta charset="utf-8"><title>Apply</title><h3>Resume/CV</h3>
<div data-automation-id="formField-"><label id="l"><span>Upload a file (5MB max)<abbr aria-hidden="true">*</abbr></span></label><div><div data-automation-id="attachments-FileUpload" aria-labelledby="l">
<div><div data-automation-id="file-upload-drop-zone"><div>Drop files here</div><div><div>or</div><button type="button">Select files</button></div></div><input type="file" multiple style="display:none"></div>
<div id="files"></div></div></div></div>
<script>document.querySelector('input').onchange = (event) => { const { name } = event.target.files[0]; event.target.value = '';
  document.querySelector('#files').innerHTML = '<div role="alert">' + name + ' loading</div>';
  setTimeout(() => { document.querySelector('#files').innerHTML = '<div role="alert">' + name + ': Successfully Uploaded!</div>';
  document.querySelector('#files').insertAdjacentHTML('beforeend', '<div class="item"><div>' + name + '</div><div>Successfully Uploaded!</div><button aria-label="Delete ' + name + '">x</button></div>'); }, 1200); };</script>`;

/** Workday's dates, copied from its own component: each part has its own box, shrunk to nothing, and the date is only read on leaving it. */
const dates = `<!doctype html><meta charset="utf-8"><title>Apply</title><h2>My Experience</h2><div id="all"></div><button type="button">Save and Continue</button>
<style>input{position:absolute;left:0;top:0;width:1px;overflow:hidden;transform:scale(.01);z-index:-1}.part{position:relative;display:inline-block;width:34px;height:24px}.quiet{position:absolute;clip:rect(1px,1px,1px,1px);width:1px;height:1px;overflow:hidden}</style>
<script>
window.saved = {}; window.unfinished = 0;
document.querySelector('#all').innerHTML = [['first', 'From', ['Year'], 1], ['last', 'To (Actual or Expected)', ['Year'], 1], ['start', 'Start Date', ['Month', 'Year']], ['free', 'Date available', ['Month', 'Day', 'Year']]].map(([id, label, parts, must]) =>
  '<div data-automation-id="formField-' + id + '"><fieldset><legend><label><span>' + label + (must ? '<abbr aria-hidden="true">*</abbr>' : '') + '</span></label></legend><div><div class="quiet" aria-hidden="true" id="hidden-' + id + '">current value is nothing</div>'
  + '<div role="group" id="' + id + '" aria-labelledby="hidden-' + id + ' ERROR" data-automation-id="dateInputWrapper"><div tabindex="-1">' + parts.map((part) => '<div class="part"><div aria-hidden="true">' + (part === 'Year' ? 'YYYY' : 'MM') + '</div><input role="spinbutton" aria-label="' + part + '"' + (must ? ' aria-required="true"' : '') + ' data-automation-id="dateSection' + part + '-input"></div>').join('/')
  + '</div>' + (parts.length > 1 ? '<div aria-label="Calendar" data-automation-id="dateIcon" role="button" tabindex="0">c</div>' : '') + '</div></div><div>' + (must ? '<p id="error1-' + id + '" data-automation-id="inputAlert">Error: The field ' + label + ' is required and must have a value.</p>' : '') + '</div></fieldset></div>').join('');
for (const group of document.querySelectorAll('[role=group]')) {
  const boxes = [...group.querySelectorAll('input')];
  for (const box of boxes) box.oninput = () => { box.value = parseInt(box.value, 10) || ''; };
  group.addEventListener('focusout', (event) => {
    if (group.contains(event.relatedTarget)) return;
    const values = boxes.map((box) => box.value);
    if (values.some(Boolean) && !values.every(Boolean)) { window.unfinished += 1; return; }
    window.saved[group.id] = values.join('/');
    document.querySelector('#error1-' + group.id)?.remove();
  });
}
</script>`;

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** A Workday job. Its Apply button opens a popup of ways to apply, or for some people who are signed in, nothing. */
const job = (/** @type {string} */ path) => `<!doctype html><meta charset="utf-8"><title>Designer</title><h1>Designer</h1>
<a href="${path}/apply" role="button" data-automation-id="adventureButton">Apply</a><p>We make things.</p><div id="popup"></div><script>
document.querySelector('a').onclick = (event) => {
  event.preventDefault();
  if (${path.endsWith('_2')}) document.getElementById('popup').innerHTML = '<div role="dialog" aria-label="Start Your Application"><a role="button" href="${path}/apply/applyManually?chosen">Apply Manually</a></div>';
};
</script>`;
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(request.url === '/greenhouse' ? greenhouse : request.url === '/upload' ? upload : request.url === '/dates' ? dates : request.url === '/held' ? held : /^\/job\/[^/]+$/.test(request.url ?? '') ? job(/** @type {string} */ (request.url)) : workday);
});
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

const CODE = 'Country Phone Code';
const answer = async (/** @type {any} */ page, /** @type {string} */ label, /** @type {any} */ value) =>
  (await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, label).id, value }] }));

test("Workday's searchable list shows the answer it already has, and can be changed", async () => {
  const page = await form.call('open_application', { url: `${url}/workday` });
  assert.deepEqual(field(page, CODE).value, ['United States of America (+1)']);
  assert.equal((await answer(page, CODE, 'United States of America (+1)')).results[0].status, 'filled');
  for (const country of ['United Kingdom (+44)', 'Canada (+1)', 'United States of America (+1)']) {
    const filled = await answer(page, CODE, country);
    assert.equal(filled.results[0].status, 'filled', JSON.stringify(filled.results[0]));
    assert.deepEqual(field(filled, CODE).value, [country]);
  }
});

test('a dropdown is known by its question, before and after it has an answer', async () => {
  const page = await form.call('open_application', { url: `${url}/workday` });
  const questions = ['Do you live near the office?', 'Do you have a 3.0 gpa or higher?'];
  const ids = questions.map((question) => field(page, question).id);
  assert.deepEqual(questions.map((question) => field(page, question).required), [true, true]);
  const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: ids[0], value: 'No' }, { field: ids[1], value: 'Yes' }] });
  assert.deepEqual(filled.results.map((/** @type {any} */ { status }) => status), ['filled', 'filled']);
  assert.deepEqual(questions.map((question) => [field(filled, question).id, field(filled, question).value]), [[ids[0], 'No'], [ids[1], 'Yes']]);
});

test("a list of every step doesn't make each page look like the last", async () => {
  const page = await form.call('open_application', { url: `${url}/workday` });
  await answer(page, 'First Name', 'Ada');
  const next = page.buttons.find((/** @type {any} */ { label }) => label === 'Save and Continue');
  assert.equal(next.kind, 'next');
  assert.equal((await form.call('press_button', { tab: page.tab, button: next.id })).status, 'pressed');
});

test('a page that refuses to move on says which question it still wants', async () => {
  const page = await form.call('open_application', { url: `${url}/held` });
  const next = page.buttons.find((/** @type {any} */ button) => button.label === 'Save and Continue');
  assert.deepEqual(page.fields.map((/** @type {any} */ { label }) => label), ['Are you authorized to work?', 'Major'], "the site's own Settings menu is not a question");
  const held = await form.call('press_button', { tab: page.tab, button: next.id });
  assert.equal(held.status, 'rejected');
  assert.match(held.message, /"Are you authorized to work\?" \(Error: .*must have a value/);
  assert.doesNotMatch(held.message, /Major/);
  await form.call('fill_form', { tab: page.tab, answers: [{ field: field(held.form, 'Are you authorized to work?').id, value: 'Yes' }] });
  const moved = await form.call('press_button', { tab: page.tab, button: next.id });
  assert.equal(moved.status, 'pressed', 'the next page has required questions of its own, which is no refusal');
  assert.equal(field(moved.form, 'Veteran Status').required, true);
});

test("Workday's upload is one place, and shows the résumé once it has it", async () => {
  const setup = await form.formPage('memory.html');
  await setup.locator('input[type=file]').first().setInputFiles({ name: 'Ada_Resume.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Ada') });
  await setup.getByText('Ada_Resume.pdf').first().waitFor();
  const page = await form.call('open_application', { url: `${url}/upload` });
  assert.deepEqual(page.uploads.map((/** @type {any} */ { label, file }) => [label, file]), [['Resume/CV', null]]);
  assert.equal((await form.call('attach_resume', { tab: page.tab, field: page.uploads[0].id })).status, 'attached');
  const after = await form.call('read_form', { tab: page.tab });
  assert.deepEqual(after.uploads.map((/** @type {any} */ { file }) => file), ['Ada_Resume.pdf']);
  assert.equal(await form.page('/upload').locator('.item').count(), 1);
});

test('one box is enough in a group where every box is marked as required', async () => {
  const setup = await form.formPage('memory.html');
  await setup.evaluate(() => chrome.runtime.sendMessage({ type: 'form.ask', method: 'settings.save', params: { autoSubmit: true } }));
  const page = await form.call('open_application', { url: `${url}/greenhouse` });
  await answer(page, 'First Name', 'Ada');
  assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'rejected');
  await answer(page, 'Preferred locations', ['Chicago']);
  assert.equal((await form.call('submit_application', { tab: page.tab })).status, 'submitted');
});

test("Workday's dates are read and filled, whichever parts they ask for", async () => {
  const page = await form.call('open_application', { url: `${url}/dates` });
  assert.deepEqual(page.fields.map((/** @type {any} */ f) => [f.label, f.type, f.required, f.value, f.description, Boolean(f.error)]), [
    ['From', 'date', true, '', 'Use YYYY.', true],
    ['To (Actual or Expected)', 'date', true, '', 'Use YYYY.', true],
    ['Start Date', 'date', false, '', 'Use YYYY-MM.', false],
    ['Date available', 'date', false, '', 'Use YYYY-MM-DD.', false],
  ]);
  assert.deepEqual(page.buttons.map((/** @type {any} */ { label }) => label), ['Save and Continue']);
  const fill = (/** @type {any} */ values) => form.call('fill_form', { tab: page.tab, answers: Object.entries(values).map(([label, value]) => ({ field: field(page, label).id, value })) });
  const statuses = (/** @type {any} */ filled) => filled.results.map((/** @type {any} */ { status }) => status);

  const filled = await fill({ From: 2026, 'To (Actual or Expected)': '2028-05-15', 'Start Date': '2026-05', 'Date available': '2027-05-09' });
  assert.deepEqual(statuses(filled), ['filled', 'filled', 'filled', 'filled'], JSON.stringify(filled.results));
  assert.deepEqual(filled.form.fields.map((/** @type {any} */ f) => [f.value, f.error]), [['2026', undefined], ['2028', undefined], ['2026-05', undefined], ['2027-05-09', undefined]]);
  const site = form.page('/dates');
  assert.deepEqual(await site.evaluate(() => [/** @type {any} */ (window).saved, /** @type {any} */ (window).unfinished]), [{ first: '2026', last: '2028', start: '5/2026', free: '5/9/2027' }, 0]);

  assert.deepEqual(statuses(await fill({ 'Start Date': '2024', 'Date available': '2027-02-31' })), ['rejected', 'rejected']);
  assert.deepEqual(statuses(await fill({ 'Start Date': '' })), ['empty']);
  assert.equal(await site.evaluate(() => /** @type {any} */ (window).saved.start), '/');
});

test("a Workday job whose Apply button opens nothing goes straight to its application", async () => {
  const press = async (/** @type {any} */ page, /** @type {string} */ label) =>
    form.call('press_button', { tab: page.tab, button: page.buttons.find((/** @type {any} */ button) => button.label === label).id });
  const stuck = await press(await form.call('open_application', { url: `${url}/job/Designer_1` }), 'Apply');
  assert.equal(stuck.form.url, `${url}/job/Designer_1/apply/applyManually`);
  assert.ok(field(stuck, 'First Name'));
  // A popup that works is left for the Bot to choose from.
  const popup = await press(await form.call('open_application', { url: `${url}/job/Designer_2` }), 'Apply');
  assert.equal(popup.form.url, `${url}/job/Designer_2`);
  const chosen = await press(popup.form, 'Apply Manually');
  assert.equal(chosen.form.url, `${url}/job/Designer_2/apply/applyManually?chosen`);
});
