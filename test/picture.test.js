/** The picture of a CAPTCHA on a phone: that it arrives, that it's right, and that a press lands where the person saw it. */
import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { WebSocket, WebSocketServer } from 'ws';
import { pollEvery, startForm } from './harness.js';
import { test } from './parts.js';
import { startRelay } from './practice/relay.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = /** @type {Record<string, string>} */ ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.png': 'image/png' });
/** The smallest limit tested. 64 KB is the one relay programs come with. */
const MOST_BYTES = 32_768;

/** A way to the relay that refuses big messages, as public relays do, and can lose some or be cut. @param {string} target */
async function startDoor(target) {
  const door = { url: '', most: MOST_BYTES, refused: 0, bytes: 0, loses: (/** @type {number} */ _size) => false, cut: () => server.clients.forEach((socket) => socket.terminate()), close: () => {} };
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  server.on('connection', (socket) => {
    const relay = new WebSocket(target);
    /** @type {string[]} */
    const early = [];
    relay.on('open', () => early.splice(0).forEach((text) => relay.send(text)));
    relay.on('message', (data) => socket.send(String(data)));
    relay.on('error', () => {});
    relay.on('close', () => socket.terminate());
    socket.on('close', () => relay.close());
    socket.on('message', (data) => {
      const text = String(data);
      door.bytes += text.length;
      if (text.length > door.most) {
        door.refused++;
        socket.send(JSON.stringify(['OK', JSON.parse(text)[1].id, false, 'invalid: event too large']));
      } else if (door.loses(text.length)) return;
      else if (relay.readyState === WebSocket.OPEN) relay.send(text);
      else early.push(text);
    });
  });
  await new Promise((resolve) => server.once('listening', () => resolve(undefined)));
  door.url = `ws://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  door.close = () => {
    door.cut();
    server.close();
  };
  return door;
}

/** Where the check was really pressed. @type {string[]} */
const presses = [];
/** A challenge with nine detailed pictures, like the real ones. A press marks a tile. `kind`: still, or blink for a caret. */
const challenge = (/** @type {string} */ kind) => `<!doctype html><body style="margin:0;background:#fff"><canvas id="c" width="800" height="1160" style="display:block;width:400px;height:580px"></canvas><script>
  const g = c.getContext('2d'); let seed = 7;
  const noise = g.createImageData(800, 1160);
  for (let y = 0, i = 0; y < 1160; y++) for (let x = 0; x < 800; x++, i += 4) { seed = seed * 16807 % 2147483647; const v = seed % 34 + 60 * Math.sin(x / 31) + 60 * Math.cos(y / 23); noise.data[i] = v; noise.data[i + 1] = v / 2 + 60; noise.data[i + 2] = 200 - v / 2; noise.data[i + 3] = 255; }
  g.putImageData(noise, 0, 0);
  let on = false;
  ${kind === 'blink' ? "setInterval(() => { on = !on; g.fillStyle = on ? '#000' : '#fff'; g.fillRect(40, 20, 4, 48); }, 500);" : ''}
  onpointerdown = (event) => {
    fetch('/pressed?${kind},' + Math.round(event.clientX) + ',' + Math.round(event.clientY));
    g.fillStyle = '#f0f'; g.fillRect(Math.floor(event.clientX / 100) * 200, Math.floor(event.clientY / 100) * 200, 200, 200);
  };
</script>`;
const application = (/** @type {string} */ kind, /** @type {number} */ port) => `<!doctype html><meta charset="utf-8"><title>${kind} at Practice Co</title><h1>${kind}</h1><div id="above"></div>
  <form><label>First Name <input name="first"></label><div class="h-captcha"><iframe title="hCaptcha challenge" style="width:400px;height:580px;border:0" src="http://127.0.0.1:${port}/captcha/v1/0a/static/hcaptcha.html?${kind}#frame=challenge"></iframe><textarea name="h-captcha-response" style="display:none"></textarea>${kind === 'paired' ? '<iframe title="hCaptcha widget" style="position:absolute;left:600px;width:80px;height:40px" src="/blank"></iframe>' : ''}</div><button>Submit application</button></form><div style="height:2000px"></div>`;

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startRelay>>} */
let relay;
/** @type {Awaited<ReturnType<typeof startDoor>>[]} */
let doors;
/** @type {import('playwright').Browser} */
let phones;
/** @type {import('node:http').Server} */
let server;
let url = '';
before(async () => {
  relay = await startRelay();
  doors = [await startDoor(relay.url), await startDoor(relay.url)];
  server = createServer((request, response) => {
    const { pathname, search } = new URL(request.url ?? '/', 'http://localhost');
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    if (/^\/(live|vendor|extension)\b/.test(pathname)) {
      const path = join(root, pathname.startsWith('/extension') ? '' : 'site', pathname === '/live/' ? 'live/index.html' : pathname);
      response.setHeader('content-type', TYPES[extname(path)] ?? 'text/plain');
      try { response.end(readFileSync(path)); } catch { response.writeHead(404).end(); }
      return;
    }
    if (pathname === '/pressed') presses.push(search.slice(1));
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(pathname.startsWith('/captcha/') ? challenge(search.slice(1)) : pathname === '/blank' ? '<!doctype html>' : application(pathname.split('/')[1], port));
  });
  await new Promise((resolve) => server.listen(0, () => resolve(undefined)));
  url = `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  form = await startForm({ env: { FORM_RELAYS: doors.map((door) => door.url).join(), FORM_LIVE_SITE: `${url}/live/` }, chromeArgs: ['--force-device-scale-factor=2'] });
  phones = await chromium.launch({ channel: 'chromium', headless: !process.env.HEADED });
});
after(async () => {
  await form?.close();
  await phones?.close();
  doors?.forEach((door) => door.close());
  await relay?.close();
  server?.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const until = pollEvery(50, 20_000);
const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One phone for each way. Form lets in six devices, and a page that was closed counts for 45 s. @type {Map<string, Promise<import('playwright').Page>>} */
const opened = new Map();
/** @param {string} link @param {string} way '' for straight, or '&relayed' */
function phone(link, way) {
  const open = async () => {
    const page = await phones.newPage({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
    await page.goto(link.replace('#', `?relays=${encodeURIComponent(doors.map((door) => door.url).join())}${way}#`));
    return page;
  };
  if (!opened.has(way)) opened.set(way, open());
  return /** @type {Promise<import('playwright').Page>} */ (opened.get(way));
}

let checks = 0;
/** Sets a check aside, and waits until the phone shows it. @param {string} kind @param {string[]} ways */
async function show(kind, ...ways) {
  for (const { id } of (await form.call('list_handoffs')).handoffs) await form.call('finish_handoff', { id });
  const job = `Job ${++checks}`;
  const { tab } = await form.call('open_application', { url: `${url}/${kind}/${checks}` });
  const { phoneLink } = await form.call('set_aside', { tab, reason: 'captcha', job, employer: 'Practice Co', note: 'Needs you' });
  const pages = await Promise.all(ways.map((way) => phone(phoneLink, way)));
  for (const page of pages) {
    await page.getByRole('heading', { name: job, exact: true }).waitFor({ timeout: 20_000 });
    await page.locator('.picture').waitFor({ timeout: 20_000 });
    }
  return { pages, page: pages[0], computer: form.page(`/${kind}/${checks}`) };
}
/** Taps a point of the check, in its own pixels. @param {import('playwright').Page} page @param {number} x @param {number} y */
async function tap(page, x, y) {
  const box = /** @type {{x: number, y: number, width: number, height: number}} */ (await page.locator('.picture').boundingBox());
  await page.touchscreen.tap(box.x + ((x + 6) / 412) * box.width, box.y + ((y + 6) / 592) * box.height);
}
/** Whether the phone shows the mark of a press there. @param {import('playwright').Page} page @param {number} x @param {number} y */
const isMarked = (page, x, y) => page.locator('.picture').evaluate((element, [x, y]) => {
  const picture = /** @type {HTMLCanvasElement} */ (element);
  const dot = /** @type {CanvasRenderingContext2D} */ (/** @type {unknown} */ (new OffscreenCanvas(1, 1).getContext('2d')));
  dot.drawImage(picture, -(x + 6) / 412 * picture.width, -(y + 6) / 592 * picture.height, picture.width, picture.height);
  const [red, green, blue] = dot.getImageData(0, 0, 1, 1).data;
  return red > 200 && green < 90 && blue > 200;
}, [x, y]);
const pressed = (/** @type {string} */ kind) => presses.filter((press) => press.startsWith(kind)).map((press) => press.split(',').slice(1).map(Number));

for (const [way, extra] of [['straight', ''], ['through the relays only', '&relayed']]) {
  test(`a big picture reaches the phone though relays refuse big messages, and a press lands where it was made: ${way}`, async () => {
    const [refused, before] = [doors.reduce((sum, door) => sum + door.refused, 0), pressed('still').length];
    const { page } = await show('still', extra);
      await tap(page, 150, 250);
    assert.ok(await until(() => isMarked(page, 150, 250)), 'the phone shows what the press did');
    const now = pressed('still').slice(before);
    assert.equal(now.length, 1);
    assert.ok(Math.abs(now[0][0] - 150) < 4 && Math.abs(now[0][1] - 250) < 4, `pressed at ${now}`);
    assert.equal(doors.reduce((sum, door) => sum + door.refused, 0), refused, 'nothing was refused');
  });
}

test('only the part that changed is sent', async () => {
  const { page } = await show('blink', '&relayed');
  await sleep(2000);
  const before = doors.map((door) => door.bytes);
  const shades = new Set();
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    shades.add(await page.locator('.picture').evaluate((element) => {
      const canvas = /** @type {HTMLCanvasElement} */ (element);
      return canvas.getContext('2d')?.getImageData(27 / 412 * canvas.width, 23 / 592 * canvas.height, 1, 1).data[0];
    }));
  }
  assert.ok(shades.size > 1, 'the caret blinked on the phone');
  const bytes = doors.map((door, i) => door.bytes - before[i]);
  assert.ok(bytes.some((size) => size > 0) && bytes.every((size) => size < 60_000), `${bytes} bytes`);
});

test('the phone asks again if the request for a picture was lost', async () => {
  const { page, computer } = await show('still', '&relayed');
  await sleep(500);
  // Ask afresh, but neither relay gets the request. The computer still sends
  // pictures for the previous view, which mustn't cancel the retry.
  for (const door of doors) door.loses = () => true;
  try {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await sleep(500);
  } finally {
    for (const door of doors) door.loses = () => false;
  }
  await computer.frames().at(-1)?.evaluate(() => {
    const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector('canvas'));
    const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    context.fillStyle = '#f0f';
    context.fillRect(0, 0, 200, 200);
  });
  assert.ok(await until(() => isMarked(page, 50, 50), 25_000));
});

test('a picture whose pieces were lost comes again, whole', async () => {
  const { page } = await show('still', '&relayed');
  await sleep(500);
  let lost = 0;
  // Heartbeats and presses are smaller than this.
  for (const door of doors) door.loses = (size) => size > 1200 && lost++ < 2;
  await tap(page, 50, 50);
  assert.ok(await until(() => isMarked(page, 50, 50)));
  assert.ok(lost >= 2);
  for (const door of doors) door.loses = () => false;
});

test('a connection cut in the middle of a picture ends with the whole new one', async () => {
  const { page, computer } = await show('still', '&relayed');
  await sleep(500);
  let pieces = 0;
  // The first piece of the new picture gets through, and then both relays hang up.
  for (const door of doors) door.loses = (size) => size > 1200 && ++pieces > 1 && (doors.forEach((other) => other.cut()), true);
  await computer.frames().at(-1)?.evaluate(() => {
    const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector('canvas'));
    const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    context.filter = 'invert(1)';
    context.drawImage(canvas, 0, 0);
    context.filter = 'none';
    context.fillStyle = '#f0f';
    for (const [x, y] of [[0, 0], [600, 400], [0, 960]]) context.fillRect(x, y, 200, 200);
  });
  assert.ok(await until(() => pieces > 1));
  for (const door of doors) door.loses = () => false;
  assert.ok(await until(async () => (await isMarked(page, 50, 50)) && (await isMarked(page, 350, 250)) && isMarked(page, 50, 530), 40_000));
  await tap(page, 250, 50);
  assert.ok(await until(() => isMarked(page, 250, 50)));
});

test('two phones see the same check, and a press on one shows on both', async () => {
  const { pages } = await show('still', '&relayed', '');
  const [page, other] = pages;
  await tap(page, 350, 50);
  await tap(other, 50, 450);
  for (const one of [page, other]) assert.ok(await until(async () => (await isMarked(one, 350, 50)) && isMarked(one, 50, 450)));
});

test('a press still lands in the right place when the page moved since the picture', async () => {
  const { page, computer } = await show('still', '');
  const count = pressed('still').length;
  for (const [index, height] of [180, 0, 90].entries()) {
    await computer.evaluate((height) => void (/** @type {HTMLElement} */ (document.querySelector('#above')).style.height = `${height}px`), height);
    await tap(page, 150, 50 + index * 100);
    assert.ok(await until(() => pressed('still').length === count + index + 1));
    const [x, y] = pressed('still').at(-1) ?? [];
    assert.ok(Math.abs(x - 150) < 4 && Math.abs(y - 50 - index * 100) < 4, `pressed at ${x},${y}`);
  }
});

test('every press lands where it was made, also while a picture is being taken', async () => {
  const { page } = await show('blink', '');
  const count = pressed('blink').length;
  const wrong = [];
  for (let index = 0; index < 24; index++) {
    const [x, y] = [50 + (index % 4) * 100, 50 + (index % 5) * 100];
    await tap(page, x, y);
    assert.ok(await until(() => pressed('blink').length === count + index + 1));
    const at = pressed('blink').at(-1) ?? [];
    if (Math.abs(at[0] - x) > 4 || Math.abs(at[1] - y) > 4) wrong.push(`${at} instead of ${x},${y}`);
    // At another moment after the press each time, as Form takes a picture just after one.
    await sleep(40 + index * 5);
  }
  assert.deepEqual(wrong, []);
});

test('a drag stays under the finger while pictures are taken', async () => {
  const { page, computer } = await show('blink', '');
  const frame = computer.frames().at(-1);
  await frame?.evaluate(() => {
    const path = /** @type {any} */ (window).path = /** @type {[number, number, string][]} */ ([]);
    for (const name of ['pointerdown', 'pointermove', 'pointerup']) {
      addEventListener(name, (event) => /** @type {PointerEvent} */ (event).buttons + Number(name === 'pointerup') && path.push([/** @type {PointerEvent} */ (event).clientX, /** @type {PointerEvent} */ (event).clientY, name]), true);
    }
  });
  const box = /** @type {{x: number, y: number, width: number, height: number}} */ (await page.locator('.picture').boundingBox());
  const finger = await page.context().newCDPSession(page);
  const at = (/** @type {number} */ x) => [{ x: box.x + ((x + 6) / 412) * box.width, y: box.y + (306 / 592) * box.height }];
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(50) });
  for (let x = 55; x <= 350; x += 5) {
    await sleep(25);
    await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x) });
  }
  await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  /** @type {[number, number, string][]} */
  const path = await until(async () => {
    const now = await frame?.evaluate(() => /** @type {any} */ (window).path);
    return now.at(-1)?.[2] === 'pointerup' && now.at(-1)[0] > 335 && now;
  });
  assert.ok(path && path.length > 10, `${path?.length} moves`);
  assert.equal(path[0][2], 'pointerdown');
  assert.ok(Math.abs(path[0][0] - 50) < 5 && Math.abs(path[path.length - 1][0] - 350) < 5);
  assert.deepEqual(path.filter(([x, y], index) => Math.abs(y - 300) > 4 || x < (path[index - 1]?.[0] ?? 0) - 4), []);
});

