/**
 * Runs the tests: all of them, or only the files named, such as `npm test -- logins adp`.
 *
 * Nearly every file drives a Chrome of its own and spends most of its time waiting for pages, so a
 * computer can run more of them at once than it has cores to spare. Memory is what runs out first.
 */
import { readdirSync } from 'node:fs';
import { availableParallelism, freemem } from 'node:os';
import { join } from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';

/** These take longest. Starting one of them last would leave everything else waiting for it. */
const SLOWEST = ['logins', 'submit', 'lists', 'run', 'adp', 'signed-in', 'fill', 'careful', 'agreements'];
/** Long files, and how many parts to run each one in. See parts.js. A file needs more tests than parts: a part without any never ends. @type {Record<string, number>} */
const PARTS = { logins: 7, submit: 4, lists: 3, adp: 3, 'signed-in': 3, picture: 2 };
/** A Chrome with Form in it uses about 650 MB. */
const MEMORY_EACH = 1024 ** 3;
const MOST = 12;

/** Only Linux says how much memory could be freed. Elsewhere, stay at what has always worked. */
function howMany() {
  if (process.env.FORM_TESTS_AT_ONCE) return Math.max(1, Number(process.env.FORM_TESTS_AT_ONCE) || 1);
  if (process.platform !== 'linux') return 4;
  return Math.max(1, Math.min(MOST, Math.floor(availableParallelism() * 0.75), Math.floor((process.availableMemory?.() ?? freemem()) / MEMORY_EACH)));
}

const all = readdirSync(import.meta.dirname).filter((name) => name.endsWith('.test.js')).map((name) => name.slice(0, -'.test.js'.length));
const asked = process.argv.slice(2).map((name) => name.replace(/^.*\//, '').replace(/\.test\.js$/, ''));
const unknown = asked.filter((name) => !all.includes(name));
if (unknown.length) {
  console.error(`There's no test file called ${unknown.join(' or ')}. There are: ${all.join(', ')}`);
  process.exit(1);
}

const place = (/** @type {string} */ name) => (SLOWEST.includes(name) ? SLOWEST.indexOf(name) : SLOWEST.length);
const names = (asked.length ? [...new Set(asked)] : all).sort((a, b) => place(a) - place(b));
/** Each file, or each part of a long one. @type {{file: string, argv: string[]}[]} */
const waiting = names.flatMap((name) => {
  const parts = PARTS[name] ?? 1;
  return Array.from({ length: parts }, (_, index) => ({ file: join(import.meta.dirname, `${name}.test.js`), argv: parts > 1 ? [`--part=${index + 1}/${parts}`] : [] }));
});
const concurrency = howMany();
console.log(`Running ${names.length} test files, up to ${concurrency} browsers at once`);

const started = Date.now();
const total = { tests: 0, pass: 0, fail: 0, skipped: 0, todo: 0 };
const report = new spec();
report.pipe(process.stdout);

/** @param {{file: string, argv: string[]}} next */
const runOne = ({ file, argv }) => new Promise((resolve) => {
  run({ files: [file], argv, concurrency: 1 })
    .on('test:fail', ({ todo }) => { if (todo === undefined || todo === false) process.exitCode = 1; })
    // Every part ends with a summary of its own. One for all of them comes at the end.
    .on('test:summary', ({ file: only, counts }) => {
      if (only) return;
      total.tests += counts.tests;
      total.pass += counts.passed;
      total.fail += counts.failed + counts.cancelled;
      total.skipped += counts.skipped;
      total.todo += counts.todo;
    })
    .on('data', (event) => {
      if (event.type !== 'test:summary' && !(event.type === 'test:diagnostic' && !event.data.file)) report.write(event);
    })
    .on('end', () => resolve(undefined));
});
await Promise.all(Array.from({ length: concurrency }, async () => {
  for (let next = waiting.shift(); next; next = waiting.shift()) await runOne(next);
}));
for (const [name, count] of Object.entries({ ...total, duration_ms: Date.now() - started })) {
  report.write({ type: 'test:diagnostic', data: { nesting: 0, message: `${name} ${count}`, level: 'info' } });
}
report.end();
