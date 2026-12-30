import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { field, startForm } from './harness.js';

/**
 * Pages in view that a script keeps moving. `decor` has moved since the page opened, and stands for
 * a background. `spinner()` is what the page itself shows while it works: nothing about it says so.
 */
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(`<!doctype html><title>Apply</title><style>.x9 { width: 20px; height: 20px; border: 2px solid } .k3 { position: fixed; inset: 0; background: white } .off { display: none }</style>
    <div style="position: relative; height: 60px"><i id="decor" style="position: absolute">~</i><svg width="60" height="20"><path d="M0 0h9"/></svg></div>
    <form><label>First name <input id="name"></label><div id="more"></div><button type="button" id="next">Next</button></form>
    <div id="layer" class="k3 off"><i id="always" class="x9"></i></div>
    <script>
      const $ = (selector) => document.querySelector(selector);
      const turn = (element) => setInterval(() => { element.style.transform = 'rotate(' + performance.now() / 5 + 'deg)'; }, 40);
      const kind = location.pathname.slice(1);
      const spinner = (host) => {
        const element = document.createElement('i');
        element.className = 'x9';
        host.append(element);
        turn(element);
        return element;
      };
      const ask = (label) => { $('form').innerHTML = '<label>' + label + ' <input></label><button type="submit">Submit application</button>'; };
      if (kind === 'opening') {
        $('form').innerHTML = '';
        spinner($('form'));
        setTimeout(() => ask('City'), 5000);
      } else {
        turn($('#decor'));
        setInterval(() => $('path').setAttribute('d', 'M' + performance.now() / 20 % 50 + ' 0h9'), 40);
      }
      if (kind === 'inline') spinner($('#more'));
      if (kind === 'status') {
        const status = document.createElement('div');
        status.setAttribute('role', 'progressbar');
        status.textContent = 'Please wait';
        document.body.append(status);
      }
      if (kind === 'wipe') $('#name').onchange = () => setTimeout(() => { $('#name').value = ''; }, 3000);
      if (kind === 'layer') turn($('#always'));
      if (kind === 'answer') $('#name').onchange = () => {
        const element = spinner($('#more'));
        setTimeout(() => { element.outerHTML = '<label>Middle name <input></label>'; }, 4000);
      };
      if (kind === 'late-answer') $('#name').onchange = () => setTimeout(() => { $('#more').innerHTML = '<label>Middle name <input></label>'; }, 700);
      $('#next').onclick = () => {
        if (kind === 'layer') {
          $('#layer').classList.remove('off');
          setTimeout(() => { ask('City'); $('#layer').classList.add('off'); }, 5000);
        } else if (kind === 'press') {
          spinner($('form'));
          setTimeout(() => ask('City'), 5000);
        } else ask('City');
      };
    </script>`);
});
/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
let url = '';
/** The pages the tests use, opened together so that their decorations have to be waited for only once. @type {Record<string, any>} */
const pages = {};
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  url = `http://localhost:${/** @type {any} */ (server.address()).port}`;
  form = await startForm();
  await Promise.all(['decorated', 'press', 'layer', 'answer', 'late-answer', 'inline', 'status', 'wipe'].map(async (kind) => { pages[kind] = await form.call('open_application', { url: `${url}/${kind}` }); }));
  // Long enough for a decoration to be known as one.
  await new Promise((resolve) => setTimeout(resolve, 10_000));
});
after(async () => {
  await form?.close();
  server.closeAllConnections();
  server.close();
});

const labels = (/** @type {any} */ page) => page.fields.map((/** @type {any} */ { label }) => label);
const next = (/** @type {any} */ page) => page.buttons.find((/** @type {any} */ { label }) => label === 'Next').id;
/** Form gives up on a page that never stops after 8 seconds, so anything well under that wasn't waited out. @param {string} name @param {any} args */
const callQuickly = async (name, args) => {
  const started = performance.now();
  const result = await form.call(name, args);
  const took = performance.now() - started;
  assert.ok(took < 5000, `${name} took ${Math.round(took)} ms`);
  return result;
};

// Each has a page of its own and spends its time waiting, so they run at the same time.
describe('a page that a script keeps moving', { concurrency: true }, () => {
  test('a reread skips decoration but the check before a press still waits', async () => {
    const page = pages.decorated;
    assert.deepEqual(labels(await callQuickly('read_form', { tab: page.tab })), ['First name']);
    const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'First name').id, value: 'Ada' }] });
    assert.equal(filled.results[0].status, 'filled');
    // A pre-press read also counts earlier quiet time, but must still catch a late change.
    await form.page('/decorated').evaluate(() => {
      setTimeout(() => document.querySelector('#next')?.setAttribute('disabled', ''), 2500);
    });
    assert.equal((await form.call('press_button', { tab: page.tab, button: next(page) })).status, 'disabled');
  });

  for (const kind of ['inline', 'status']) {
    test(`a reread waits for a delayed question with a long-running ${kind} indicator`, async () => {
      const page = pages[kind];
      await form.page('/' + kind).evaluate(() => {
        setTimeout(() => { document.querySelector('#more')?.insertAdjacentHTML('beforeend', '<label>City <input></label>'); }, 2500);
      });
      assert.deepEqual(labels(await form.call('read_form', { tab: page.tab })), ['First name', 'City']);
    });
  }

  test('a decorated page can silently clear an answer several seconds later', async () => {
    const page = pages.wipe;
    const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'First name').id, value: 'Ada' }] });
    assert.equal(filled.results[0].status, 'empty');
  });

  test('a page that shows a spinner before its questions is waited for', async () => {
    assert.deepEqual(labels(await form.call('open_application', { url: `${url}/opening` })), ['City']);
  });

  test('a spinner that a press sets off is waited for, beside a decoration', async () => {
    const page = pages.press;
    assert.deepEqual(labels((await form.call('press_button', { tab: page.tab, button: next(page) })).form), ['City']);
  });

  test('a spinner that was turning out of sight all along is waited for once a press shows it', async () => {
    const page = pages.layer;
    assert.deepEqual(labels((await form.call('press_button', { tab: page.tab, button: next(page) })).form), ['City']);
  });

  for (const [kind, name] of [['answer', 'a spinner that an answer sets off is waited for, beside a decoration'], ['late-answer', 'a question that takes a moment to follow an answer is waited for, beside a decoration']]) {
    test(name, async () => {
      const page = pages[kind];
      const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: field(page, 'First name').id, value: 'Ada' }] });
      assert.deepEqual(labels(filled.form), ['First name', 'Middle name']);
    });
  }
});
