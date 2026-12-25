import { Peer, FormError } from './peer.js';

const HOST_NAME = 'com.form.host';
const RETRY_ALARM = 'form.reconnect';

/** @type {Peer | null} */
let peer = null;

/**
 * Connects to Form's host and keeps reconnecting. An open connection also keeps
 * Chrome from suspending the service worker.
 *
 * @param {import('./peer.js').RequestHandler} onRequest
 * @param {() => void} onReady runs each time the host connects
 */
export function startHostConnection(onRequest, onReady) {
  let retryMs = 500;

  const connect = () => {
    if (peer) return;
    const port = chrome.runtime.connectNative(HOST_NAME);
    const current = new Peer((message) => port.postMessage(message), (method, params) => {
      if (method === 'host.ready') {
        retryMs = 500;
        onReady();
        return true;
      }
      return onRequest(method, params);
    });
    peer = current;
    port.onMessage.addListener((message) => void current.receive(message));
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      current.close(new FormError('disconnected', "Form's connector stopped."));
      peer = null;
      setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, 30_000);
    });
  };

  void chrome.alarms.create(RETRY_ALARM, { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RETRY_ALARM) connect();
  });
  chrome.runtime.onStartup.addListener(connect);
  chrome.runtime.onInstalled.addListener(connect);
  connect();
}

/** Asks the host for something it keeps. @param {string} method @param {any} [params] */
export function askHost(method, params) {
  if (!peer) throw new FormError('host_not_connected', "Form's connector isn't running. Run `npm run check` in the Form folder.");
  return peer.request(method, params);
}
