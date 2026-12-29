/** Reading a page goes over all of it a set number of times, however many questions and buttons it has. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startForm } from './harness.js';

/** Half its questions are dropdowns, turned off so that Form doesn't open them. Nothing on it is an upload or a password. */
const page = (/** @type {number} */ count) => `<!doctype html><title>Apply</title><h1>Baker</h1><form>
  ${Array.from({ length: count }, (_, at) => `<p><label>Question ${at} <input></label></p>
    <p><span id="label${at}">Which team, ${at}?</span><button type="button" disabled aria-haspopup="listbox" aria-labelledby="label${at}"><span data-placeholder>Select</span></button></p>
    <p><button type="button">Next page ${at}</button></p>`).join('')}</form>`;
const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(page(Number(/\d+/.exec(request.url ?? '')?.[0] ?? 1)));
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

/** Opens a page and gives back a way to run code beside its page engine. @param {string} path */
async function engineOn(path) {
  await form.call('open_application', { url: url + path });
  const cdp = await form.browser.newCDPSession(form.page(path));
  /** @type {number[]} */
  const worlds = [];
  cdp.on('Runtime.executionContextCreated', ({ context }) => void (context.origin.startsWith('chrome-extension://') && worlds.push(context.id)));
  await cdp.send('Runtime.enable');
  return async (/** @type {string} */ code) => {
    for (const contextId of worlds) {
      const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
        contextId, awaitPromise: true, returnByValue: true, expression: `globalThis.__form && (async () => { ${code} })()`,
      });
      assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
      if (result.value !== undefined) return result.value;
    }
    return assert.fail('The page has no page engine.');
  };
}

/** Searches of the whole page, and times a form's own text was put together, in one read. */
const COUNT = `
  const counts = { searches: 0, texts: 0 };
  const search = document.querySelectorAll;
  document.querySelectorAll = (selector) => { counts.searches++; return search.call(document, selector); };
  const { get } = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText');
  Object.defineProperty(document.querySelector('form'), 'innerText', { configurable: true, get() { counts.texts++; return get.call(this); } });
  const { fields, buttons } = await __form.read();
  delete document.querySelectorAll;
  return { ...counts, fields: fields.length, buttons: buttons.length };`;

test('a longer form is not searched more often', async () => {
  const short = await (await engineOn('/3'))(COUNT);
  const long = await (await engineOn('/12'))(COUNT);
  assert.deepEqual([short.fields, short.buttons, long.fields, long.buttons], [6, 3, 24, 12]);
  assert.equal(long.searches, short.searches, 'searches of the whole page');
  // Each button still looks twice at what's written around it.
  assert.equal(long.texts - 2 * long.buttons, short.texts - 2 * short.buttons, 'times the text was put together');
});

test('whatever Form does to the page while it only looks, it goes by the page as it is then', async () => {
  const run = await engineOn('/1');
  await form.page('/1').evaluate(() => {
    // The page answers anything done to it at once, by renaming its first question.
    const [label, box] = [document.querySelector('label'), document.querySelector('input')];
    let count = 0;
    const rename = () => { /** @type {any} */ (label).firstChild.data = `Renamed ${++count} `; };
    for (const type of ['click', 'focus', 'blur', 'odd']) box?.addEventListener(type, rename);
    document.addEventListener('reset', (event) => { event.preventDefault(); rename(); });
  });
  const wrong = await run(`
    const [label, box] = [document.querySelector('label'), document.querySelector('input')];
    const now = () => __form.scan()[0].label;
    const acts = {
      click: () => box.click(), dispatch: () => box.dispatchEvent(new Event('odd')), focus: () => box.focus(), blur: () => box.blur(),
      text: () => __form.setText(box, 'x'), 'its own focus': () => __form.focus(box), 'its own blur': () => __form.blur(box), form: () => box.form.reset(),
      words: () => { label.firstChild.data = 'Written '; }, element: () => { label.insertAdjacentHTML('afterbegin', 'Added '); }, attribute: () => { box.setAttribute('aria-labelledby', 'label0'); },
    };
    const wrong = [];
    for (const [name, act] of Object.entries(acts)) __form.looking(() => {
      const before = now();
      if (__form.scan() !== __form.scan()) wrong.push(name + ': nothing was kept before it');
      act();
      const after = now();
      if (after === before) wrong.push(name + ': still says ' + before);
    });
    return wrong;`);
  assert.deepEqual(wrong, []);
  const values = await run(`
    const box = document.querySelector('input');
    box.type = 'email';
    box.value = '';
    return __form.looking(() => {
      const before = __form.scan()[0].error;
      box.value = 'not an address';
      return [before === undefined, Boolean(__form.scan()[0].error)];
    });`);
  assert.deepEqual(values, [true, true], 'an answer written straight into its box');
});

test('a look that turns out to wait keeps nothing, and a section that waits is still read', async () => {
  const run = await engineOn('/2');
  const said = await run(`
    const label = document.querySelector('label');
    const late = await __form.looking(async () => {
      const before = __form.scan()[0].label;
      await __form.sleep(1);
      label.firstChild.data = 'Changed meanwhile ';
      return [before, __form.scan()[0].label];
    });
    __form.sections.late = async () => { await __form.sleep(1); return [{ id: 'late' }]; };
    const { late: section } = await __form.read();
    delete __form.sections.late;
    return [...late, section[0].id];`);
  assert.deepEqual(said, ['Question 0', 'Changed meanwhile', 'late']);
});

test('the page never sees that Form watches what it does', async () => {
  await engineOn('/3');
  const natives = await form.page('/3').evaluate(() => [HTMLElement.prototype.click, EventTarget.prototype.dispatchEvent, Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set]
    .every((part) => /\[native code\]/.test(String(part))));
  assert.equal(natives, true);
});
