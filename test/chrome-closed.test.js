/** Saying Chrome is closed as soon as that's certain, and waiting for it in every other case. */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { delimiter, join } from 'node:path';
import { Peer } from '../extension/shared/peer.js';
import { Link } from '../src/mcp/link.js';
import { noteChromeLeft } from '../src/shared/chrome-left.js';
import { encodeLine, lineDecoder } from '../src/shared/framing.js';

/** The stand-in for the computer's own check is a shell script. */
const skip = process.platform === 'win32';
const { PATH, FORM_HOME } = process.env;
/** @type {(() => void)[]} */
const cleanups = [];

afterEach(() => {
  process.env.PATH = PATH;
  if (FORM_HOME === undefined) delete process.env.FORM_HOME;
  else process.env.FORM_HOME = FORM_HOME;
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/**
 * A Form folder that Chrome left a while ago, and a stand-in for pgrep, so a real Chrome on this computer makes no difference.
 * @param {string} look What the stand-in does. `$count` is how many times it has been asked.
 * @param {number} [leftMs] How long ago Chrome left.
 */
function computer(look, leftMs = 120_000) {
  const dir = mkdtempSync('/tmp/form-closed-');
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'looks');
  writeFileSync(join(dir, 'pgrep'), `#!/bin/sh
echo start >> '${log}'
count=$(grep -c start '${log}')
answer() { echo end >> '${log}'; exit "$1"; }
${look}
`, { mode: 0o755 });
  process.env.PATH = `${dir}${delimiter}${PATH}`;
  process.env.FORM_HOME = dir;
  noteChromeLeft();
  const note = join(dir, 'chrome-left');
  const left = new Date(Date.now() - leftMs);
  utimesSync(note, left, left);
  return {
    note,
    looks: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    /** Chrome connecting, as Form's host does. @param {number} ms */
    connectsAfter(ms) {
      const server = createServer((socket) => {
        const peer = new Peer((message) => socket.write(encodeLine(message)), async () => 'connected');
        socket.on('data', lineDecoder((message) => void peer.receive(message)));
        socket.on('error', () => {});
        cleanups.push(() => socket.destroy());
      });
      const timer = setTimeout(() => server.listen(join(dir, 'form.sock')), ms);
      cleanups.push(() => { clearTimeout(timer); server.close(); });
    },
  };
}

/** @param {Link} link @param {{waitMs?: number}} [options] */
const ask = (link, options) => link.request('extension.ping', {}, options);

test('says Chrome is closed without waiting the whole 5 seconds', { skip }, async () => {
  const { looks } = computer('answer 1');
  const started = Date.now();
  await assert.rejects(ask(new Link()), { code: 'chrome_closed' });
  const took = Date.now() - started;
  assert.ok(took < 2500, `it took ${took} ms`);
  assert.equal(looks().filter((line) => line === 'start').length, 2);
});

test('waits for a Chrome that is gone for a moment while it restarts', { skip }, async () => {
  const chrome = computer('[ "$count" = 1 ] && answer 1; answer 0');
  chrome.connectsAfter(1500);
  assert.equal(await ask(new Link()), 'connected');
});

test('waits for a Chrome that left moments ago, because it may be restarting', { skip }, async () => {
  const chrome = computer('answer 1', 20_000);
  chrome.connectsAfter(1500);
  assert.equal(await ask(new Link()), 'connected');
});

test('waits when nothing says that Chrome left', { skip }, async () => {
  const chrome = computer('answer 1');
  rmSync(chrome.note);
  chrome.connectsAfter(1500);
  assert.equal(await ask(new Link()), 'connected');
});

test('waits in a sandbox, which hides whether Chrome is running', { skip: process.platform !== 'linux' }, async () => {
  const chrome = computer('answer 1');
  writeFileSync(chrome.note, 'pid:[1]');
  const left = new Date(Date.now() - 120_000);
  utimesSync(chrome.note, left, left);
  chrome.connectsAfter(1500);
  assert.equal(await ask(new Link()), 'connected');
});

test('waits when the computer cannot say whether Chrome is running', { skip }, async () => {
  const chrome = computer('answer 3');
  chrome.connectsAfter(1500);
  assert.equal(await ask(new Link()), 'connected');
});

test('says the Extension is not connected when Chrome is open without it', { skip }, async () => {
  computer('answer 0');
  await assert.rejects(ask(new Link(), { waitMs: 1000 }), { code: 'extension_not_connected', message: /Only if missing, add Form from https:\/\/chromewebstore\.google\.com\/detail\// });
});

test('several calls at once never look on top of each other', { skip }, async () => {
  const { looks } = computer('sleep 0.6; answer 1');
  const link = new Link();
  const calls = await Promise.allSettled([ask(link), ask(link, { waitMs: 1000 }), ask(link), ask(link)]);
  for (const call of calls) assert.equal(call.status === 'rejected' && call.reason.code, 'chrome_closed');
  const seen = looks();
  assert.ok(seen.length <= 6, `${seen.length / 2} looks for 4 calls`);
  for (const [index, line] of seen.entries()) assert.equal(line, index % 2 ? 'end' : 'start', 'one look began on top of another');
});
