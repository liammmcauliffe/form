/**
 * A site whose pages still say "Sign In" once the person has: in the title, in a heading and
 * in the header. Any email and password work, except the password "wrong".
 */
import { createServer } from 'node:http';

const page = (/** @type {string} */ title, /** @type {string} */ body) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`;

/** What's left of the header. A press on it leaves the page, and the answers with it. */
const HEADER = '<header><a href="/ways">Sign In</a></header>';
/** The same without a <header>, and with a button, which could be taken for the form's own. */
const BUTTON = '<div><button type="button" onclick="location.href = \'/ways\'">Sign In</button></div>';
const EMAIL = '<p><label for="e">Email Address</label><input id="e" type="email"></p>';
const names = '<label for="f">Given name</label><input id="f"><label for="l">Family name</label><input id="l">';
const country = '<label for="c">How did you hear about us?</label><select id="c"><option><option>A friend<option>Online</select>';
const next = (/** @type {string} */ words) => `<button type="button">${words}</button>`;

/** Steps of an application, as they look to someone who has signed in. */
const steps = {
  names: page('Sign In', `${HEADER}<h1>Sign In</h1><h2>My Information</h2>${names}${country}${next('Save and Continue')}`),
  email: page('Sign In', `${HEADER}<h2>My Information</h2>${EMAIL}${next('Continue')}`),
  question: page('Sign In', `${HEADER}<h1>Sign In</h1><form>${EMAIL}${country}${next('Next')}</form>`),
  button: page('Sign In', `${BUTTON}<h1>Sign In</h1>${EMAIL}${country}${next('Save and Continue')}`),
  ways: page('Sign In', `<div>${next('Sign in with email')}</div><h2>My Information</h2>${names}${next('Save and Continue')}`),
  confirm: page('Sign In', `${HEADER}<h2>My Information</h2>${names}${EMAIL}<p><label for="again">Confirm your email address</label><input id="again"></p>${next('Save and Continue')}`),
  wrong: page('Sign In', `${HEADER}<h2>My Information</h2><p>If the email from your sign in is incorrect, change it here.</p>${names}${EMAIL}${next('Save and Continue')}`),
};

const PASSWORD = '<label for="p">Password</label><input id="p" name="password" type="password">';

/** Real logins, most of them without "Sign In" where a page usually says it. */
const logins = {
  password: page('Careers at Practice Co', `${HEADER}<h1>Welcome back</h1><form method="post">${EMAIL}${PASSWORD}<button>Continue</button></form>`),
  first: page('Careers at Practice Co', `<h1>Welcome back</h1><form>${EMAIL}<button type="button">Sign in</button></form>`),
  titled: page('Sign In', `${HEADER}<h1>Welcome back</h1><form>${EMAIL}<label><input type="checkbox"> Remember me</label><button type="button">Continue</button></form>`),
  language: page('Sign In', `<h1>Welcome</h1><form>${EMAIL}<button type="button">Next</button></form><label for="g">Language</label><select id="g"><option>English<option>French</select>`),
  trap: page('Sign In', `<h1>Welcome</h1><form>${EMAIL}<select name="website" style="opacity:0"><option><option>Yes</select><button type="button">Next</button></form>`),
  apply: page('Practice Co', `<h1>Sign in to continue your application</h1><form>${EMAIL}<button type="button">Continue</button></form>`),
};

/** Pages with an email box, or none, that aren't logins. */
const others = {
  news: page('Careers at Practice Co', `${HEADER}<h1>Designer</h1><form><p>Get job alerts</p>${EMAIL}<button type="button">Sign up</button></form>`),
  search: page('Careers at Practice Co', `${HEADER}<h1>Jobs</h1><label for="k">Keywords</label><input id="k"><label for="o">Location</label><select id="o"><option>All<option>Paris</select><label for="d">Department</label><select id="d"><option>All<option>Design</select>`),
  ways: page('Practice Co', '<h1>Welcome</h1><button type="button" onclick="location.href = \'/enter/password\'">Sign in with email</button>'),
};

export const STEPS = Object.keys(steps);
export const LOGINS = Object.keys(logins);

/** The login at /to/{step} leads to that step. With `?redraw` the step replaces the login without a new address. */
const leadingTo = (/** @type {string} */ html, /** @type {boolean} */ redraw, /** @type {boolean} */ emailFirst) =>
  page('Sign In', `<div id="app"><h1>Sign In</h1>${EMAIL}${emailFirst ? '' : PASSWORD}<p id="error" role="alert"></p><button type="button" id="go">${emailFirst ? 'Next' : 'Sign In'}</button></div>
<template id="step">${html.replace(/^.*<\/title>/, '')}</template>
<script>
const $ = (id) => document.getElementById(id);
const enter = () => { ${redraw ? "$('app').replaceChildren($('step').content.cloneNode(true))" : "location.href = '/step/' + location.pathname.split('/').pop()"}; };
$('go').onclick = () => {
  if (${emailFirst}) {
    $('app').innerHTML = '<h1>Sign In</h1>${PASSWORD}<button type="button" id="go">Sign In</button>';
    $('go').onclick = enter;
  } else if (location.search.includes('refuse')) $('error').textContent = 'Incorrect email or password.';
  else enter();
};
</script>`);

export async function startSignedIn() {
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    const [, place, name] = pathname.split('/');
    const step = /** @type {Record<string, string>} */ (steps)[name];
    const html =
      place === 'step' ? step
      : place === 'to' ? step && leadingTo(step, searchParams.has('redraw'), searchParams.has('first'))
      : place === 'enter' ? /** @type {Record<string, string>} */ (logins)[name]
      : /** @type {Record<string, string>} */ (others)[place];
    response.statusCode = html ? 200 : 404;
    response.setHeader('content-type', 'text/html');
    response.end(html ?? 'Nothing here');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    /** An address at one employer. @param {string} employer @param {string} path */
    at: (employer, path) => `http://${employer}.localhost:${port}/${path}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
