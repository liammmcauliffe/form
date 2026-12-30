/** Pages that used to be handed to the Applicant for things Form can do: agreeing to terms, and Oracle's dropdowns and chat box, number boxes, and cover letters. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { field, closeServer, listen, startForm } from './harness.js';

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
<script>many.onchange = () => { document.querySelector('h3').textContent = many.files[0].name + ' Successfully Uploaded!'; for (const { name } of many.files) list.insertAdjacentHTML('beforeend', '<div class="item"><div>' + name + '</div><div>Successfully Uploaded!</div></div>'); many.value = ''; };</script>`;

/** Like Rippling: Apply stays off until every question has an answer, one of them isn't marked, and a long file name is cut short. */
const silent = `${HEAD}<main><label for="n">First name*</label><input id="n" required><label for="p">Pronouns</label><input id="p">
<fieldset id="f"><legend>Which interview do you prefer?</legend><label><input type="radio" name="i" value="a">Code walkthrough</label><label><input type="radio" name="i" value="b">Live coding</label></fieldset>
<section><h3>Resume</h3><div><input id="file" type="file" style="display:none"><div id="shown"></div></div></section>
<button id="go" disabled>Submit application</button></main>
<script>const check = () => { go.disabled = !(n.value && document.querySelector('[name=i]:checked')); };
n.oninput = check; f.onchange = check; file.onchange = () => { shown.innerHTML = '<button type="button">Ada_Lovelace_...pdf</button>'; file.value = ''; };
go.onclick = () => { document.querySelector('main').innerHTML = '<h1>Thank you for applying</h1>'; };</script>`;

