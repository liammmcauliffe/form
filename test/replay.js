/**
 * Opens the page from a problem report the way Form saw it, to fix what went wrong: npm run replay -- report.json
 * Copy the report into test/reports/ once it's fixed, with what Form should see in `expect`, and reports.test.js keeps it fixed.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { startForm } from './harness.js';

/** @param {import('../src/store/reports.js').Report} report the first frame is the page itself; the rest were inside it */
export async function serveReport({ frames }) {
  const server = createServer((request, response) => {
    const at = Number(/^\/frame\/(\d+)/.exec(request.url ?? '')?.[1] ?? 0);
    const frame = frames[at];
    response.setHeader('content-type', 'text/html; charset=utf-8');
    let next = 1;
    const html = at ? frame?.html : frame?.html.replace(/<iframe\b([^>]*)>/gi, (whole, attributes) =>
      next < frames.length ? `<iframe src="/frame/${next++}"${attributes.replace(/\s+src(?:doc)?\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')}>` : whole);
    response.end(`<!doctype html><meta charset="utf-8"><title>${frame?.title ?? ''}</title><style>[data-form-hidden]{display:none!important}</style>${html ?? ''}`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  return {
    url: `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const [form, page] = await Promise.all([startForm(), serveReport(report)]);
  try {
    console.log(`${report.what}\n${report.url}\n`);
    const { fields, buttons, uploads } = await form.call('open_application', { url: page.url });
    console.log(JSON.stringify({ fields, uploads, buttons }, null, 2));
  } finally {
    await form.close();
    await page.close();
  }
}
