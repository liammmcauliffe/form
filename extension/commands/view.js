/**
 * Shows a CAPTCHA to the Applicant on another device, and passes on what they do there.
 *
 * Form never answers one. Each press, drag and letter here is one the Applicant just made. They
 * see only the check itself, and can't reach anything else on the page.
 */
import { callPage, inTab } from '../shared/page.js';
import { updateRecord } from '../shared/submission.js';

/** @typedef {{x: number, y: number, width: number, height: number, text: boolean, viewWidth: number, viewHeight: number, pageX: number, pageY: number, top: boolean}} Place */
/** @typedef {(device: string, message: any) => void} Send */

const LOOK_MS = 400;
/** A press can change the picture straight away. */
const AFTER_PRESS_MS = 120;
const EDGE = 6;
const SMALLEST = 20;

const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @type {Map<number, View>} */
const views = new Map();

class View {
  /** @param {string} id the Handoff @param {number} tab @param {Send} send @param {() => void} onLook */
  constructor(id, tab, send, onLook) {
    this.id = id;
    this.tab = tab;
    this.send = send;
    this.onLook = onLook;
    /** @type {Set<string>} */
    this.devices = new Set();
    /** @type {Place | null} */
    this.place = null;
    this.last = '';
    this.isDown = false;
    this.tall = 0;
    this.stopped = false;
    this.doing = Promise.resolve();
    this.poke = () => {};
  }

  /** @param {string} method @param {any} [params] @returns {Promise<any>} */
  tell(method, params) {
    return chrome.debugger.sendCommand({ tabId: this.tab }, method, params);
  }

  /** @param {any} message */
  sayAll(message) {
    for (const device of this.devices) this.send(device, { ...message, id: this.id });
  }

  /** @returns {Promise<Place | null>} */
  async find() {
    const frames = await callPage(this.tab, 'checkPlace');
    const found = frames.map(({ result }) => result).find(Boolean);
    if (!found) return null;
    const main = found.top ? found : (await chrome.scripting.executeScript({
      target: { tabId: this.tab }, func: () => ({ viewWidth: innerWidth, viewHeight: innerHeight, pageX: scrollX, pageY: scrollY }),
    }))[0]?.result;
    if (!main) return null;
    // A tall challenge can be cut off on a small screen.
    if (found.height > main.viewHeight - 2 * EDGE && !this.tall && found.height < 1600) {
      this.tall = Math.ceil(found.height + 80);
      await this.tell('Emulation.setDeviceMetricsOverride', { width: 0, height: this.tall, deviceScaleFactor: 0, mobile: false });
      await wait(200);
      return this.find();
    }
    const left = Math.max(0, found.x - EDGE);
    const top = Math.max(0, found.y - EDGE);
    const width = Math.min(main.viewWidth, found.x + found.width + EDGE) - left;
    const height = Math.min(main.viewHeight, found.y + found.height + EDGE) - top;
    if (width < SMALLEST || height < SMALLEST) return null;
    return { ...found, ...main, x: left, y: top, width, height };
  }

  async run() {
    let missing = 0;
    try {
      await chrome.debugger.attach({ tabId: this.tab }, '1.3');
      while (this.devices.size && !this.stopped) {
        this.place = await this.find();
        if (this.place) {
          missing = 0;
          const { x, y, width, height, pageX, pageY, text } = this.place;
          const { data } = await this.tell('Page.captureScreenshot', {
            format: 'webp', quality: 60, clip: { x: x + pageX, y: y + pageY, width, height, scale: 1 },
          });
          if (data !== this.last && !this.stopped) {
            this.last = data;
            this.sayAll({ type: 'picture', data, width, height, text });
          }
        } else if (++missing === 8) this.sayAll({ type: 'view', state: 'nothing', message: 'The check isn’t on the page right now. It may already be done.' });
        this.onLook();
        await Promise.race([wait(LOOK_MS), new Promise((resolve) => (this.poke = () => resolve(undefined)))]);
      }
    } catch (error) {
      console.warn("Form couldn't show a check", error);
      this.sayAll({ type: 'view', state: 'failed', message: 'Form can’t show this one here. Solve it in Chrome on the computer your agent uses.' });
    }
    this.stopped = true;
    if (views.get(this.tab) === this) views.delete(this.tab);
    await chrome.debugger.detach({ tabId: this.tab }).catch(() => {});
  }

  /** Presses only land inside the check. @param {{phase: string, x: number, y: number}} press */
  pointer({ phase, x, y }) {
    const { place } = this;
    if (!place || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const inside = (/** @type {number} */ part, /** @type {number} */ size) => Math.min(size - EDGE, Math.max(EDGE, part * size));
    const at = { x: place.x + inside(x, place.width), y: place.y + inside(y, place.height), pointerType: 'mouse' };
    const mouse = (/** @type {string} */ type, /** @type {number} */ buttons) =>
      this.tell('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
    this.do(async () => {
      if (phase === 'down') {
        // Some checks send the form once they pass.
        void inTab(this.tab, () => updateRecord(this.tab, { alone: undefined })).catch(() => {});
        await mouse('mouseMoved', 0);
        this.isDown = true;
        await mouse('mousePressed', 1);
      } else if (phase === 'move' && this.isDown) await mouse('mouseMoved', 1);
      else if (phase === 'up' && this.isDown) {
        this.isDown = false;
        await mouse('mouseReleased', 0);
        setTimeout(() => this.poke(), AFTER_PRESS_MS);
      }
    });
  }

  /** @param {string} text */
  type(text) {
    if (!this.place?.text) return;
    this.do(async () => {
      const frames = await callPage(this.tab, 'typeCheck');
      if (frames.some(({ result }) => result)) await this.tell('Input.insertText', { text });
      this.poke();
    });
  }

  /** One at a time and in order. @param {() => Promise<void>} work */
  do(work) {
    this.doing = this.doing.then(work).catch(() => {});
  }
}

// The Applicant can press Cancel on Chrome's own bar.
chrome.debugger.onDetach.addListener(({ tabId }) => {
  const view = tabId === undefined ? undefined : views.get(tabId);
  if (!view || view.stopped) return;
  view.stopped = true;
  view.sayAll({ type: 'view', state: 'failed', message: 'Chrome stopped showing this one. Solve it in Chrome on the computer your agent uses.' });
});

/** The tabs someone is looking at from another device. @param {number} tab */
export const isWatched = (tab) => views.has(tab);

/** @param {string} device @param {string} id @param {number} tab @param {Send} send @param {() => void} onLook */
export function watch(device, id, tab, send, onLook) {
  const open = views.get(tab);
  if (open?.devices.has(device) && !open.stopped) return;
  unwatch(device);
  let view = open && !open.stopped ? open : undefined;
  if (!view) {
    view = new View(id, tab, send, onLook);
    views.set(tab, view);
    view.devices.add(device);
    void view.run();
    return;
  }
  view.devices.add(device);
  view.last = '';
  view.poke();
}

/** @param {string} device */
export function unwatch(device) {
  for (const view of views.values()) if (view.devices.delete(device)) view.poke();
}

/** @param {string} device */
const viewOf = (device) => [...views.values()].find(({ devices }) => devices.has(device));
/** @param {string} device @param {any} press */
export const press = (device, press) => viewOf(device)?.pointer(press);
/** @param {string} device @param {unknown} text */
export const type = (device, text) => void (typeof text === 'string' && text.length <= 100 && viewOf(device)?.type(text));
