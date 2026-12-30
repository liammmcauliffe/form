/**
 * Keeps the connection to the Applicant's other devices, in a page nobody sees: Chrome gives the
 * service worker no way to connect to them itself. It only passes messages on.
 */
import { PictureSender } from './picture-sender.js';
import { hostRoom } from './room.js';

/** @type {Map<string, {connection: import('./room.js').Connection, pictures: PictureSender}>} */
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
  if (message.type === 'picture') return device.pictures.show(message);
  // It isn't shown any more, so an old picture of it is no use.
  if (message.type === 'view' && message.state === 'failed') device.pictures.close();
  device.connection.send(message);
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
      const known = devices.get(id);
      // A device that missed something joins again, and may be in the middle of a check.
      if (known) known.connection = known.pictures.connection = connection;
      else devices.set(id, { connection, pictures: new PictureSender(connection) });
      port.postMessage({ type: 'join', id });
    },
    onMessage(id, message) {
      const device = devices.get(id);
      const heard = device ? device.pictures.hear(message) : message;
      if (heard) port.postMessage({ type: 'message', id, message: heard });
    },
    onLeave(id) {
      devices.get(id)?.pictures.close();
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