test('a press meant for a check that another one replaced goes nowhere', async () => {
  const { page, computer } = await show('still', '&relayed');
  await sleep(500);
  const count = presses.length;
  // The phone keeps the old picture meanwhile.
  for (const door of doors) door.loses = (size) => size > 1200;
  await computer.evaluate(() => {
    const old = /** @type {HTMLIFrameElement} */ (document.querySelector('iframe'));
    const next = /** @type {HTMLIFrameElement} */ (old.cloneNode());
    next.src = next.src.replace('?still', '?blink');
    old.replaceWith(next);
  });
  await sleep(1000);
  await tap(page, 150, 250);
  await sleep(1000);
  assert.equal(presses.length, count);
  for (const door of doors) door.loses = () => false;
  // Once the new one is there, it can be pressed.
  assert.ok(await until(async () => {
    await tap(page, 150, 250);
    await sleep(1000);
    return presses.length > count;
  }, 40_000));
  assert.match(presses[count], /^blink/);
});

test('an identical replacement under the same widget needs a fresh picture before a press', async () => {
  const { page, computer } = await show('paired', '&relayed');
  await sleep(500);
  const count = pressed('paired').length;
  for (const door of doors) door.loses = (size) => size > 1200;
  try {
    await computer.evaluate(async () => {
      const old = /** @type {HTMLIFrameElement} */ (document.querySelector('iframe'));
      const next = /** @type {HTMLIFrameElement} */ (old.cloneNode());
      await new Promise((resolve) => {
        next.onload = resolve;
        old.replaceWith(next);
      });
    });
    await tap(page, 150, 250);
    await sleep(1000);
    assert.equal(pressed('paired').length, count);
  } finally {
    for (const door of doors) door.loses = () => false;
  }
  assert.ok(await until(async () => {
    await tap(page, 150, 250);
    await sleep(1000);
    return pressed('paired').length > count;
  }, 40_000));
});

