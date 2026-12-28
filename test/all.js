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
/** A Chrome with Form in it uses about 650 MB. */
const MEMORY_EACH = 1024 ** 3;
const MOST = 8;

/** Only Linux says how much memory could be freed. Elsewhere, stay at what has always worked. */
function howMany() {
  if (process.env.FORM_TESTS_AT_ONCE) return Math.max(1, Number(process.env.FORM_TESTS_AT_ONCE) || 1);
  if (process.platform !== 'linux') return 4;
  return Math.max(1, Math.min(MOST, Math.floor(availableParallelism() / 2), Math.floor((process.availableMemory?.() ?? freemem()) / MEMORY_EACH)));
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
const concurrency = howMany();
console.log(`Running ${names.length} test files, up to ${concurrency} at once`);

run({ files: names.map((name) => join(import.meta.dirname, `${name}.test.js`)), concurrency })
  .on('test:fail', ({ todo }) => { if (todo === undefined || todo === false) process.exitCode = 1; })
  .compose(spec)
  .pipe(process.stdout);
