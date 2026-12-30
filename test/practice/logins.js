/** Practice sites with accounts. Each host name is a separate employer with its own accounts. `?then=` is where signing in leads. */
import { createServer } from 'node:http';

const page = (/** @type {string} */ title, /** @type {string} */ body, /** @type {string} */ script = '') =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><h1>${title}</h1>${body}
<script>
const $ = (id) => document.getElementById(id);
const send = async (path, body) => (await fetch(path + location.search, { method: 'POST', body: JSON.stringify(body) })).json();
${script}
</script>`;

const signUp = (/** @type {URLSearchParams} */ options) => page('Create your account', `
<form id="form" novalidate>
  ${options.has('full') ? '<label for="name">Full name</label><input id="name" required>' : ''}
  <label for="email">Email address</label><input id="email" type="email" autocomplete="email">
  <label for="password">Password</label><input id="password" type="password" autocomplete="new-password" ${options.has('limit') ? `maxlength="${options.get('limit')}"` : ''}>
  <button type="button" id="peek">Show password</button>
  <label for="again">Confirm password</label><input id="again" type="password">
  ${options.has('full') ? '<label><input id="terms" type="checkbox" required> I agree to the terms</label>' : ''}
  ${options.get('rules')?.startsWith('sap') ? `<ul><li>Password must be at least 8 characters long.</li><li>Password must not be longer than ${options.get('rules') === 'sap' ? '18<br>characters' : 'eighteen characters'}.</li></ul>` : ''}
  <p id="error" role="alert"></p>
  <a href="#google">Sign up with Google</a>
  <button id="go">Create account</button>
</form>
<p>Already have an account? <a href="/login">Sign in</a></p>`, `
$('peek').onclick = () => { $('password').type = 'text'; };
$('form').onsubmit = async (event) => {
  event.preventDefault();
  if ($('password').value !== $('again').value) { $('error').textContent = 'The passwords are different.'; return; }
  const { error, next } = await send('/api/join', { email: $('email').value, password: $('password').value });
  if (error) { $('error').textContent = error; if (location.search.includes('echo')) $('password').type = 'text'; }
  else location.href = next;
};`);

const signIn = (/** @type {string} */ error) => page('Sign in', `
<form method="post" action="/login">
  ${error ? `<div class="error-banner">${error}</div>` : ''}
  <p><label>Email <input name="username" type="text"></label></p>
  <p><label>Password <input name="password" type="password"></label></p>
  <button>Sign in</button>
