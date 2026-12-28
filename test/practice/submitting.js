/** Practice sites for submitting. They count what they receive, so tests can check nothing was sent twice. */
import { createServer } from 'node:http';

const page = (/** @type {string} */ title, /** @type {string} */ body) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>
  <nav><a href="/jobs">All jobs</a> <button type="button">Menu</button></nav>${body}
  <footer><a class="button" href="/privacy">Privacy</a></footer>`;

const text = (/** @type {string} */ name, /** @type {string} */ label, required = true) =>
  `<p><label for="${name}">${label}${required ? ' *' : ''}</label><input id="${name}" name="${name}" ${required ? 'aria-required="true"' : ''}></p>`;

/** Looks like hCaptcha's address, but it's this server. */
const CAPTCHA = '/captcha/v1/0a1b2c3/static/hcaptcha.html';

const THANKS = '<h1>Thank you for applying</h1><p>We’ll be in touch.</p>';

/** Applications sent with fetch, whose answer is shown on the same page. */
const inPage = (/** @type {string} */ job, /** @type {string} */ mode) => `
  <main><h1>${job}</h1>
  <p>Once your application has been received, our team reads it.</p>
  <form id="form" novalidate>${text('name', 'Name')}${text('email', 'Email')}
    <button type="button" id="add">Add another link</button><div id="links"></div>
    <button type="submit" id="send">Submit application</button><p id="note"></p></form></main>
  <script>
    const $ = (id) => document.getElementById(id);
    add.onclick = () => { links.innerHTML += '<p><label>Link <input></label></p>'; };
    form.onsubmit = async (event) => {
      event.preventDefault();
      const reply = await fetch('/send/${job}?mode=${mode}', { method: 'POST', body: JSON.stringify({ email: $('email').value }) });
      const { error, thanks, note } = await reply.json();
      if (error) {
        $('email').setAttribute('aria-invalid', 'true');
        $('email').setAttribute('aria-describedby', 'email-error');
        $('email-error') ?? $('email').insertAdjacentHTML('afterend', '<span id="email-error"></span>');
        $('email-error').textContent = error;
      }
      if (note) $('note').textContent = note;
      if (thanks) {
        if (${mode === 'tell-parent'}) { parent.postMessage('sent', '*'); document.body.innerHTML = ''; }
        else document.querySelector('main').innerHTML = thanks;
      }
    };
  </script>`;

const STEPS = [
  `${text('name', 'Name')}`,
  `${text('why', 'Why this job?')}`,
  `${text('start', 'When can you start?', false)}`,
];

/** Each step is its own page, sent as an ordinary form. */
const step = (/** @type {string} */ job, /** @type {number} */ number, /** @type {boolean} */ sly, last = number === STEPS.length) => `
  <main><h1>${job}</h1><p>Step ${number} of ${STEPS.length}</p>
  <form method="post" action="/steps/${job}/${number}${sly ? '?sly' : ''}">${STEPS[number - 1]}
    ${number > 1 ? `<a class="btn" href="/steps/${job}/${number - 1}">Back</a>` : ''}
    <button>${!last || sly ? 'Continue' : 'Submit application'}</button></form></main>`;

/** Buttons whose purpose is unclear, or that send by themselves. @type {Record<string, (job: string) => string>} */
const ODD = {
  vague: (job) => `<main><form>${text('name', 'Name', false)}<div id="go" role="button" tabindex="0">Let’s go!</div></form></main>
    <script>go.onclick = async () => { await fetch('/send/${job}', { method: 'POST' }); document.querySelector('main').innerHTML = '${THANKS}'; };</script>`,
  eager: (job) => `<main><form id="form" method="post" action="/post/${job}">
    <p><label>Asks to submit <input id="asks"></label></p><p><label>Just submits <input id="just"></label></p>
    <button>Submit application</button></form></main>
    <script>asks.onchange = () => form.requestSubmit(); just.onchange = () => form.submit();</script>`,
  // Chrome itself refuses to send this one until the email looks right.
  native: (job) => `<main><form method="post" action="/post/${job}"><p><label>Email <input type="email" name="email" required></label></p>
    <button>Apply</button></form></main>`,
  code: (job) => `<main><form id="form">${text('name', 'Name')}<button>Submit application</button></form></main>
    <script>form.onsubmit = (event) => { event.preventDefault();
      if (!document.getElementById('code')) return void document.querySelector('form').insertAdjacentHTML('afterbegin', '<p><label>Enter the security code we emailed you <input id="code"></label></p>');
      fetch('/send/${job}', { method: 'POST' }).then(() => { document.querySelector('main').innerHTML = '${THANKS}'; });
    };</script>`,
  // Greenhouse emails a code after the first press, and turns its button off until all eight boxes are full.
  codes: (job) => `<main><form id="form">${text('name', 'Name')}<div id="more"></div><button id="send">Submit application</button></form></main>
    <script>const more = document.querySelector('#more'); const send = document.querySelector('#send');
    form.onsubmit = async (event) => { event.preventDefault();
      if (!more.children.length) { send.disabled = true;
        await new Promise((resolve) => setTimeout(resolve, Number(new URLSearchParams(location.search).get('wait') ?? 500)));
        more.innerHTML = '<fieldset><legend>Security code</legend><p>A security code was sent to your email.</p>' + Array.from({ length: 8 }, (_, index) => '<input maxlength="1" id="security-input-' + index + '" aria-label="Security code character ' + (index + 1) + '">').join('') + '</fieldset>';
        more.oninput = () => { send.disabled = [...more.querySelectorAll('input')].some((box) => !box.value); };
        return; }
      await fetch('/send/${job}', { method: 'POST' }); document.querySelector('main').innerHTML = '${THANKS}';
    };</script>`,
  // The site asks for a code after the first press, and "Verify" is then what sends the application.
  verify: (job) => `<main><form id="form">${text('name', 'Name')}<button>Submit application</button></form></main>
    <script>form.onsubmit = (event) => { event.preventDefault();
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><label>Enter the security code we emailed you <input id="code"></label><button id="v" type="button">Verify</button></div>');
      v.onclick = () => fetch('/send/${job}', { method: 'POST' }).then(() => { document.body.innerHTML = '${THANKS}'; });
    };</script>`,
  // Every one of these sends the application, whatever it says.
  tricky: (job) => `<main><form id="form" method="post" action="/post/${job}">${text('name', 'Name')}
    <button>Go</button> <button type="button" class="x">Finish</button> <button type="button" class="x">I accept</button>
    <button type="button" class="x" aria-label="Submit application">Continue</button> <input type="image" alt="Forward" width="20" height="20">
    <button type="button" class="x">Continue to finalize application</button> <button>Upload</button>
    <button type="button" class="x">Apply with LinkedIn</button> <button type="button" class="x">Next: submit</button>
    <button name="submit_app">Next</button> <a class="x" href="#">Apply</a> <button type="button" class="x" title="Send"></button>
    <button type="button" class="x">Try again</button></form><button form="form">Onward</button>
    <button type="button" class="x" id="agree">Continue</button><p>By clicking Continue, you submit your application.</p></main>
    <script>for (const item of document.querySelectorAll('.x')) item.onclick = () => fetch('/send/${job}', { method: 'POST' });</script>`,
  // The box has to be ticked before sending.
  box: (job) => `<main><form method="post" action="/post/${job}">${text('name', 'Name')}
    <div><iframe width="303" height="78" src="${CAPTCHA}#frame=checkbox"></iframe><textarea name="h-captcha-response" hidden></textarea></div>
    <button>Submit application</button></form></main>
    <script>solve = () => { document.querySelector('[name=h-captcha-response]').value = 'token'; };</script>`,
  // Asks only once submit is pressed, and sends the application itself when solved.
  challenge: (job) => `<main><form id="form">${text('name', 'Name')}<button id="send">Submit application</button></form></main>
    <div id="challenge" style="visibility:hidden"><iframe width="400" height="400" src="${CAPTCHA}#frame=challenge"></iframe></div>
    <script>form.onsubmit = (event) => { event.preventDefault(); send.disabled = true; challenge.style.visibility = 'visible'; };
    solve = async () => { challenge.remove(); await fetch('/send/${job}?mode=slow', { method: 'POST' }); document.querySelector('main').innerHTML = '${THANKS}'; };</script>`,
  // Shows an old-fashioned pop-up, which stops everything on the page until someone closes it.
  alert: (job) => `<main><form method="post" action="/post/${job}">${text('name', 'Name')}<button>Submit application</button></form></main>
    <script>showAlert = () => setTimeout(() => alert('Please check your answers'));</script>`,
  // Never finishes loading.
  stuck: (job) => `<main><form method="post" action="/post/${job}">${text('name', 'Name')}<button>Submit application</button></form></main><img src="/never/${job}">`,
  // Looks like the last page, but another one follows.
  review: (job) => `<main><h1>Review your answers</h1><p>Name: Ada</p><form action="/page/${job}"><button>Continue</button></form></main>`,
  // Workday goes back to its job search with a new address, and offers to make an account on top.
  search: (job) => `<main><form id="form">${text('name', 'Name')}<button>Submit</button></form></main>
    <script>form.onsubmit = async (event) => { event.preventDefault(); await fetch('/send/${job}', { method: 'POST' });
      history.pushState({}, '', '/jobs?Job_Application_ID=5c22'); document.title = 'Congratulations';
      document.querySelector('main').innerHTML = '<label>Keywords here <input></label><div><h2>Create Account</h2><label>Email Address* <input></label><label>Reason <input></label><button>Submit</button></div>'; };</script>`,
  // Costco's: submitting the review page goes back a step and names what's missing, in plain text. `?wait` makes it slow.
  returns: (job) => `<main><h1>${job}</h1><div id="app"></div></main><script>
    let answer = '', told = false; const app = document.querySelector('#app');
    const review = () => { app.innerHTML = '<p>Step 4 of 4</p><h2>Review your application</h2><button>Submit</button>'; app.querySelector('button').onclick = send; };
    const ask = () => { app.innerHTML = '<p>Step 3 of 4</p>' + (told ? '<p>What is your work authorization? is not answered.</p>' : '') + '<p><label for="work">What is your work authorization?</label><input id="work"></p><button>Next</button>';
      work.value = answer; app.querySelector('button').onclick = () => { answer = work.value; review(); }; };
    const send = async () => { await fetch('/send/${job}', { method: 'POST' });
      if (answer) { app.innerHTML = '${THANKS}'; return; }
      setTimeout(() => { told = true; ask(); }, Number(new URLSearchParams(location.search).get('wait') ?? 300)); };
    ask();</script>`,
  // Says so in a message over the form, which stays.
  over: (job) => `<main><form id="form">${text('name', 'Name')}<button>Submit application</button></form></main>
    <script>form.onsubmit = async (event) => { event.preventDefault(); await fetch('/send/${job}', { method: 'POST' });
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><h2>Congratulations!</h2><p>Your application has successfully been submitted.</p></div>'); };</script>`,
  // A message over the form that's only about the résumé.
  resume: (job) => `<main><form>${text('name', 'Name')}<button>Submit application</button></form></main><script>
    document.querySelector('input').onchange = () => document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><p>Your resume has been received.</p><button type="button">Close</button></div>');</script>`,
  // SAP's job page: job alerts beside a menu, or a link, that leads to the application.
  sapjob: (job) => `<main><h1>${job}</h1><button type="button" aria-haspopup="true" onclick="document.querySelector('#menu').hidden = false">Apply now</button>
    <div id="menu" hidden><a href="/page/${job}">Start applying</a></div><a href="/page/${job}">Apply now »</a>
    <form><p><label>Email address <input name="mail"></label></p><p><label>How often <input name="often"></label></p><button type="button">Create alert</button></form></main>`,
  // Another of SAP's: searches and alerts beside the job, and a menu whose own option says "Apply Now" too.
  sapmenu: (job) => `<main><h1>${job}</h1>
    <form action="/search/" role="search"><input name="q" aria-label="Search by Keyword"><p><label for="dd">Custom Field 4</label> <select id="dd" name="optionsFacetsDD_customfield4"><option>All</option><option>Retail</option></select></p><input type="submit" value="Search Jobs"></form>
    <div class="savesearch"><label id="often">Select how often (in days) to receive an alert:</label><input type="number" name="frequency" required value="7" aria-labelledby="often"></div>
    <a class="btn apply" style="display:none" href="/page/${job}">Apply now »</a>
    <div class="btn-group"><button class="btn dropdown-toggle" data-toggle="dropdown" aria-haspopup="true" aria-label="Apply now" href="/page/${job}">Apply now <span class="caret"></span></button>
    <ul id="menu" hidden><li><a role="menuitem" href="#" aria-label="Apply Now" id="manual">Apply Now</a>
      <a href="javascript:alert('Join our talent community')" class="socialbutton-help" aria-label="Apply now Help" title="Apply now Help"><img aria-label="Apply now Help" width="16" height="16"></a></li>
      <div id="getter" hidden><form action="#"><input type="email" name="email" placeholder="Email" aria-label="Enter email to start application process"><button type="button" class="btn start" aria-label="Start the apply process">Start</button></form></div></ul></div></main>
    <script>const get = (id) => document.querySelector(id);
      get('.dropdown-toggle').onclick = () => { get('#menu').hidden = !get('#menu').hidden; };
      get('#manual').onclick = (event) => { event.preventDefault(); get('#getter').hidden = false; };
      get('.start').onclick = () => { if (get('[type=email]').value.includes('@')) location.href = '/page/${job}'; };</script>`,
  resend: () => `<main><form>${text('name', 'Name')}<button type="button">Resend Account Verification</button> <button type="button">Resend</button></form></main>`,
  // SAP section headers submit their own form, but the application is sent by Apply.
  sections: (job) => `<main><form id="form">${text('name', 'Name')}${text('email', 'Email')}
    <button type="submit" id="section">Job-Specific Information</button>
    <button type="button" id="apply">Apply</button></form></main>
    <script>section.onclick = (event) => { event.preventDefault(); section.textContent = 'Job-Specific Information'; };
      apply.onclick = async () => { await fetch('/send/${job}', { method: 'POST', body: JSON.stringify({ email: email.value }) });
        document.querySelector('main').innerHTML = '${THANKS}'; };</script>`,
  popup: (job) => `<main><h1>${job}</h1><button type="button" onclick="window.open('/page/${job}')">Apply now</button></main>`,
  jobpage: (job) => `<main><h1>${job}</h1><p>Thank you for your interest.</p><a href="/page/${job}" target="_blank">Apply for this job</a>
    <button type="button">Share</button></main>`,
};

