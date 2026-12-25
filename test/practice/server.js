/**
 * Practice career sites. Nothing here talks to a real employer.
 *
 * A job lives at /<site>/<job name>. To add a site, add it to SITES: either the
 * name of a React page (<site>.jsx) or a function that returns its HTML. Every
 * site sends its finished form as a POST to its own address, and `received`
 * keeps what arrived.
 *
 * Any job can want more, through its address: `resume` for an upload, `ask=<question>`
 * for one more required question, `captcha=<kind>` for a CAPTCHA that has to be solved
 * first, and `fussy` (React sites) to refuse a phone number without a country code.
 */
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { leverPage } from './lever.js';
import { plainPage } from './plain.js';
import { employerPage } from './employer.js';
import { findLocations } from './locations.js';
import { inFrame, isWidgetFrame, WIDGETS } from './checks.js';

const here = (/** @type {string} */ name) => fileURLToPath(new URL(name, import.meta.url));

/** @typedef {{job: string, port: number, extras?: string}} PageDetails */

/** The extra questions, for the sites that are plain HTML. @param {URLSearchParams} options */
const extrasFor = (options) => `
  ${options.has('ask') ? `<p><label>${options.get('ask')} * <input name="asked" required></label></p>` : ''}
  ${options.has('resume') ? '<p><label>Resume/CV * <input type="file" name="resume" required></label></p>' : ''}`;

/** A CAPTCHA the server knows about, so sending without solving it is caught. @param {string} job @param {string} kind */
const captchaFor = (job, kind) => `${WIDGETS[kind]}
  <script>
    window.solve = async () => {
      await fetch('/solved/${encodeURIComponent(job)}', { method: 'POST' });
      for (const field of document.querySelectorAll('[name$="-response"]')) field.value = 'secret-token';
    };
  </script>`;

/** @type {Record<string, 'react' | ((page: PageDetails) => string)>} */
const SITES = {
  greenhouse: 'react',
  ashby: 'react',
  lever: leverPage,
  plain: plainPage,
  employer: employerPage,
};

const reactPage = (/** @type {string} */ site, /** @type {string} */ job) =>
  `<!doctype html><meta charset="utf-8"><title>${job || 'Job'} at Practice Co</title><div id="app"></div><script src="/${site}.js"></script>`;

/** @type {Promise<Map<string, string>> | undefined} */
let bundles;
const bundle = () =>
  (bundles ??= build({
    entryPoints: Object.keys(SITES).filter((site) => SITES[site] === 'react').map((site) => here(`${site}.jsx`)),
    bundle: true, write: false, outdir: 'out', define: { 'process.env.NODE_ENV': '"production"' },
  }).then((result) => new Map(result.outputFiles.map((file) => [file.path.split('/').pop() ?? '', file.text]))));

/** Reads a sent form, whether it's JSON or an ordinary HTML form. @param {import('node:http').IncomingMessage} request */
async function readValues(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const type = request.headers['content-type'] ?? '';
  const body = new Response(Buffer.concat(chunks), { headers: { 'content-type': type } });
  if (type.includes('json')) return body.json();
  /** @type {Record<string, any>} */
  const values = {};
  for (const [name, value] of await body.formData()) {
    const kept = typeof value === 'string' ? value : { name: value.name, size: value.size };
    values[name] = name in values ? [values[name], kept].flat() : kept;
  }
  return values;
}

export async function startPractice() {
  const scripts = await bundle();
  /** Everything the sites have been sent. @type {{site: string, job: string, values: any}[]} */
  const received = [];
  /** Forms the sites turned away. @type {{job: string, reason: 'captcha' | 'phone'}[]} */
  const refused = [];
  const solved = new Set();
  const arrivals = new EventEmitter();
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    const [, first = '', job = ''] = pathname.split('/').map(decodeURIComponent);
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    const page = Object.hasOwn(SITES, first) ? SITES[first] : undefined;
    const send = (/** @type {string} */ type, /** @type {string} */ body) => {
      response.setHeader('content-type', type);
      response.end(body);
    };
    if (scripts.has(first)) {
      send('text/javascript', scripts.get(first) ?? '');
    } else if (first === 'locations') {
      setTimeout(() => send('application/json', JSON.stringify(findLocations(searchParams.get('text') ?? ''))), 250);
    } else if (isWidgetFrame(pathname)) {
      send('text/html', inFrame);
    } else if (first === 'solved') {
      solved.add(job);
      response.end();
    } else if (page && request.method === 'POST') {
      const values = await readValues(request);
      if (searchParams.has('captcha') && !searchParams.get('captcha')?.endsWith('-passes') && !solved.has(job)) {
        refused.push({ job, reason: 'captcha' });
        response.statusCode = 403;
        return send('text/html', '<h1>Please solve the CAPTCHA</h1>');
      }
      if (searchParams.has('fussy') && !values.phone?.startsWith('+')) {
        refused.push({ job, reason: 'phone' });
        response.statusCode = 422;
        return send('application/json', JSON.stringify({ phone: 'Enter a valid phone number, starting with + and your country code.' }));
      }
      received.push({ site: first, job, values });
      arrivals.emit(job, values);
      send('text/html', '<!doctype html><title>Application received</title><h1>Thank you for applying</h1>');
    } else if (page) {
      const html = page === 'react' ? reactPage(first, job) : page({ job, port, extras: extrasFor(searchParams) });
      send('text/html', html + (searchParams.has('captcha') ? captchaFor(job, searchParams.get('captcha') ?? '') : ''));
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
    refused,
    /** What a job was sent, as soon as it arrives. @param {string} job @returns {Promise<any>} */
    arrival: async (job) => received.find((entry) => entry.job === job)?.values ?? (await once(arrivals, job))[0],
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
