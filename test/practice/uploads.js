/** Practice upload pages. They keep what they receive, so tests can check the bytes. */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export async function startUploads() {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('uploads.jsx', import.meta.url))],
    bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
  });
  /** @type {{page: string | null, slot: string | null, name: string | null, type: string | null, size: number, sha256: string}[]} */
  const received = [];
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    if (pathname === '/received') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      received.push({
        page: searchParams.get('page'), slot: searchParams.get('slot'), name: searchParams.get('name'), type: searchParams.get('type'),
        size: body.length, sha256: createHash('sha256').update(body).digest('hex'),
      });
      response.end();
    } else if (pathname === '/uploads.js') {
      response.setHeader('content-type', 'text/javascript');
      response.end(outputFiles[0].text);
    } else if (pathname === '/embedded') {
      response.setHeader('content-type', 'text/html');
      response.end('<!doctype html><title>Careers</title><h1>Careers</h1><iframe src="/greenhouse" width="800" height="600"></iframe>');
    } else {
      response.setHeader('content-type', 'text/html');
      response.end('<!doctype html><meta charset="utf-8"><title>Apply at Practice Co</title><div id="app"></div><script src="/uploads.js"></script>');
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