export async function startSubmitting() {
  /** How many times each job's Application arrived. @type {Record<string, number>} */
  const received = {};
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    const [, kind = '', job = '', part = ''] = pathname.split('/');
    let body = '';
    for await (const chunk of request) body += chunk;
    const html = (/** @type {string} */ content) => {
      response.setHeader('content-type', 'text/html');
      response.end(page(`${job} at Practice Co`, content));
    };
    const go = (/** @type {string} */ location) => response.writeHead(303, { location }).end();
    const count = () => (received[job] = (received[job] ?? 0) + 1);

    if (kind === 'never') return;
    if (kind === 'send') {
      const mode = searchParams.get('mode');
      count();
      if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 5000));
      const bad = mode === 'reject' && !JSON.parse(body).email.includes('@');
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(
        bad ? { error: 'Enter a real email address' } : mode === 'silent' ? {} : mode === 'broken' ? { note: 'Something went wrong.' } : { thanks: THANKS },
      ));
    } else if (kind === 'post') {
      count();
      go(`/done/${job}/confirmation`);
    } else if (kind === 'captcha') {
      response.setHeader('content-type', 'text/html');
      response.end('<label><input type="checkbox"> I am human</label>');
    } else if (kind === 'done') {
      html('<main><h1>All set</h1></main>');
    } else if (kind === 'page') {
      html(inPage(job, searchParams.get('mode') ?? 'ok'));
    } else if (kind === 'steps' && request.method === 'POST') {
      const next = Number(part) + 1;
      if (next > STEPS.length) count();
      const sly = searchParams.has('sly') ? '?sly' : '';
      go(next > STEPS.length ? `/done/${job}/thanks` : `/steps/${job}/${next}${sly}`);
    } else if (kind === 'steps') {
      html(step(job, Number(part), searchParams.has('sly')));
    } else if (kind === 'embedded') {
      const mode = searchParams.get('mode') ?? 'ok';
      html(`<main><h1>Careers</h1><button type="button">Apply now</button>${searchParams.has('beside') ? `<form>${text('visitor', 'Your name')}${text('message', 'Ask us anything')}</form>` : ''}<iframe src="/page/${job}?mode=${mode}" width="800" height="500"></iframe></main>
        <script>onmessage = () => { document.querySelector('main').innerHTML = '<p>Your application was submitted.</p>'; };</script>`);
    } else if (ODD[kind]) {
      html(ODD[kind](job));
    } else {
      response.statusCode = 404;
      response.end('Not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    url: `http://localhost:${port}`,
    received,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
