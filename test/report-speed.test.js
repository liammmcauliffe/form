/** Cleaning a problem report happens in the host, where every chat waits for it. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'form-report-'));
process.env.FORM_HOME = home;
const { readReport, saveReport } = await import('../src/store/reports.js');
after(() => rmSync(home, { recursive: true, force: true }));

/** @param {string} html @returns {string} */
const cleaned = (html) => {
  const { id } = saveReport({ what: 'It stopped', browser: 'Chrome', saw: {}, frames: [{ url: 'https://jobs.test/1', title: 'Job', html }] });
  let text = '';
  for (let next = /** @type {number | null} */ (0); next !== null;) {
    const piece = readReport(id, next);
    text += piece.part;
    next = piece.next;
  }
  return JSON.parse(text).frames[0].html;
};

test('a long run of text without a space takes no longer than other text', () => {
  const run = 'QUJDREVG'.repeat(10_000);
  const started = performance.now();
  assert.equal(cleaned(`<p>${run}</p>`), `<p>${run}</p>`);
  const took = performance.now() - started;
  assert.ok(took < 2000, `${Math.round(took)} ms`);
});

test('email addresses are still taken out wherever they stand', () => {
  for (const [html, expected] of [
    ['<p>Write to ada@quill.test, please</p>', '<p>Write to [removed], please</p>'],
    ['<p>(ada@quill.test)[bo@quill.test]</p>', '<p>([removed])[[removed]]</p>'],
    ['<a href="mailto:ada@quill.test">Mail</a>', '<a href="[removed]">Mail</a>'],
    [`<p>${'x'.repeat(5000)}ada@quill.test</p>`, '<p>[removed]</p>'],
  ]) assert.equal(cleaned(html), expected);
});
