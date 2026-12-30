import { Peer, FormError } from './peer.js';

const HOST_NAME = 'com.form.host';
const RETRY_ALARM = 'form.reconnect';

/** @type {Peer | null} */
let peer = null;
/** Whether the connector has ever answered here. After that, a missing one needs repairing, not installing. */
let wasConnected = false;
const remembered = chrome.storage.local.get('wasConnected').then((saved) => void (wasConnected ||= saved.wasConnected === true), () => {});
/** Why the connector last stopped. */
let problem = new FormError('host_not_connected', "Form's connector isn't running. Run `./form check` in the Form folder.");

/** Chrome's own reason, told apart so Form's pages can say what to do. @param {string} [reason] */
function problemFrom(reason = '') {
  if (/not found/i.test(reason) && !wasConnected) return new FormError('host_missing', "The part of Form that runs on this computer isn't installed yet.");
  if (/forbidden/i.test(reason)) return new FormError('host_outdated', 'The part of Form that runs on this computer needs updating.');
  return new FormError('host_not_connected', "Form's connector isn't running. Run `./form check` in the Form folder.");
}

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
        if (!wasConnected) void chrome.storage.local.set({ wasConnected: true });
        wasConnected = true;
        onReady();
        // An Extension without this may be 0.9.0, which the host has to help along.
        return { version: chrome.runtime.getManifest().version };
      }
      return onRequest(method, params);
    });
    peer = current;
    port.onMessage.addListener((message) => void current.receive(message));
    port.onDisconnect.addListener(() => {
      problem = problemFrom(chrome.runtime.lastError?.message);
      current.close(problem.code === 'host_not_connected' ? new FormError('disconnected', "Form's connector stopped.") : problem);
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
  void remembered.then(connect);
}

/** Asks the host for something it keeps. @param {string} method @param {any} [params] @param {number} [timeoutMs] */
export async function askHost(method, params, timeoutMs) {
  if (!peer) throw problem;
  return peer.request(method, params, timeoutMs);
}