test('unfinished retries stay bounded and an old picture cannot replace a reopened view', async () => {
  const page = await phones.newPage();
  await page.goto(`${url}/blank`);
  const result = await page.evaluate(async () => {
    const path = '/extension/live/picture-shown.js';
    const { ShownPicture } = /** @type {typeof import('../extension/live/picture-shown.js')} */ (await import(path));
    const canvas = document.createElement('canvas');
    const data = canvas.toDataURL('image/webp').split(',')[1];
    const old = new ShownPicture(canvas).ask();
    const shown = new ShownPicture(canvas);
    const reopened = shown.ask();
    const late = shown.add({ data });
    const view = shown.ask();
    const legacy = await shown.add({ data });
    const piece = { view, base: 0, size: { width: 2, height: 1 }, pieces: 2, piece: 0, parts: [{ data, x: 0, y: 0, width: 1, height: 1 }] };
    for (let number = 1; number <= 100; number++) await shown.add({ ...piece, number });
    const kept = [...shown.coming.keys()];
    const complete = await shown.add({ ...piece, number: 99, piece: 1, parts: [{ ...piece.parts[0], x: 1 }] });
    return { distinct: old !== reopened, late: await late, legacy, kept, complete, overwritten: await shown.add({ data }) };
  });
  await page.close();
  assert.deepEqual(result, { distinct: true, late: false, legacy: true, kept: [99, 100], complete: true, overwritten: false });
});