/** @type {Record<string, string>} */
const pages = {
  '/texting': HEAD + '<div><label>Phone Number<input type=tel aria-describedby=terms></label><p id=terms>By providing your phone number you agree to receive informational text messages.</p></div>',
  '/sites/CX/job/12': HEAD + '<input type=file hidden aria-label="Skip to main content"><button>Apply Now</button>',
  '/consent-choices': HEAD + '<main><p>Read our privacy notice before continuing.</p><select aria-label="Location of Residence and Language"><option>English</option></select><button>I Accept</button><button>I Decline</button></main>',
  '/confirm-notice': HEAD + '<section><a href="/policy">Data Privacy Notice</a><label><input type=checkbox>Confirm</label></section>',
  '/pending-pay': HEAD + '<label>Desired compensation<input id=money></label><script>let committed=false;money.oninput=()=>setTimeout(()=>committed=true,200);money.onblur=()=>{if(!committed)money.value=""}</script>',
  '/sites/CX/job/123/apply/email': HEAD + '<label>Email<input type=email></label><label><input type=checkbox required>I agree with the terms and conditions</label><button type=button>NEXT</button>',
  '/chips': HEAD + '<main><div><label for=gender>Gender</label><div><span>Man<button aria-label="Remove Man"></button></span><span><button aria-label="Remove selection"></button></span><input role=combobox id=gender aria-expanded=false></div></div></main>',
  '/ashby-duplicate': HEAD + '<fieldset><legend>Resume*</legend><input type=file name=systemfield_resume required><input type=file hidden></fieldset>',
  '/taleo-privacy': HEAD + '<main><h1>Privacy Agreement and EEO Statement</h1><p>We keep your details for two years.</p><input type=button value="I Accept"><input type=button value="I Decline"></main>',
  '/paycom': HEAD + `<header><a href="/resume">Send Us Your Resume</a></header><main><form onsubmit="return false">
    <div><label class="error" for=lf>Legal First Name *</label><input id=lf></div>
    <div><p>1 * . Are you at least 18 years of age?</p><select aria-label="1 * . Are you at least 18 years of age?"><option></option><option>Yes</option><option>No</option></select></div>
    <div><p>What is your forklift licence number?</p><input aria-label="Text Question"></div>
    <a href="/why">Why am I being asked to complete this form?</a><button type=button>Apply Manually</button>
    <button type=button>Submit feedback.</button><button type=button>Skip To Job Description</button><button type=button>Continue To Application</button></form></main>`,
  '/ux/home/requisition/1': HEAD + '<label>Email me jobs like this<input></label><h1>Intern</h1><button type=button>Apply Now</button><a href="/profile">Create Profile</a><button type=button>Apply Now</button>',
  '/ux/home/requisition/9': HEAD + '<label>First Name<input></label><label>Resume<input type=file></label><button>Apply Now</button>',
  '/sites/CX/job/77/apply/email': HEAD + '<label>Email<input type=email></label><button type=button>Skip to conversation widget</button><button type=button>NEXT</button><div role=dialog><h2>Human Resources Privacy Notice</h2><p>We keep your details.</p><button type=button>AGREE</button></div>',
  '/confirm-account': HEAD + '<h1>Create Account</h1><form><label>Email<input type=email></label><label>Password<input type=password></label><label>Verify New Password<input type=password></label><label><input type=checkbox data-automation-id=createAccountCheckbox>Click to Confirm Account Creation</label><button type=button>Create Account</button></form>',
  '/workable/apply/': HEAD + `<main id=m></main><script>setTimeout(() => { m.innerHTML = '<fieldset role=radiogroup aria-labelledby=q><span id=q>Can you work in Boston?</span>' +
    ['Yes', 'No'].map((x) => '<div role=radio tabindex=0 aria-checked=false aria-labelledby="q ' + x + '"><span id=' + x + '>' + x + '</span></div>').join('') + '</fieldset><button type=button>Submit application</button>'; }, 2500)</script><button type=button>Overview</button>`,
  '/ta/1.careers?ShowJob=2': HEAD + '<label>Find a store<input></label><h1>Lifeguard</h1><button type=button>Apply</button>',
  '/ta/1.careers?ShowJob=3': HEAD + '<label>First Name<input></label><label>Resume<input type=file></label><button type=button>Apply</button>',
  '/ways-in': HEAD + "<h1>Hello, let's start your application</h1><button type=button>Use my resume</button><button type=button>Type it in myself</button>",
  '/text-captcha': HEAD + '<label>First Name<input></label><label>Enter Captcha *<input id=cap required></label><label><input type=checkbox checked>Receive new job posting notifications</label>',
  '/agree-last': HEAD + '<label>First Name<input></label><div role=dialog><h2>Privacy Notice</h2><button type=button>AGREE</button></div>',
  '/terms-link': HEAD + '<label>First Name<input></label><section><label><input type=checkbox>I agree to the</label> <a href="https://example.com/terms-of-service">Terms of Service</a></section>',
  '/ashby-live': HEAD + '<div class="field"><label for=_systemfield_resume>Resume</label><div role=presentation class="input-file"><input type=file id=_systemfield_resume required style="position:absolute;width:1px;height:1px;clip-path:inset(50%)">' +
    '<div class="input-file-dropzone"><button type=button class="input-file-dropzone-upload">Upload File</button><p class="input-file-dropzone-instructions">or drag and drop here</p></div></div></div>' +
    '<fieldset><label for=quest>Disability</label><div><p>Form CC-305</p><p><strong>Why are you being asked to complete this form?</strong></p><p>We must measure our progress.</p></div>' +
    ['Yes, I have a disability, or have had one in the past', 'No, I do not have a disability and have not had one in the past', "I don't want to answer"].map((text, index) => `<div><input type=radio name=quest-1 id=r${index}><label for=r${index}>${text}</label></div>`).join('') + '</fieldset>',
  '/jobvite': HEAD + ['Resume', 'Cover Letter'].map((name, index) => `<div class="jv-add-attachment" role=group><span>File</span><input type=file id=file-input-${index}><label for="jv-paste-resume-textarea${index}">Type or paste your ${name} here</label></div>`).join('') +
    '<p>I understand that false statements end my application.</p><label for=sign>By clicking "Yes" you are signifying agreement with the above statements</label><select id=sign><option></option><option>Yes</option><option>No</option></select>',
  '/blocked': HEAD + '<label>First Name<input></label><p>Step 1 of 3</p><button type=button>Continue</button><div role=dialog><h2>Before you start</h2><p>Our privacy notice explains how we store your application.</p><button type=button>Consent &amp; Continue</button></div>',
  '/slider': HEAD + '<label>First Name<input></label><iframe style="width:400px;height:300px" src="https://geo.captcha-delivery.com/captcha/?cid=1"></iframe>',
  '/forbidden': HEAD + '<h1>403 Forbidden</h1>',
  '/robot': HEAD + '<label>Email<input type=email></label><p>Confirm you are not a robot (required)</p>',
  '/sap-link': HEAD + '<button>Read and accept the data privacy statement.</button><label>First Name<input></label>',
  '/review-extracted': HEAD + '<div role=dialog>Please review the resume information that was extracted for accuracy.<button>OK</button></div>',
  '/posting-path': HEAD.replace('Apply', '/posting-path') + '<h1>Sales Internship</h1><input aria-label="Name">',
  '/posting-links': HEAD + '<div id=searchresults><a href="/job/123">Software Intern</a></div><a href="/forgot">Forgot Username or Password?</a><input aria-label="Name">',
  '/after-login': HEAD.replace('Apply', 'Sign In - Example') + '<h2>My Information</h2><input aria-label="Name"><section><h2>Education</h2><p>Saved College</p><button type=button>Add</button></section>',
  '/noresume': HEAD + '<h1>Select Your Resume</h1><input type=file><button type=button>Without Resume</button>',
  '/linked-policy': HEAD + '<section><label><input type=checkbox>I accept</label><p>Privacy at Example. <a href="/privacy">Privacy notice</a></p></section>',
  '/styled': HEAD + `<fieldset><legend>Fall school year *</legend>
    <label><input type=radio name=year value=""><span role=radio></span>Junior</label>
    <label><input type=radio name=year value=""><span role=radio></span>Senior</label></fieldset>
    <fieldset><legend>Choose colors</legend>
    <label><input type=checkbox name=color><span role=checkbox></span>Red</label>
    <label><input type=checkbox name=color><span role=checkbox></span>Blue</label></fieldset>
    <label><input type=checkbox>Show password</label>`,
  '/question-receipt': HEAD + `<main><label>Name<input oninput="document.querySelector('dialog').open=true"></label>
    <button>Submit application</button><dialog><label>Are you subject to an agreement affecting the position you've applied for?<input required></label>
    <button>Save and Continue</button></dialog></main>`,
  '/sign-name': HEAD + '<main><label>Full Name<input></label><section><h2>E-Signature</h2><h3>Privacy Notice</h3><p>Read the following terms.</p><label>Full Name<input required></label></section></main>',
  '/missing-job': HEAD + "<h1>The page you are looking for doesn't exist.</h1>",
  '/standalone-policy': HEAD + '<main><h1>Privacy Agreement</h1><p>We retain your details.</p><button>I Accept</button><button>I Decline</button></main>',
  '/documents': HEAD + '<main><section><h3>Resume/CV</h3><p>Upload a file (5MB max) *</p><input type=file></section>' +
    '<section><input type=file name="attachment_upload"></section>'.repeat(3) + '</main>',
  '/contact': HEAD + '<div role="combobox"><label>Country code<select><option>+1</option></select></label><input type="tel" required autocomplete="one-time-code" placeholder="Phone Number"></div><input type="text" disabled aria-label="Verification code">',
  '/interested': HEAD + '<script type="application/ld+json">{"@type":"JobPosting"}</script><button>I’m interested</button>',
  '/overlays': HEAD + `<main><div><label>Email<input type=email></label>This is how we'll communicate with you.</div>
    <section><label><input type=checkbox checked>I agree with the <a href="/privacy-notice">terms and conditions</a></label></section>
    <section><label><input type=checkbox>I consent to the Privacy Policy</label></section>
    <div role="dialog"><p>Not ready to apply today?</p><button class="modal-close">×</button></div>
    <div role="dialog"><p>Your cookie choices</p><button>ACCEPT ALL</button><button>REJECT ALL NON-ESSENTIAL COOKIES</button></div></main>`,
  '/policy': HEAD + '<label>Email<input type=email></label><a href="#" aria-required="true">Terms of Use</a><div role="dialog"><h2>Data Privacy Consent Statement</h2><p>We store your details for one year.</p><button>Accept</button></div>',
  '/notice': HEAD + '<button onclick="setTimeout(() => document.querySelector(&quot;dialog&quot;).showModal(), 550)">Apply Now</button><dialog><h2>Privacy Agreement</h2><button>I ACCEPT</button></dialog>',
  '/decisions': HEAD + '<div id="cookieBanner"><button>Accept All Cookies</button><button>Reject All</button><button>Cookies Settings</button></div><div role="dialog"><h2>Privacy Policy</h2><p>We store your application.</p><button>Agree</button><a href="/decline">Disagree</a></div><input aria-label="Name">',
  '/repeated': HEAD + '<section><label><input name="work" type="checkbox" checked>I currently work here</label></section><section><label><input name="work" type="checkbox">I currently work here</label></section><div class="date-picker"><label>Start date<input role="combobox" value="12/27/2026"></label></div>',
  '/job/lazy': HEAD + '<main style="height:300vh"><button>English</button></main><script>onscroll=()=>{if(scrollY) document.querySelector("button").textContent="Apply Now"}</script>',
  '/careers/job/123': HEAD + '<a href="/careers/apply">Apply Now</a><input type=file hidden><button>Apply Now</button>',
  '/closed': HEAD + '<p>The job is no longer available.</p><button>Sign In</button>',
  '/outage': HEAD + '<h1>Error 503: Service Unavailable</h1>',
  '/delayed': HEAD + '<button onclick="this.remove();setTimeout(() => document.body.append(document.createElement(&quot;input&quot;)),1200)">Apply Now</button>',
  '/privacy': HEAD + `<main><div><label>Password<input type=password></label><label>Verify New Password<input type=password></label></div>
    <section><p>Consent is required to apply. See the Job Applicant Privacy Notice.</p>
    <label><input type=checkbox>Yes, I have read and consent to the terms and conditions</label></section>
    <fieldset><legend>Do you consent to AI analysis of your application?</legend><span>*</span><label><input name=ai type=radio>Yes</label><label><input name=ai type=radio>No</label></fieldset>
    <section><h3>Resume/CV Only <span>*</span></h3><div>67.39 KB</div><input type=file></section>
    <section><h2>Education</h2><button>Add</button></section></main>`,
  '/extras': HEAD + `<main><div class="chatbot-widget"><textarea></textarea><button>Send</button></div>
    <div class="job-search-filters"><input placeholder="Location"></div>
    <button>Apply Now</button><button>Next similar jobs</button><button>Add to cart</button>
    <button>Still thinking about applying? Join our talent community</button></main>`, '/oracle': oracle, '/disney': disney, '/terms': terms, '/last': last, '/posting': posting, '/chatform': chatForm, '/pay': pay, '/papers': papers, '/silent': silent };
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(pages[request.url ?? ''] ?? '');
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let url = '';
before(async () => {
  url = await listen(server);
  form = await startForm({ chromeArgs: ['--host-resolver-rules=MAP practice.csod.com 127.0.0.1, MAP practice.saashr.com 127.0.0.1'] });
});
after(async () => {
  await form?.close();
  closeServer(server);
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
    assert.equal((await form.call('read_form', { tab: page.tab })).uploads[0].label, many.label);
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

test('job interest starts an application and the phone beside its country code is editable', async () => {
  const listing = await open('/interested');
  assert.equal(button(listing, 'I’m interested').kind, 'start');
  const page = await open('/contact');
  assert.equal(page.login, undefined);
  assert.equal(field(page, 'Phone Number').type, 'text');
  assert.equal(field(page, 'Phone Number').required, true);
  assert.equal((await fill(page, 'Phone Number', '3125550100')).results[0].status, 'filled');
});

test('overlays expose dismissal and policy links, and only initially checked consent warns', async () => {
  const page = await open('/overlays');
  const terms = page.fields.find((/** @type {any} */ item) => item.label.startsWith('I agree'));
  assert.equal(terms.privacy, true);
  assert.match(terms.warning, /Already checked/);
  assert.doesNotMatch(terms.description, /communicate/);
  for (const label of ['Close dialog', 'ACCEPT ALL', 'REJECT ALL NON-ESSENTIAL COOKIES', 'terms and conditions'])
    assert.equal(button(page, label)?.kind, 'other', label);
  const later = await fill(page, 'I consent to the Privacy Policy', true);
  assert.equal(field(later, 'I consent to the Privacy Policy').value, true);
  assert.equal(field(later, 'I consent to the Privacy Policy').warning, undefined);
});

test('a consent box comes with the terms it links to', async () => {
  const page = await open('/terms-link');
  assert.match(field(page, 'I agree to the').description, /https:\/\/example\.com\/terms-of-service/);
});

test('Ashby: a long form keeps its own title, and its one upload is listed once', async () => {
  const page = await open('/ashby-live');
  assert.deepEqual(page.uploads.map((/** @type {any} */ item) => [item.label, item.required]), [['Resume', true]]);
  const disability = field(page, 'Disability');
  assert.equal(disability.sensitive, true);
  assert.match(disability.description, /Why are you being asked/);
});

test('Jobvite uploads are named by their popups, and "signifying agreement" is an agreement', async () => {
  const page = await open('/jobvite');
  assert.deepEqual(page.uploads.map((/** @type {any} */ item) => item.label), ['Resume', 'Cover Letter']);
  const signs = page.fields.find((/** @type {any} */ item) => /signifying/.test(item.label));
  assert.equal(signs.agreement, true);
  assert.match(signs.description, /false statements/);
});

test('a press that a dialog blocks says so, and the dialog keeps its privacy text', async () => {
  const page = await open('/blocked');
  const consent = button(page, 'Consent & Continue');
  assert.equal(consent.privacy, true);
  assert.match(consent.description, /store your application/);
  const reply = await form.call('press_button', { tab: page.tab, button: button(page, 'Continue').id });
  assert.match(reply.message, /"Before you start" is open/);
  const inside = await form.call('press_button', { tab: page.tab, button: consent.id });
  assert.equal(inside.status, 'pressed');
  assert.doesNotMatch(inside.message ?? '', /in the way/);
});

test('a required terms link and the privacy consent statement are readable', async () => {
  const page = await open('/policy');
  assert.equal(button(page, 'Terms of Use').required, true);
  assert.equal(button(page, 'Accept').privacy, true);
  assert.match(button(page, 'Accept').description, /one year/);
});

test('an agreement that opens after Apply exposes its text and privacy flag', async () => {
  const page = await open('/notice');
  const reply = await form.call('press_button', { tab: page.tab, button: button(page, 'Apply Now').id });
  assert.equal(button(reply.form, 'I ACCEPT').privacy, true);
  assert.match(button(reply.form, 'I ACCEPT').description, /Privacy Agreement/);
});

test('privacy decisions have context and both cookie choices are exposed', async () => {
  const page = await open('/decisions');
  for (const label of ['Accept All Cookies', 'Reject All', 'Cookies Settings']) assert.equal(button(page, label).kind, 'other');
  for (const label of ['Agree', 'Disagree']) {
    assert.equal(button(page, label).privacy, true);
    assert.match(button(page, label).description, /store your application/);
  }
});

test('repeated employment questions remain independent and calendar defaults are visible', async () => {
  const page = await open('/repeated');
  assert.deepEqual(page.fields.map((/** @type {any} */ item) => [item.type, item.value]), [['checkbox', true], ['checkbox', false], ['date', '2026-12-27']]);
  assert.notEqual(page.fields[0].id, page.fields[1].id);
});

test('lazy job pages reveal Apply and a hidden job matcher is not an application', async () => {
  const lazy = await open('/job/lazy');
  assert.equal(button(lazy, 'Apply Now').kind, 'start');
  const matcher = await open('/careers/job/123');
  assert.equal(matcher.uploads, undefined);
  assert.deepEqual(matcher.buttons.map((/** @type {any} */ item) => item.kind), ['start', 'start']);
});

test('closed postings and outages carry the visible reason', async () => {
  assert.equal((await open('/closed')).pageProblem, 'The job is no longer available.');
  assert.equal((await open('/outage')).pageProblem, 'Error 503: Service Unavailable');
});

test('consent has local context, required groups and uploads keep their markers', async () => {
  const page = await open('/privacy');
  const [terms, ai] = page.fields;
  assert.equal(terms.privacy, true, JSON.stringify(page.fields));
  assert.equal(terms.required, true);
  assert.doesNotMatch(terms.description, /password/i);
  assert.equal(ai.privacy, true);
  assert.equal(ai.required, true);
  assert.equal(page.uploads[0].label, 'Resume/CV Only');
  assert.equal(page.uploads[0].required, true);
  assert.equal(button(page, 'Add Education').kind, 'add');
  const reply = await form.call('autofill', { tab: page.tab });
  assert.equal(reply.filled.length, 0);
  assert.deepEqual(reply.results.map((/** @type {any} */ result) => result.status), ['unanswered', 'unanswered']);
});

test('job-page widgets do not turn Apply into submission or offer alternate navigation', async () => {
  const page = await open('/extras');
  assert.deepEqual(page.fields, []);
  assert.deepEqual(page.buttons.map((/** @type {any} */ item) => item.kind), ['start', 'other', 'other', 'other']);
});

test('a delayed application replaces the empty transition', async () => {
  const page = await open('/delayed');
  const reply = await form.call('press_button', { tab: page.tab, button: button(page, 'Apply Now').id });
  assert.equal(reply.form.fields.length, 1);
});

test('only the name in the E-Signature section is an agreement', async () => {
  const page = await open('/sign-name');
  assert.equal(page.fields[0].agreement, undefined);
  assert.equal(page.fields[1].agreement, true, JSON.stringify(page.fields));
  assert.match(page.fields[1].description, /^E-Signature: Privacy Notice/);
});

test('standalone privacy actions show the notice and missing postings explain why', async () => {
  const page = await open('/standalone-policy');
  for (const label of ['I Accept', 'I Decline']) {
    assert.equal(button(page, label).privacy, true);
    assert.match(button(page, label).description, /retain your details/);
  }
  assert.equal((await open('/missing-job')).pageProblem, "The page you are looking for doesn't exist.");
});

test('a required file prompt and duplicate attachment names stay distinct', async () => {
  const page = await open('/documents');
  assert.equal(page.uploads[0].required, true);
  assert.deepEqual(page.uploads.map((/** @type {any} */ upload) => upload.label),
    ['Resume/CV', 'attachment upload (1)', 'attachment upload (2)', 'attachment upload (3)']);
});

test('a question about the position you have applied for is not a submission receipt', async () => {
  const page = await open('/question-receipt');
  const result = await fill(page, 'Name', 'Ada');
  assert.equal(result.form.submitted, undefined);
  const read = await form.call('read_form', { tab: page.tab });
  assert.ok(read.fields.some((/** @type {any} */ item) => item.label.includes('position')));
  assert.equal(read.submitted, undefined);
});

test('styled radios and checkboxes expose one named choice and one selected value', async () => {
  const page = await open('/styled');
  assert.deepEqual(page.fields.map((/** @type {any} */ item) => item.options), [['Junior', 'Senior'], ['Red', 'Blue']]);
  const reply = await form.call('fill_form', { tab: page.tab, answers: [
    { field: page.fields[0].id, value: 'Senior' }, { field: page.fields[1].id, value: ['Blue'] },
  ] });
  assert.deepEqual(reply.form.fields.map((/** @type {any} */ item) => item.value), ['Senior', ['Blue']]);
});

test('implicit phone consent and expanded notices remain visible before autofill', async () => {
  const page = await open('/texting');
  assert.equal(page.fields[0].privacy, true);
  const terms = (await open('/linked-policy')).fields[0];
  assert.equal(terms.privacy, true);
  assert.ok(terms.description.includes(url + '/privacy'), terms.description);
  assert.equal(button(await open('/noresume'), 'Without Resume').kind, 'start');
});

test('job search links, hidden posting uploads and stale login titles', async () => {
  assert.equal((await open('/posting-path')).title, 'Sales Internship');
  const links = await open('/posting-links');
  assert.ok(button(links, 'Software Intern'));
  assert.equal(button(links, 'Forgot Username or Password?').kind, 'sign_in');
  const posting = await open('/sites/CX/job/12');
  assert.equal(posting.uploads?.length ?? 0, 0);
  assert.equal(button(posting, 'Apply Now').kind, 'start');
  const info = await open('/after-login');
  assert.equal(info.title, 'My Information');
  assert.equal(button(info, 'Add Education').emptySection, undefined);
});

test('standalone privacy actions and a Confirm checkbox keep their notices', async () => {
  const page = await open('/consent-choices');
  for (const label of ['I Accept', 'I Decline']) assert.equal(button(page, label).privacy, true);
  assert.ok(!page.fields[0].privacy);
  const confirm = await open('/confirm-notice');
  assert.equal(confirm.fields[0].privacy, true, JSON.stringify(confirm.fields));
});

test('compensation input settles before the widget commits on blur', async () => {
  const result = await fill(await open('/pending-pay'), 'Desired compensation', 'Negotiable');
  assert.equal(result.results[0].status, 'filled');
  assert.equal(field(result, 'Desired compensation').value, 'Negotiable');
});

test('access errors, text-only CAPTCHA requests, SAP privacy and résumé review remain visible', async () => {
  assert.equal((await open('/forbidden')).pageProblem, '403 Forbidden');
  const robot = await open('/robot');
  assert.equal(robot.checks[0].kind, 'captcha');
  assert.equal(robot.checks[0].solved, false);
  assert.equal((await open('/sap-link')).buttons[0].privacy, true);
  assert.match((await open('/review-extracted')).dialog, /review the resume information/i);
});

test('Oracle initial email step reports the terms and Greenhouse ignores a generic remove button', async () => {
  const page = await open('/sites/CX/job/123/apply/email');
  assert.equal(page.fields[1].privacy, true);
  assert.equal(button(page, 'NEXT').kind, 'next');
  assert.ok(!button(page, 'NEXT').mayBeLast);
  const chips = await open('/chips');
  assert.deepEqual(chips.fields[0].value, ['Man']);
});

test('a hidden duplicate input in the Ashby resume group is not a second upload', async () => {
  const page = await open('/ashby-duplicate');
  assert.equal(page.uploads.length, 1);
  assert.equal(page.uploads[0].required, true);
  assert.equal(page.uploads[0].label, 'Resume');
});

test('a Taleo privacy page shows its agreement and flags both choices', async () => {
  const page = await open('/taleo-privacy');
  for (const label of ['I Accept', 'I Decline']) {
    assert.equal(button(page, label).privacy, true);
    assert.match(button(page, label).description, /two years/);
  }
});

test('Paycom questions keep their real wording and only real submit buttons submit', async () => {
  const page = await open('/paycom');
  assert.equal(field(page, 'Legal First Name').error, undefined);
  assert.equal(field(page, 'Are you at least 18 years of age?').required, true);
  assert.ok(field(page, 'What is your forklift licence number?'));
  assert.ok(page.buttons.length);
  assert.ok(!page.buttons.some((/** @type {any} */ item) => item.kind === 'submit'), JSON.stringify(page.buttons));
  assert.equal(button(page, 'Skip To Job Description').kind, 'other');
  const next = button(page, 'Continue To Application');
  assert.deepEqual([next.kind, next.mayBeLast], ['start', undefined]);
});

test("a DataDome slider is a CAPTCHA, and its own buttons aren't offered", async () => {
  await form.browser.route('https://geo.captcha-delivery.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<button>Submit feedback.</button><button>Verify</button>' }));
  const page = await open('/slider');
  assert.deepEqual(page.checks.map((/** @type {any} */ item) => [item.kind, item.name, item.solved]), [['captcha', 'DataDome', false]]);
  await form.page('/slider').frameLocator('iframe').getByText('Verify').waitFor();
  assert.deepEqual(page.buttons, []);
});

