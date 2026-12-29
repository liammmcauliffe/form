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

test('nothing can wait or touch the page while Form goes by what it has already found', async () => {
  const run = await engineOn('/1');
  const refused = await run(`
    const box = document.querySelector('input');
    const tries = {
      wait: async () => {}, sleep: () => void __form.sleep(1), press: () => __form.press(box), type: () => __form.type(box, 'x'),
      text: () => __form.setText(box, 'x'), key: () => __form.key(box, 'Escape'), blur: () => __form.blur(box),
      inside: () => __form.looking(async () => {}),
    };
    return Object.entries(tries).filter(([, work]) => { try { __form.looking(work); return false; } catch { return true; } }).map(([name]) => name);`);
  assert.deepEqual(refused, ['wait', 'sleep', 'press', 'type', 'text', 'key', 'blur', 'inside']);
  const labels = await run(`
    const seen = () => __form.questions().map(({ label }) => label);
    const [before, box] = [seen(), document.querySelector('label')];
    box.firstChild.data = 'A new question ';
    return [before[0], seen()[0], box.querySelector('input').value];`);
  assert.deepEqual(labels, ['Question 0', 'A new question', ''], 'and nothing found is kept afterwards');
});
