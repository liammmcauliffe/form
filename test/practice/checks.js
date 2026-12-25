/**
 * Practice applications with CAPTCHAs and bot checks. The widgets copy the real
 * ones' titles, addresses, sizes and response fields, but every address is local
 * and nothing here loads the real services.
 */
import { createServer } from 'node:http';

const RECAPTCHA = '/recaptcha/api2';
const HCAPTCHA = '/captcha/v1/0a1b2c3/static/hcaptcha.html';
const TURNSTILE = '/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/rcv/x1y2z/0x4AAAAAAA/auto/fbE/new/normal/auto/';

const away = 'visibility:hidden;opacity:0;position:absolute;top:-10000px;left:0';
const open = 'visibility:visible;opacity:1;position:absolute;top:40px;left:20px';

const recaptcha = (/** @type {string} */ size) => `
  <div class="g-recaptcha"><div style="width:304px;height:78px">
    <div class="${size === 'invisible' ? 'grecaptcha-badge' : ''}" style="${size === 'invisible' ? 'width:256px;height:60px;position:fixed;right:-186px;bottom:14px' : ''}">
      <iframe title="reCAPTCHA" name="a-1" width="${size === 'invisible' ? 256 : 304}" height="${size === 'invisible' ? 60 : 78}" src="${RECAPTCHA}/anchor?ar=1&k=practice&size=${size}"></iframe>
    </div>
    <textarea id="g-recaptcha-response" name="g-recaptcha-response" style="display:none"></textarea>
  </div></div>
  <div id="challenge" style="${away};width:100%"><iframe title="recaptcha challenge expires in two minutes" name="c-1" style="width:400px;height:580px" src="${RECAPTCHA}/bframe?k=practice"></iframe></div>`;

const hcaptcha = (/** @type {string} */ size) => `
  <div class="h-captcha">
    <iframe title="Widget containing checkbox for hCaptcha security challenge" style="width:303px;height:78px;${size === 'invisible' ? 'display:none' : ''}" src="${HCAPTCHA}#frame=checkbox&id=1&size=${size}"></iframe>
    <textarea name="g-recaptcha-response" style="display:none"></textarea>
    <textarea name="h-captcha-response" style="display:none"></textarea>
  </div>
  <div id="challenge" aria-hidden="true" style="${away}"><iframe title="hCaptcha challenge" style="width:520px;height:570px" src="${HCAPTCHA}#frame=challenge&id=1&size=${size}"></iframe></div>`;

/** Turnstile keeps its frame in a closed shadow root. */
const turnstile = (/** @type {{width?: number, height?: number, passesAfter?: number}} */ { width = 300, height = 65, passesAfter }) => `
  <div class="cf-turnstile"><div id="turnstile"></div></div>
  <script>
    {
      const holder = document.querySelector('#turnstile');
      holder.attachShadow({ mode: 'closed' }).innerHTML = '<iframe title="Widget containing a Cloudflare security challenge" style="border:0;width:${width}px;height:${height}px" src="${TURNSTILE}"></iframe>';
      holder.innerHTML = '<input type="hidden" name="cf-turnstile-response" id="cf-chl-widget-x1y2z_response">';
      ${passesAfter === undefined ? '' : `setTimeout(() => { holder.querySelector('input').value = 'secret-token'; }, ${passesAfter});`}
    }
  </script>`;

/** @type {Record<string, string>} */
export const WIDGETS = {
  none: '',
  recaptcha: recaptcha('normal'),
  'recaptcha-invisible': recaptcha('invisible'),
  hcaptcha: hcaptcha('normal'),
  'hcaptcha-invisible': hcaptcha('invisible'),
  turnstile: turnstile({}),
  'turnstile-passes': turnstile({ passesAfter: 1200 }),
  'turnstile-invisible': turnstile({ width: 0, height: 0 }),
};

const application = (/** @type {string} */ job, /** @type {string} */ widget) => `<!doctype html><meta charset="utf-8"><title>${job} at Practice Co</title>
  <script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>
  <h1>${job}</h1>
  <form onsubmit="return false">
    <label>First Name <input name="first_name"></label>
    <label>Do you have a forklift licence? <input name="forklift"></label>
    ${widget}
  </form>
  <script>
    const challenge = document.querySelector('#challenge');
    // What the services do when a challenge opens, and when a person solves it.
    window.showChallenge = () => { challenge.style.cssText = '${open}'; };
    window.closeChallenge = () => { challenge.style.cssText = '${away}'; };
    window.solve = () => {
      if (challenge) closeChallenge();
      for (const field of document.querySelectorAll('[name$="-response"]')) field.value = 'secret-token';
    };
  </script>`;

/** Cloudflare's full-page check. It loads the real page once the check passes. */
const interstitial = (/** @type {string} */ job, /** @type {boolean} */ passes) => `<!doctype html><meta charset="utf-8"><title>Just a moment...</title>
  <div class="main-wrapper"><h1>careers.practice.test</h1><p id="challenge-running">Verify you are human by completing the action below.</p>
  ${turnstile({})}
  <script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1?ray=1"></script>
  <script>
    window.solve = () => { document.cookie = 'cleared-${job}=1;path=/'; location.reload(); };
    ${passes ? 'setTimeout(solve, 1500);' : ''}
  </script></div>`;

/** What's inside a widget's frame. */
export const inFrame = `<!doctype html><title>Check</title><label><input type="checkbox"> I am human</label><label>Enter what you hear <input id="audio-response"></label>`;

export const isWidgetFrame = (/** @type {string} */ path) => [RECAPTCHA, HCAPTCHA, TURNSTILE].some((address) => path.startsWith(address));

export async function startChecks() {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    const [, kind = '', job = 'Job'] = pathname.split('/');
    if (pathname.endsWith('.js') || pathname.includes('/orchestrate/')) {
      response.setHeader('content-type', 'text/javascript');
      response.end('');
      return;
    }
    response.setHeader('content-type', 'text/html');
    const cleared = (request.headers.cookie ?? '').includes(`cleared-${job}=1`);
    if (isWidgetFrame(pathname)) response.end(inFrame);
    else if (kind.startsWith('bot-check')) response.end(cleared ? application(job, '') : interstitial(job, kind === 'bot-check-passes'));
    else if (kind === 'human') response.end('<!doctype html><title>One more step</title><h1>Please verify you are a human</h1><div id="px">Press &amp; hold</div>');
    else if (Object.hasOwn(WIDGETS, kind)) response.end(application(job, WIDGETS[kind]));
    else {
      response.statusCode = 404;
      response.end('Not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    url: `http://localhost:${port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