test('whatever gets lost, late, doubled or out of order, the phone never shows a mix of two pictures', async () => {
  const page = await phones.newPage();
  await page.goto(`${url}/blank`);
  const result = await page.evaluate(async () => {
    // Everything here runs four times as fast, the sender's waits too.
    const [later, now] = [window.setTimeout.bind(window), Date.now.bind(Date)];
    const start = now();
    /** @type {any} */ (window).setTimeout = (/** @type {() => void} */ work, /** @type {number} */ ms) => later(work, ms / 4);
    Date.now = () => start + (now() - start) * 4;
    const from = (/** @type {string} */ name) => import(`/extension/live/${name}.js`);
    const { PictureSender } = /** @type {typeof import('../extension/live/picture-sender.js')} */ (await from('picture-sender'));
    const { ShownPicture } = /** @type {typeof import('../extension/live/picture-shown.js')} */ (await from('picture-shown'));
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

    const TILE = 80;
    const check = new OffscreenCanvas(400, 560);
    const context = /** @type {OffscreenCanvasRenderingContext2D} */ (check.getContext('2d'));
    /** What each picture shows, by its data. @type {Map<string, {width: number, colours: number[][]}>} */
    const made = new Map();
    /** @type {number[][]} */
    let colours = [];
    const colour = () => [0, 1, 2].map(() => Math.floor(random() * 5) * 60);
    async function picture() {
      if (random() < 0.08) check.width = 720 - check.width; // It grew, or shrank back.
      if (random() < 0.1 || check.width / TILE * 7 !== colours.length) colours = Array.from({ length: check.width / TILE * 7 }, colour);
      for (let count = random() * 4; count > 0; count--) colours[Math.floor(random() * colours.length)] = colour();
      const across = check.width / TILE;
      colours.forEach(([red, green, blue], at) => {
        context.fillStyle = `rgb(${red},${green},${blue})`;
        context.fillRect((at % across) * TILE, Math.floor(at / across) * TILE, TILE, TILE);
      });
      const bytes = new Uint8Array(await (await check.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
      const data = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
      made.set(data, { width: check.width, colours: colours.map((one) => [...one]) });
      return { type: 'picture', id: 'one', check: 'a', text: false, width: check.width, height: 560, data };
    }

    const canvas = document.createElement('canvas');
    const shown = new ShownPicture(canvas);
    let trouble = 0.3;
    /** @type {string[]} */
    const wrong = [];
    let pictures = 0;
    /** Loses, doubles and delays. @param {(message: any) => void} hear */
    const line = (hear) => (/** @type {any} */ message) => {
      const text = JSON.stringify(message);
      for (let copies = random() < trouble ? 0 : random() < trouble ? 2 : 1; copies > 0; copies--) setTimeout(() => hear(JSON.parse(text)), 20 + random() * 600 * trouble);
    };
    const isRight = (/** @type {string} */ sent) => {
      const { width, colours } = made.get(sent) ?? { width: 0, colours: [] };
      if (canvas.width !== width) return `${canvas.width} wide, not ${width}`;
      const dots = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')).getImageData(0, 0, canvas.width, canvas.height).data;
      for (const [at, want] of colours.entries()) {
        const x = (at % (width / TILE)) * TILE + TILE / 2, y = Math.floor(at / (width / TILE)) * TILE + TILE / 2;
        const got = dots.slice((y * width + x) * 4, (y * width + x) * 4 + 3);
        if (want.some((value, index) => Math.abs(value - got[index]) > 25)) return `tile ${at} is ${got}, not ${want}`;
      }
      return '';
    };
    const toComputer = line((message) => sender.hear(message));
    const expected = new Map();
    const deliver = line(async (message) => {
      if (!(await shown.add(message))) return;
      pictures++;
      const problem = isRight(expected.get(`${shown.view}:${shown.number}`));
      if (problem) wrong.push(`${shown.number}: ${problem}`);
      toComputer({ type: 'seen', view: shown.view, number: shown.number });
    });
    const sender = new PictureSender({
      isDirect: () => true,
      send: (message) => {
        const frame = sender.going.find(({ number }) => number === message.number)?.frame;
        if (frame) expected.set(`${message.view}:${message.number}`, frame.message.data);
        deliver(message);
      },
    });
    const ask = () => sender.hear({ type: 'watch', id: 'one', parts: shown.ask() });
    ask();
    for (let step = 0; step < 220; step++) {
      sender.show(await picture());
      if (random() < 0.3) toComputer({ type: 'pointer', phase: 'up', view: shown.view, number: shown.number });
      if (random() < 0.03) ask();
      await new Promise((resolve) => setTimeout(resolve, random() * 400));
    }
    trouble = 0;
    const last = await picture();
    sender.show(last);
    for (let tries = 0; tries < 200 && sender.shown?.frame.message.data !== last.data; tries++) await new Promise((resolve) => setTimeout(resolve, 400));
    const isLast = sender.shown?.frame.message.data === last.data && !isRight(last.data);
    sender.hear({ type: 'unwatch' });
    return { wrong, pictures, isLast };
  });
  assert.deepEqual(result.wrong, []);
  assert.ok(result.isLast, 'it ends with the newest picture');
  assert.ok(result.pictures > 20, `${result.pictures} pictures`);
  await page.close();
});
