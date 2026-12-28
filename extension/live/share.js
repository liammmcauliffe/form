/**
 * Keeps the connection to the Applicant's other devices, in a page nobody sees: Chrome gives the
 * service worker no way to connect to them itself. It only passes messages on.
 */
import { hostRoom } from './room.js';

/** A relay carries small messages, so it gets a picture only this often. */
const PICTURE_MS = 1500;

/** @type {Map<string, import('./room.js').Connection & {picture?: any, timer?: any, sentAt?: number}>} */
const devices = new Map();
/** @type {Awaited<ReturnType<typeof hostRoom>> | undefined} */
let room;
let secret = '';
/** @type {chrome.runtime.Port} */
let port;

/** @param {string} id @param {any} message */
function send(id, message) {
  const device = devices.get(id);
  if (!device) return;
  if (message.type !== 'picture' || device.isDirect()) return device.send(message);
  // Only the newest one matters.
  device.picture = message;
  device.timer ??= setTimeout(() => {
    device.timer = undefined;
    device.sentAt = Date.now();
    device.send(device.picture, true);
  }, Math.max(0, PICTURE_MS - (Date.now() - (device.sentAt ?? 0))));
}

/** One after another, so a link that was replaced can never be left open. */
let changing = Promise.resolve();

/** @param {{secret: string, relays?: string[], stun?: boolean} | null} details nothing closes it */
async function change(details) {
  if (details?.secret === secret) return;
  secret = details?.secret ?? '';
  await room?.close();
  room = undefined;
  if (!details) return;
  room = await hostRoom({
    ...details,
    onJoin(id, connection) {
      devices.set(id, connection);
      port.postMessage({ type: 'join', id });
    },
    onMessage: (id, message) => port.postMessage({ type: 'message', id, message }),
    onLeave(id) {
      clearTimeout(devices.get(id)?.timer);
      if (devices.delete(id)) port.postMessage({ type: 'leave', id });
    },
  });
}

function connect() {
  port = chrome.runtime.connect({ name: 'form.share' });
  port.onMessage.addListener((message) => {
    if (message.type === 'change') {
      changing = changing.then(() => change(message.details)).catch(() => {}).then(() => port.postMessage({ type: 'changed' }));
    }
    else if (message.type === 'send') send(message.id, message.message);
  });
  // Chrome can restart the service worker. The devices stay connected meanwhile.
  port.onDisconnect.addListener(() => setTimeout(connect, 300));
  for (const id of devices.keys()) port.postMessage({ type: 'join', id });
}
connect();
