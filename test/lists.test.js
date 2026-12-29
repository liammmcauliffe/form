import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';
import { test } from './parts.js';
import { promptPage } from './practice/lists.js';

const QUESTION = 'How Did You Hear About Us?';
const GROUPS = ['Job Board', 'Social Media', 'Employee Referral', 'Career Fair'];
const cities = Array.from({ length: 80 }, (_, index) => `City ${index + 1}`);

/** `count` choices in one long list, some of them put in place of others. */
const schools = (/** @type {number} */ count, /** @type {Record<number, string>} */ others = {}) =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [others[index + 1] ?? `School ${index + 1}`, []]));
const twins = { tree: schools(300, { 5: 'Trinity College', 250: 'TRINITY COLLEGE' }), rows: 8 };

/** @type {Record<string, import('./practice/lists.js').Prompt>} */
const pages = {
  plain: {},
  schools100: { tree: schools(100), rows: 8 },
  schools101: { tree: schools(101), rows: 8 },
  schools250: { tree: schools(250), rows: 8 },
  schools5000: { tree: schools(5000), rows: 8 },
  unsized: { tree: schools(250), rows: 8, sizes: false },
  fetched: { tree: schools(300), rows: 8, fetchMs: 80 },
  'fetched-slowly': { tree: schools(300), rows: 8, fetchMs: 600 },
  off: { tree: schools(300), rows: 8, off: 150 },
  added: { tree: schools(300), rows: 8, addMs: 100 },
  'drawn-late': { tree: schools(300), rows: 8, drawMs: 30 },
  'words-late': { tree: schools(300), rows: 8, wordsMs: 25 },
  twins,
  'twins-far': { tree: schools(800, { 5: 'Trinity College', 700: 'TRINITY COLLEGE' }), rows: 8 },
  'twins-unsized': { ...twins, sizes: false },
  'twins-fetched': { ...twins, fetchMs: 80 },
  'twins-fetched-slowly': { ...twins, fetchMs: 600 },
  'twins-added': { ...twins, addMs: 100 },
  'twins-drawn-late': { ...twins, drawMs: 30 },
  'twins-words-late': { ...twins, wordsMs: 25 },
  littelfuse: { tree: { 'Career Websites': ['Littelfuse Website'], 'Employee Referral': [] } },
  ares: { tree: { 'Job Sites': ['Indeed', 'Ares Career Page'], 'Employee Referral': [] } },
  careers: { tree: { 'Career Websites': ['Corporate Website', 'Other'], 'Employee Referral': [] } },
  answered: { chosen: ['Glassdoor'] },
  several: { several: true, chosen: ['Glassdoor'] },
  silent: { nothing: 'blank' },
  unchanged: { nothing: 'groups' },
  listed: { auto: false },
  late: { late: 900 },
  'late-answered': { late: 900, chosen: ['Glassdoor'] },
  slow: { searchMs: 4000 },
  'slow-empty': { searchMs: 4000, waiting: 'empty', auto: false },
  'slow-gone': { searchMs: 4000, waiting: 'gone', auto: false },
  'slow-group': { groupMs: 1500 },
  'slow-open': { openMs: 1200 },
  stays: { stays: true },
  boxes: { boxes: true, stays: true },
  points: { points: true },
  long: { rows: 6, tree: { ...Object.fromEntries(cities.map((city) => [city, []])), 'Far away': ['Moon', 'Mars'] } },
};

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(promptPage(pages[(request.url ?? '').slice(1)]));
});
let url = '';
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {any} */ (server.address()).port}`;
  form = await startForm();
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

/** Opens a practice page. @param {string} name */
const open = async (name) => {
  const page = await form.call('open_application', { url: `${url}/${name}` });
  const id = field(page, QUESTION).id;
  return {
    page,
    search: (/** @type {string} */ query) => form.call('search_options', { tab: page.tab, field: id, query }),
    /** The result, with what the question holds afterwards. @param {any} value */
    fill: async (value) => {
      const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: id, value }] });
      return { ...filled.results[0], holds: field(filled, QUESTION).value };
    },
    holds: async () => field(await form.call('read_form', { tab: page.tab }), QUESTION).value,
    site: form.page(`/${name}`),
  };
};

test('a search never leaves an answer behind, even one the page chooses late', async () => {
  const late = await open('late');
  assert.deepEqual((await late.search('LinkedIn')).options, ['LinkedIn Jobs', 'LinkedIn']);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.deepEqual(await late.site.evaluate(() => /** @type {any} */ (window).picked), ['LinkedIn Jobs']);
  assert.deepEqual(await late.holds(), []);
  const answered = await open('late-answered');
  await answered.search('LinkedIn');
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.deepEqual(await answered.holds(), ['Glassdoor']);
});

test('the groups are listed, and a search for one shows what is inside', async () => {
  const { page, search, fill, holds } = await open('plain');
  assert.deepEqual(field(page, QUESTION).options, GROUPS);
  assert.deepEqual((await search('Job Board')).options, ['Indeed', 'LinkedIn Jobs', 'Glassdoor', 'Other']);
  assert.deepEqual(await holds(), []);
  const filled = await fill('Indeed');
  assert.deepEqual([filled.status, filled.holds], ['filled', ['Indeed']], JSON.stringify(filled));
});

test('a search that finds one option reports it without choosing it', async () => {
  const { search, holds } = await open('plain');
  assert.deepEqual((await search('Glassdoor')).options, ['Glassdoor']);
  assert.deepEqual(await holds(), []);
});

test('a search keeps the answer that was there', async () => {
  const { search, holds } = await open('answered');
  assert.deepEqual((await search('Indeed')).options, ['Indeed']);
  assert.deepEqual((await search('Glassdoor')).options, ['Glassdoor']);
  assert.deepEqual(await holds(), ['Glassdoor']);
});

test('a search that finds nothing lists the groups', async () => {
  for (const name of ['plain', 'silent', 'unchanged']) {
    const { search } = await open(name);
    assert.deepEqual((await search('Carrier pigeon')).options, GROUPS, name);
  }
});

test('an answer that is a group says what is inside it', async () => {
  for (const name of ['plain', 'slow-group']) {
    const { fill } = await open(name);
    const filled = await fill('Social Media');
    assert.deepEqual([filled.status, filled.options, filled.holds], ['no_match', ['Facebook', 'Instagram', 'LinkedIn', 'Other'], []], name);
  }
});

test('a group can hold an option with its own name', async () => {
  const { fill } = await open('plain');
  const filled = await fill('Employee Referral');
  assert.deepEqual([filled.status, filled.holds], ['filled', ['Employee Referral']], JSON.stringify(filled));
});

test('an answer beside the groups can be chosen', async () => {
  const { search, fill, holds } = await open('plain');
  assert.deepEqual((await search('Career Fair')).options, ['Career Fair']);
  assert.deepEqual(await holds(), []);
  assert.deepEqual((await fill('Career Fair')).holds, ['Career Fair']);
});

test('a near match is never kept in place of the answer', async () => {
  for (const [name, kept] of /** @type {[string, string[]][]} */ ([['plain', []], ['listed', []], ['answered', ['Glassdoor']], ['several', ['Glassdoor']]])) {
    const { fill } = await open(name);
    // Only "Facebook" contains this, and most of these pages then choose it by themselves.
    const filled = await fill('Face');
    assert.deepEqual([filled.status, filled.holds], ['no_match', kept], `${name} ${JSON.stringify(filled)}`);
    for (const group of GROUPS) assert.ok(filled.options.includes(group), name);
  }
});

test('one wrong answer among several changes nothing', async () => {
  const { fill } = await open('several');
  const wrong = await fill(['Indeed', 'Carrier pigeon']);
  assert.deepEqual([wrong.status, wrong.holds], ['no_match', ['Glassdoor']]);
  const right = await fill(['Indeed', 'Facebook']);
  assert.deepEqual([right.status, right.holds], ['filled', ['Indeed', 'Facebook']]);
});

test('an option in two groups is chosen from the group that was looked in', async () => {
  const first = await open('plain');
  const unclear = await first.fill('Other');
  assert.deepEqual([unclear.status, unclear.holds], ['no_match', []]);
  assert.match(unclear.message, /More than one/);
  await first.search('Social Media');
  assert.deepEqual((await first.fill('Other')).holds, ['Other']);
  const second = await open('plain');
  await second.search('Social Media');
  await second.search('Job Board');
  assert.match((await second.fill('Other')).message, /More than one/);
});

test('results can take a few seconds', async () => {
  for (const name of ['slow', 'slow-empty', 'slow-gone']) {
    const { search, fill } = await open(name);
    assert.deepEqual((await search('LinkedIn')).options, ['LinkedIn Jobs', 'LinkedIn'], name);
    assert.deepEqual((await fill('LinkedIn')).holds, ['LinkedIn'], name);
    assert.deepEqual((await fill('Glassdoor')).holds, ['Glassdoor'], name);
  }
});

test('the popup can be slow to open', async () => {
  const { page, search } = await open('slow-open');
  assert.deepEqual(field(page, QUESTION).options, GROUPS);
  assert.deepEqual((await search('Job Board')).options, ['Indeed', 'LinkedIn Jobs', 'Glassdoor', 'Other']);
});

test('a popup that stays open is closed, and its parts are not questions', async () => {
  for (const name of ['stays', 'boxes', 'points']) {
    const { page, search, fill, site } = await open(name);
    assert.deepEqual(page.fields.map((/** @type {any} */ { label }) => label), [QUESTION, 'First Name'], name);
    assert.deepEqual((await search('LinkedIn')).options, ['LinkedIn Jobs', 'LinkedIn'], name);
    assert.equal(await site.locator('#popup [role=listbox]').count(), 0, name);
    assert.deepEqual((await search('Job Board')).options, ['Indeed', 'LinkedIn Jobs', 'Glassdoor', 'Other'], name);
    assert.deepEqual((await fill('LinkedIn')).holds, ['LinkedIn'], name);
  }
});

test('a long list is read to the end, though only a few rows are on the page', async () => {
  const { page, search, fill } = await open('long');
  assert.deepEqual(field(page, QUESTION).options, [...cities, 'Far away']);
  assert.deepEqual((await search('Far away')).options, ['Moon', 'Mars']);
  assert.deepEqual((await search('City')).options, cities);
  assert.deepEqual((await fill('City 57')).holds, ['City 57']);
  assert.deepEqual((await fill('Mars')).holds, ['Mars']);
});

test('autofill resolves the saved referral group to a unique company website', async () => {
  await form.call('save_fact', { key: 'heard_about', question: QUESTION, value: 'Company career websites', source: 'applicant' });
  const { page } = await open('careers');
  const result = await form.call('autofill', { tab: page.tab });
  assert.deepEqual(result.results, []);
  assert.deepEqual([result.filled[0].value].flat(), ['Corporate Website']);
});

test('autofill finds employer websites inside referral groups', async () => {
  await form.call('save_fact', { key: 'heard_about', question: QUESTION, value: 'Company career websites', source: 'applicant' });
  for (const [name, expected] of [['littelfuse', 'Littelfuse Website'], ['ares', 'Ares Career Page']]) {
    const { page, holds } = await open(name);
    const reply = await form.call('autofill', { tab: page.tab });
    assert.deepEqual(await holds(), [expected], JSON.stringify(reply));
  }
});

const scrolls = (/** @type {any} */ site) => site.evaluate(() => /** @type {any} */ (window).scrolls);

test('a long list says how many options it has, whether or not Form read them all', async () => {
  for (const [name, total] of /** @type {[string, number | undefined][]} */ ([
    ['schools100', undefined], ['schools101', 101], ['schools250', 250], ['schools5000', 5000], ['unsized', 250],
  ])) {
    const { options, optionsTotal } = field((await open(name)).page, QUESTION);
    assert.deepEqual([options.length, options[99], optionsTotal], [100, 'School 100', total], name);
  }
});

test("only the start of a long list is read to show it, and all of it to choose from it", async () => {
  const { page, fill, site } = await open('schools250');
  const scrolls = () => site.evaluate(() => /** @type {any} */ (window).scrolls);
  // 100 options are 16 steps through 8 rows at a time, and all of them are 39.
  const opened = await scrolls();
  assert.ok(opened < 25, `${opened} scrolls to show it`);
  await site.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<label for="city">City</label><input id="city">');
    // Another list of the same length, starting with the same options.
    const { slice } = Array.prototype;
    Array.prototype.slice = function (...range) {
      return this.length === 250 ? slice.apply(this, range).map((text) => String(text).replace(/^School (\d{2,})$/, 'College $1')) : slice.apply(this, range);
    };
  });
  const city = field(await form.call('read_form', { tab: page.tab }), 'City').id;
  const typed = await form.call('fill_form', { tab: page.tab, answers: [{ field: city, value: 'Leeds' }] });
  assert.deepEqual([field(typed, QUESTION).options[8], field(typed, QUESTION).options[99]], ['School 9', 'College 100']);
  const before = await scrolls();
  const filled = await fill('College 20');
  assert.deepEqual([filled.status, filled.holds], ['filled', ['College 20']], JSON.stringify(filled));
  assert.ok(await scrolls() - before >= 39, 'chose without reading the whole list');
});

for (const name of Object.keys(pages).filter((page) => page.startsWith('twins'))) {
  test(`two options that say the same in a long list are never chosen between: ${name}`, async () => {
    const { fill } = await open(name);
    const filled = await fill('Trinity College');
    assert.deepEqual([filled.status, filled.holds], ['no_match', []], JSON.stringify(filled));
    assert.match(filled.message, /More than one/);
  });
}

for (const name of ['schools250', 'unsized', 'off', 'fetched', 'fetched-slowly', 'added', 'drawn-late', 'words-late']) {
  test(`an answer far down a long list is found: ${name}`, async () => {
    const { page, fill } = await open(name);
    const { options } = field(page, QUESTION);
    // Rows that the server never brought in time can be missing, but none is there twice or under another's name.
    assert.deepEqual(options, [...new Set(options)].sort((a, b) => Number(a.slice(7)) - Number(b.slice(7))));
    for (const school of ['School 240', 'School 3']) {
      const filled = await fill(school);
      assert.deepEqual([filled.status, filled.holds], ['filled', [school]], JSON.stringify(filled));
    }
  });
}