</form>
<p>New here? <a href="/join">Create an account</a></p>`);

/** Like Workday: both forms share one address, and the email and password come without a <form>. */
const switcher = page('Careers at Practice Co', `<div id="app"></div>`, `
const draw = (creating) => {
  $('app').innerHTML = '<h2>' + (creating ? 'Create Account' : 'Sign In') + '</h2><div><label for="e">Email Address</label><input id="e" type="text"></div>' +
    '<div><label for="p">Password</label><input id="p" type="password"></div>' +
    (creating ? '<div><label for="v">Verify New Password</label><input id="v" type="password"></div>' : '') +
    '<div role="alert" id="error"></div><div role="button" tabindex="0" id="go">' + (creating ? 'Create Account' : 'Sign In') + '</div>' +
    '<button type="button" id="swap">' + (creating ? 'Sign In' : 'Create Account') + '</button>';
  $('swap').onclick = () => draw(!creating);
  $('go').onclick = async () => {
    if (creating && (!$('p').value || $('v').value !== $('p').value)) return $('error').textContent = 'Passwords do not match';
    const { error } = await send(creating ? '/api/join' : '/api/login', { email: $('e').value, password: $('p').value });
    if (error) $('error').textContent = error;
    else if (creating) draw(false);
    else $('app').innerHTML = '<h2>My Information</h2><label for="n">Given name</label><input id="n">';
  };
};
if (location.search === '?choose') {
  $('app').innerHTML = '<button id="emailWay">Sign in with Email</button>';
  $('emailWay').onclick = () => setTimeout(() => draw(false), 750);
} else draw(false);`);

/** Workday as it is: a layer covers the real button, which does nothing by itself. `?stubborn` ignores presses that don't come from a mouse, and `?missed` ignores every press until the page is loaded again. */
const guarded = page('Careers at Practice Co', `<button type="button" id="header">Sign In</button><div id="app"></div>
<div><label for="trap">Enter website. This input is for robots only.</label><input id="trap" name="website" style="border:0;display:block;transform:scaleY(.01)"></div>`, `
let passed = false;
const missing = location.search.includes('missed') && !sessionStorage.getItem('seen');
sessionStorage.setItem('seen', 'yes');
$('header').onclick = () => { $('app').textContent = 'The wrong Sign In'; };
const draw = (creating) => {
  const words = creating ? 'Create Account' : 'Sign In';
  $('app').innerHTML = '<h3>' + words + '</h3><form id="form"><label for="e">Email Address*</label><input id="e" aria-required="true">' +
    '<label for="p">Password*</label><input id="p" type="password" aria-required="true">' +
    (creating ? '<label for="v">Verify New Password*</label><input id="v" type="password" aria-required="true"><div style="position:relative"><input id="c" type="checkbox" style="opacity:0"><label for="c">I consent to my information being used for recruiting.</label></div>' +
      '<div style="position:relative"><input id="m" type="checkbox" style="opacity:0"><label for="m">I agree to marketing emails.</label></div>' : '') +
    '<p id="error" role="alert"></p><div style="position:relative"><button type="submit" tabindex="-2" aria-hidden="true">' + words + '</button>' +
    '<div role="button" tabindex="0" aria-label="' + words + '" data-automation-id="click_filter" style="position:absolute;inset:0"></div></div></form>' +
    '<button type="button" id="swap">' + (creating ? 'Sign In' : 'Create Account') + '</button>';
  $('swap').onclick = () => draw(!creating);
  document.querySelector('[data-automation-id=click_filter]').onclick = (event) => { if (location.search.includes('stubborn') && !event.isTrusted) return; if (missing) return; passed = true; $('form').requestSubmit(); passed = false; };
  $('form').onsubmit = async (event) => {
    event.preventDefault();
    if (!passed) return;
    if (creating && !$('c').checked) { $('error').textContent = 'Please check the box to continue'; return; }
    if (creating && (!$('p').value || $('v').value !== $('p').value)) return $('error').textContent = 'Passwords do not match';
    const { error } = await send(creating ? '/api/join' : '/api/login', { email: $('e').value, password: $('p').value });
    const confirm = new URLSearchParams(location.search).get('confirm');
    if (error) $('error').textContent = error;
    else if (creating && confirm) {
      $('app').innerHTML = '<p>Design Internship</p>';
      setTimeout(() => {
        if (confirm !== 'told') { draw(false); return; }
        $('app').innerHTML = '<h3>Sign In</h3><button type="button">Sign in with Google</button><button type="button" id="mail">Sign in with email</button>';
        $('mail').onclick = () => draw(false);
      }, 1500);
    } else if (confirm === 'told') $('error').textContent = 'Verify your account before you sign in. Check your email.';
    else if (confirm === 'vague') $('error').textContent = 'You may have entered the wrong email address or password or your account might be locked.';
    else $('app').innerHTML = '<h2>My Information</h2><label for="n">Given name</label><input id="n">';
  };
};
draw(!location.search.includes('signin'));`);

/**
 * Like Target's Workday: a new account is refused as a wrong password until its emailed link is opened,
 * and nothing says so. "Forgot your password?" leads to a page of its own. `?resend` also offers the link again.
 */
const locked = page('Careers at Practice Co', '<div id="app"></div><p id="error" role="alert"></p>', `
const cover = (id, words) => '<div style="position:relative"><button type="submit" tabindex="-2" aria-hidden="true">' + words + '</button><div role="button" tabindex="0" aria-label="' + words + '" data-automation-id="click_filter" id="' + id + '" style="position:absolute;inset:0"></div></div>';
const draw = (creating) => {
  $('error').textContent = '';
  $('app').innerHTML = '<h2>' + (creating ? 'Create Account' : 'Sign In') + '</h2><div><label for="e">Email Address</label><input id="e"></div><div><label for="p">Password</label><input id="p" type="password"></div>' +
    (creating ? '<div><label for="v">Verify New Password</label><input id="v" type="password"></div>' : '') + cover('go', creating ? 'Create Account' : 'Sign In') +
    '<button type="button" id="swap">' + (creating ? 'Sign In' : 'Create Account') + '</button>' + (creating ? '' : '<button type="button" id="forgot">Forgot your password?</button>') +
    (!creating && location.search.includes('resend') ? '<button type="button" id="again">Resend Account Verification</button>' : '');
  $('swap').onclick = () => draw(!creating);
  if ($('forgot')) $('forgot').onclick = forgot;
  if ($('again')) $('again').onclick = async () => { await send('/api/resend', { email: $('e').value }); $('error').textContent = 'We sent you another email.'; };
  $('go').onclick = async () => {
    if (creating && (!$('p').value || $('v').value !== $('p').value)) return $('error').textContent = 'Passwords do not match';
    const { error } = await send(creating ? '/api/join' : '/api/login', { email: $('e').value, password: $('p').value });
    if (error) $('error').textContent = error;
    else if (creating) draw(false);
    else $('app').innerHTML = '<h2>My Information</h2><label for="n">Given name</label><input id="n">';
  };
};
const forgot = () => {
  $('error').textContent = '';
  $('app').innerHTML = '<h2>Forgot Password</h2><p>Enter your email address and we will send you a link.</p><label for="e">Email Address</label><input id="e">' + cover('go', 'Reset Password') + '<button type="button">Cancel</button>';
  $('go').onclick = async () => { await send('/api/forgot', { email: $('e').value }); $('app').innerHTML = '<p>If an account exists for this address, you will receive an email with instructions.</p>'; };
};
draw(true);`);

/** Where a password reset email leads. `?reuse` refuses the password the account already has. */
const reset = page('Reset Password', `
<form id="form"><label for="p">New Password</label><input id="p" type="password"><label for="v">Verify New Password</label><input id="v" type="password">
<p>Password must be at least 8 characters.</p><p id="error" role="alert"></p><button>Submit</button></form>`, `
$('form').onsubmit = async (event) => {
  event.preventDefault();
  if ((!$('p').value || $('v').value !== $('p').value)) return $('error').textContent = 'Passwords do not match';
  const { error } = await send('/api/reset', { email: 'ada@example.com', password: $('p').value });
  if (error) $('error').textContent = error; else document.body.innerHTML = '<p>Your password has been changed.</p><a href="/locked">Sign In</a>';
};`);

const emailFirst = page('Sign in', `
<div id="app"><label for="e">Email</label><input id="e" type="email"><button id="next">Next</button></div>`, `
$('next').onclick = () => {
  const email = $('e').value;
  $('app').innerHTML = '<p>' + email + '</p><label for="p">Password</label><input id="p" type="password"><p id="error" role="alert"></p><button id="go">Sign in</button>';
  $('go').onclick = async () => {
    const { error, next } = await send('/api/login', { email, password: $('p').value });
    if (error) $('error').textContent = error; else location.href = next;
  };
};`);

/** Boxes for each character. `kind` is how they behave: "hop" moves focus by itself, "paste" takes nothing else, "plain" doesn't say each holds one character. */
const splitCode = (/** @type {string} */ kind) => page('Check your email', `
<p>Enter the verification code we sent you.</p>
<div id="boxes">${Array.from({ length: 6 }, (_, index) => kind === 'plain' ? '<span><input type="text" autocomplete="one-time-code"></span>' : `<span><input inputmode="numeric" maxlength="1" aria-label="Digit ${index + 1}"></span>`).join('')}</div>
<p id="error" role="alert"></p>
${kind === 'paste' ? '<button id="go">Verify</button>' : ''}`, `
const boxes = [...document.querySelectorAll('#boxes input')];
const finish = async () => {
  const { error, next } = await send('/api/code', { code: boxes.map((box) => box.value).join('') });
  if (error) $('error').textContent = error; else location.href = next;
};
if (${kind === 'paste'}) {
  let kept = '';
  boxes.forEach((box) => {
    box.oninput = () => { box.value = ''; };
    box.onpaste = (event) => {
      kept = event.clipboardData.getData('text');
      boxes.forEach((other, index) => { other.value = kept[index] ?? ''; });
    };
  });
  $('go').onclick = finish;
} else {
  boxes.forEach((box, index) => {
    box.oninput = () => {
      if (box.value) boxes[index + 1]?.focus();
      if (boxes.every((other) => other.value)) finish();
    };
  });
}`);

const oneCode = page('Verify your email', `
<form id="form"><label for="otp">Verification code</label><input id="otp" autocomplete="one-time-code"><p id="error" role="alert"></p><button>Continue</button></form>`, `
$('form').onsubmit = async (event) => {
  event.preventDefault();
  const { error, next } = await send('/api/code', { code: $('otp').value });
  if (error) $('error').textContent = error; else location.href = next;
};`);

/** Greenhouse asks for its emailed code on the application itself. */
const application = page('Designer at Practice Co', `
<form id="form"><label for="n">First Name</label><input id="n"><label for="r">Resume</label><input id="r" type="file">
<fieldset><legend>Security code</legend><p>Enter the 8-character code sent to your email.</p>
${Array.from({ length: 8 }, (_, index) => `<input maxlength="1" id="security-input-${index}">`).join('')}</fieldset>
<button>Submit application</button></form><output id="sent">0</output>`, `
$('form').onsubmit = (event) => { event.preventDefault(); $('sent').textContent = 1 + Number($('sent').textContent); };`);

/** An application that asks for a new password along with everything else. */
const applicationWithPassword = page('Apply', `
<form id="form"><label for="e">Email</label><input id="e" type="email"><label for="p">Choose a password</label><input id="p" type="password" autocomplete="new-password">
<label for="r">Resume</label><input id="r" type="file"><button>Submit application</button></form><output id="sent">0</output>`, `
$('form').onsubmit = (event) => { event.preventDefault(); $('sent').textContent = 1 + Number($('sent').textContent); };`);

export async function startLogins() {
  /** @type {Map<string, string>} */
  const accounts = new Map();
  /** Accounts whose email hasn't been confirmed. */
  const unconfirmed = new Set();
  /** @type {{host: string, path: string, email: string, password: string}[]} */
  const received = [];
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    const host = (request.headers.host ?? '').split(':')[0];
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const show = (/** @type {string} */ html) => { response.setHeader('content-type', 'text/html'); response.end(html); };
    const reply = (/** @type {object} */ value) => response.end(JSON.stringify(value));

    if (request.method === 'POST') {
      const { email = '', password = '', code } = pathname === '/login'
        ? { email: new URLSearchParams(body).get('username') ?? '', password: new URLSearchParams(body).get('password') ?? '' }
        : JSON.parse(body);
      if (code === undefined) received.push({ host, path: pathname, email, password });
      const key = `${host} ${email}`;
      const next = searchParams.get('then') ?? '/apply';
      if (pathname === '/api/code') return reply(code === '493027' ? { next } : { error: 'That code is incorrect.' });
      if (pathname === '/api/join') {
        if (accounts.has(key)) return reply({ error: 'An account with this email already exists.' });
        const rules = searchParams.get('rules');
        if (rules === 'short' && !/^[A-Za-z0-9]{8,12}$/.test(password)) return reply({ error: 'Your password must be 8 to 12 characters, letters and numbers only.' });
        // SAP doesn't say what's wrong with it.
        if (rules?.startsWith('sap') && password.length > 18) return reply({ error: 'Invalid password' });
        if (rules === 'never') return reply({ error: `Your password is too weak: ${searchParams.has('echo') ? password : 'choose another'}` });
        accounts.set(key, password);
        if (searchParams.has('unconfirmed')) unconfirmed.add(key);
        return reply({ next: searchParams.has('code') ? `/code/hop?${new URLSearchParams({ then: next })}` : next });
      }
      if (pathname === '/api/forgot' || pathname === '/api/resend') return reply({});
      if (pathname === '/api/reset') {
        if (searchParams.has('reuse') && accounts.get(key) === password) return reply({ error: 'Your new password cannot be the same as an old password.' });
        accounts.set(key, password);
        unconfirmed.delete(key);
        return reply({});
      }
      const works = accounts.get(key) === password && !unconfirmed.has(key);
      if (pathname === '/api/login') return reply(works ? { next } : { error: 'Incorrect email or password.' });
      if (!works) return show(signIn('Invalid username or password.'));
      response.statusCode = 303;
      response.setHeader('location', '/apply');
      return response.end();
    }

    if (pathname === '/join') show(signUp(searchParams));
    else if (pathname === '/login') show(signIn(''));
    else if (pathname === '/switcher') show(switcher);
    else if (pathname === '/guarded') show(guarded);
    else if (pathname === '/locked') show(locked);
    else if (pathname === '/en-US/passwordreset/abc') show(reset);
    else if (pathname === '/steps') show(emailFirst);
    else if (pathname === '/code/passcode') show(oneCode.replace('<label for="otp">Verification code</label><input id="otp" autocomplete="one-time-code">', '<span>Passcode</span><input id="entry">').replaceAll("$('otp')", "$('entry')"));
    else if (pathname === '/code/one') show(oneCode);
    else if (pathname.startsWith('/code/')) show(splitCode(pathname.slice(6)));
    else if (pathname === '/greenhouse') show(application);
    else if (pathname === '/with-password') show(applicationWithPassword);
    else if (pathname === '/embed') show(page('Careers', `<iframe src="${searchParams.get('src')}" width="800" height="500"></iframe>`));
    else if (pathname === '/moves') show(signIn('').replace('<script>', `<script>document.querySelector('[name=username]').oninput = () => { document.querySelector('form').remove(); location.href = ${JSON.stringify(searchParams.get('to'))}; };`));
    else show(page('Your application', '<p>Welcome back.</p><label for="why">Why this job?</label><textarea id="why"></textarea>'));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    accounts,
    received,
    /** An address at one employer. @param {string} employer @param {string} path */
    at: (employer, path) => `http://${employer}.localhost:${port}/${path}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
