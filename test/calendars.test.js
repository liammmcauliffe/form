/** Dates far away in a calendar that has only arrows, which Form reads again after every month. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

/** Opens on December 2026. `wait` is how long a month takes to change, ignoring every press meanwhile, and after `stop` presses it does nothing. */
const calendarPage = (/** @type {number} */ wait, /** @type {number} */ stop) => `<!doctype html><meta charset=utf-8><title>Apply</title>
  <form><label for=start>Start date</label><div><input id=start readonly placeholder="MM/DD/YYYY"></div></form><div id=pop></div><button type=button>Continue</button><script>
  const month = new Date(2026, 11, 1); let moving = false; window.presses = 0; window.ignored = 0;
  const draw = () => {
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    pop.innerHTML = '<div class=calendar><div><button type=button aria-label="Previous month">‹</button><span>' + month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) + '</span><button type=button aria-label="Next month">›</button></div><table><tr>' +
      Array.from({ length: last }, (_, index) => '<td><button type=button class=day>' + (index + 1) + '</button></td>' + (index % 7 === 6 ? '</tr><tr>' : '')).join('') + '</tr></table></div>';
    const go = (by) => () => {
      if (moving || presses >= ${stop}) return void ignored++;
      presses++;
      const change = () => { moving = false; month.setMonth(month.getMonth() + by); draw(); };
      if (!${wait}) return change();
      moving = true;
      setTimeout(change, ${wait});
    };
    const [back, forward] = pop.querySelectorAll('[aria-label]');
    back.onclick = go(-1); forward.onclick = go(1);
    for (const day of pop.querySelectorAll('.day')) day.onclick = () => { start.value = month.getFullYear() + '-' + (month.getMonth() + 1) + '-' + day.textContent; pop.innerHTML = ''; };
  };
  start.onclick = () => { if (!pop.innerHTML) draw(); };</script>`;

const server = createServer((request, response) => {
  const { searchParams } = new URL(request.url ?? '/', 'http://localhost');
  response.setHeader('content-type', 'text/html');
  response.end(calendarPage(Number(searchParams.get('wait') ?? 0), Number(searchParams.get('stop') ?? 1000)));
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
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

/** Chooses a date on a page of its own, and says how that went for Form and for the site. @param {string} path @param {string} date @param {(tab: number) => Promise<unknown>} [first] */
const choose = async (path, date, first) => {
  const page = await form.call('open_application', { url: url + path });
  await first?.(page.tab);
  const { results: [result] } = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'Start date').id, value: date }] });
  const held = await form.page(path).evaluate(() => ({ value: /** @type {any} */ (document.getElementById('start')).value, presses: /** @type {any} */ (window).presses, ignored: /** @type {any} */ (window).ignored }));
  return { tab: page.tab, status: result.status, message: result.message, ...held };
};

test('a month further away costs few measurements of the page', async () => {
  const worker = form.browser.serviceWorkers()[0] ?? await form.browser.waitForEvent('serviceworker');
  /** Starts counting in Form's own world on the page, or says how many there were. @param {number} tab @param {boolean} isStart */
  const counted = (tab, isStart) => worker.evaluate(async ({ tab, isStart }) => (await chrome.scripting.executeScript({ target: { tabId: tab }, args: [isStart], func: (isStart) => {
    const world = /** @type {any} */ (globalThis);
    if (!isStart) return world.measured;
    const measure = Element.prototype.getBoundingClientRect;
    world.measured = 0;
    Element.prototype.getBoundingClientRect = function () { world.measured++; return measure.call(this); };
  } }))[0].result, { tab, isStart });
  const measured = async (/** @type {string} */ path, /** @type {string} */ date, /** @type {number} */ months) => {
    const chosen = await choose(path, date, (tab) => counted(tab, true));
    assert.deepEqual([chosen.status, chosen.presses, chosen.ignored], ['filled', months, 0], JSON.stringify(chosen));
    return counted(chosen.tab, false);
  };
  const [near, far] = [await measured('/near', '2026-10-15', 2), await measured('/far', '2025-10-15', 14)];
  const each = Math.round((far - near) / 12);
  // The page has to be measured to know what can be seen, but not everything around it, several times over.
  assert.ok(each > 0 && each < 1500, `each month took ${each} measurements`);
});

test('a calendar that takes a while to change is waited for at every month, both ways', async () => {
  for (const [path, date, value] of [['/slow-back?wait=200', '2026-06-15', '2026-6-15'], ['/slow-forward?wait=200', '2027-06-15', '2027-6-15']]) {
    const chosen = await choose(path, date);
    assert.deepEqual([chosen.status, chosen.value, chosen.presses, chosen.ignored], ['filled', value, 6, 0], JSON.stringify(chosen));
  }
});

test('a calendar that stops changing is given up on, and no other date is chosen', async () => {
  const chosen = await choose('/stops?stop=3', '2026-06-15');
  assert.deepEqual([chosen.status, chosen.message, chosen.value, chosen.presses, chosen.ignored], ['rejected', "The calendar doesn't go to 2026-06.", '', 3, 1], JSON.stringify(chosen));
});
