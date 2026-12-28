/** The page the Applicant's private link opens, on any phone or computer. */
import { showRemote } from './remote.js';
import { isSecret } from './room.js';

const SLOW_MS = 15_000;
const find = (/** @type {string} */ selector) => /** @type {HTMLElement} */ (document.querySelector(selector));

/** @param {string} [headline] @param {string} [detail] */
function say(headline = '', detail = '') {
  find('#message').hidden = !headline;
  find('#headline').textContent = headline;
  find('#detail').textContent = detail;
}

const secret = location.hash.slice(1);
if (!isSecret(secret)) say('This link isn’t complete', 'Open the whole link your agent gave you.');
else {
  let wasConnected = false;
  let timer = 0;
  const wait = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => say('Nothing is waiting for you', 'If your agent just asked you for something, check that its computer is on and Chrome is open. This page keeps trying.'), SLOW_MS);
  };
  wait();
  // Tests use relays of their own. They can't be set in a real link.
  const tests = ['localhost', '127.0.0.1'].includes(location.hostname) ? new URLSearchParams(location.search) : new URLSearchParams();
  const relays = tests.get('relays')?.split(',');
  await showRemote(find('#deck'), { secret, ...(relays && { relays, stun: false }), ...(tests.has('relayed') && { direct: false }) }, ({ connected, count }) => {
    if (connected) {
      wasConnected = true;
      clearTimeout(timer);
      if (count) say();
      else say('You’re all caught up', 'Keep this page open and anything new shows up here.');
    } else if (wasConnected) {
      say('Reconnecting…', 'Your agent’s computer went quiet.');
      wait();
    }
    find('#deck').hidden = !connected || !count;
  });
  addEventListener('hashchange', () => location.reload());
}