test('a Cornerstone job page can be started, and its application still guards Apply', async () => {
  const at = (/** @type {number} */ id) => form.call('open_application', { url: `${url.replace('localhost', 'practice.csod.com')}/ux/home/requisition/${id}` });
  const posting = await at(1);
  assert.deepEqual(posting.buttons.map((/** @type {any} */ item) => [item.label, item.kind]), [['Apply Now', 'start'], ['Create Profile', 'sign_in'], ['Apply Now', 'start']]);
  assert.equal((await form.call('press_button', { tab: posting.tab, button: posting.buttons[0].id })).status, 'pressed');
  assert.equal(button(await at(9), 'Apply Now').kind, 'submit');
});

test('a site that cannot be reached is explained plainly', async () => {
  await assert.rejects(form.call('open_application', { url: 'http://localhost:1/jobs/1' }), { code: 'page_unavailable', message: /couldn't be reached/ });
});

test("Oracle's privacy dialog can be agreed to only where more steps follow", async () => {
  const page = await open('/sites/CX/job/77/apply/email');
  assert.deepEqual([button(page, 'AGREE').kind, button(page, 'AGREE').privacy], ['other', true]);
  assert.equal(button(page, 'Skip to conversation widget')?.kind ?? 'other', 'other');
  assert.equal(button(await open('/agree-last'), 'AGREE').kind, 'unknown');
});

test("Workday's box to confirm an account is needed before creating one", async () => {
  const page = await open('/confirm-account');
  const box = field(page, 'Click to Confirm Account Creation');
  assert.deepEqual([box.required, box.privacy, box.agreement], [true, undefined, undefined]);
});

test('a slow Workable form is waited for, and its answers leave out the question', async () => {
  const page = await open('/workable/apply/');
  const read = await form.call('read_form', { tab: page.tab });
  assert.deepEqual(read.fields.map((/** @type {any} */ item) => [item.label, item.type]), [['Can you work in Boston?', 'yes_no']], JSON.stringify(read));
});

test('a UKG Ready job can be started, by either way in', async () => {
  const at = (/** @type {number} */ job) => form.call('open_application', { url: `${url.replace('localhost', 'practice.saashr.com')}/ta/1.careers?ShowJob=${job}` });
  assert.equal(button(await at(2), 'Apply').kind, 'start');
  assert.equal(button(await at(3), 'Apply').kind, 'submit');
  const ways = await open('/ways-in');
  for (const label of ['Use my resume', 'Type it in myself']) assert.deepEqual([button(ways, label).kind, button(ways, label).mayBeLast], ['start', undefined]);
});

test('a CAPTCHA typed into a text box is for the Applicant, and ticked notifications come with a warning', async () => {
  const page = await open('/text-captcha');
  const summary = (/** @type {any} */ result) => result.checks.map((/** @type {any} */ item) => [item.kind, item.name, item.solved]);
  assert.deepEqual(summary(page), [['captcha', 'Text CAPTCHA', false]]);
  assert.deepEqual(page.fields.map((/** @type {any} */ item) => item.label), ['First Name', 'Receive new job posting notifications']);
  assert.match(page.fields[1].warning, /Already checked/);
  await form.page('/text-captcha').locator('#cap').fill('abc');
  assert.deepEqual(summary(await form.call('read_form', { tab: page.tab })), [['captcha', 'Text CAPTCHA', true]]);
});
