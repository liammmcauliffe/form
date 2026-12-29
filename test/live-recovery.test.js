/**
 * The private link after a lost network: it comes back by itself, and nobody gets in or is heard
 * who wouldn't have been before.
 *
 * Both ends run here, over a relay on this computer. The waits are Form's own, so these tests run
 * side by side. Node has no WebRTC: a stand-in plays the straight connection, whose path can die
 * while it still says it's open, as Chrome's does.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hostRoom, joinRoom } from '../extension/live/room.js';
import { startRelay } from './practice/relay.js';

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (/** @type {() => any} */ check, limitMs = 20_000) => {
  const deadline = Date.now() + limitMs;
  while (!check() && Date.now() < deadline) await sleep(50);
  return check();
};
const newSecret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

class Channel {
  readyState = 'connecting';
  isDead = false;
  /** @type {Channel | undefined} */
  other;
  /** @type {any} */ onopen;
  /** @type {any} */ onmessage;
  /** @param {string} data */
  send(data) {
    const { other } = this;
    if (this.isDead) return;
    setTimeout(() => other?.readyState === 'open' && other.onmessage?.({ data }), 5);
  }
}
/** @type {Map<string, FakePeer>} */
const peers = new Map();
class FakePeer {
  id = crypto.randomUUID();
  /** @type {Channel | undefined} */ channel;
  /** @type {any} */ ondatachannel;
  /** @type {any} */ localDescription;
  constructor() { peers.set(this.id, this); }
  createDataChannel() { return (this.channel = new Channel()); }
  async createOffer() { return { type: 'offer', sdp: this.id }; }
  async createAnswer() { return { type: 'answer', sdp: this.id }; }
  async setLocalDescription(/** @type {any} */ description) { this.localDescription = description; }
  async setRemoteDescription(/** @type {any} */ { type, sdp }) {
    if (type === 'offer') return this.ondatachannel?.({ channel: (this.channel = new Channel()) });
    const [mine, theirs] = [this.channel, peers.get(sdp)?.channel];
    if (!mine || !theirs) return;
    [mine.other, theirs.other] = [theirs, mine];
    for (const channel of [mine, theirs]) {
      channel.readyState = 'open';
      channel.onopen?.();
    }
  }
  async addIceCandidate() {}
  close() { if (this.channel) this.channel.readyState = 'closed'; }
}
/** @type {any} */ (globalThis).RTCPeerConnection = FakePeer;

/** What the Extension does with a room: whoever joins gets the cards, and can ask for them again. */
async function startComputer(/** @type {string} */ secret, /** @type {string[]} */ relays, cards = ['first']) {
  /** @type {Map<string, import('../extension/live/room.js').Connection>} */
  const devices = new Map();
  /** @type {any[]} */
  const heard = [];
  let joins = 0;
  const now = () => ({ type: 'cards', cards: [...cards] });
  const room = await hostRoom({
    secret, relays, stun: false,
    onJoin(id, connection) {
      joins++;
      devices.set(id, connection);
      connection.send(now());
    },
    onLeave: (id) => void devices.delete(id),
    onMessage(id, message) {
      heard.push(message);
      if (message.type === 'list') devices.get(id)?.send(now());
    },
  });
  return {
    ...room, heard, devices,
    joins: () => joins,
    answers: () => heard.filter(({ type }) => type === 'answer').map(({ answer }) => answer),
    show(/** @type {string[]} */ ...next) {
      cards = next;
      for (const device of devices.values()) device.send(now());
    },
  };
}
async function startPhone(/** @type {string} */ secret, /** @type {string[]} */ relays, direct = false) {
  /** @type {string[][]} */
  const shown = [];
  /** @type {string[]} */
  const states = [];
  const room = await joinRoom({
    secret, relays, direct, stun: false, onState: (state) => void states.push(state),
    onMessage: (message) => message.type === 'cards' && shown.push(message.cards),
  });
  return { ...room, shown, states, sees: (/** @type {string} */ card) => Boolean(shown.at(-1)?.includes(card)) };
}
/** A relay, the computer and a phone, each end with a network of its own to lose. */
async function connect(/** @type {import('node:test').TestContext} */ t, { direct = false } = {}) {
  const secret = newSecret();
  const relay = await startRelay();
  const [home, away] = [await relay.door(), await relay.door()];
  const computer = await startComputer(secret, [home.url]);
  const phone = await startPhone(secret, [away.url], direct);
  t.after(async () => {
    phone.close();
    await computer.close();
    await sleep(300);
    for (const door of [home, away]) await door.close();
    await relay.close();
  });
  assert.ok(await until(() => phone.sees('first')), 'the phone connects');
  return { secret, relay, home, away, computer, phone };
}

/** Writes and reads messages as only someone with this secret can, without any of room.js's own rules. */
async function insider(/** @type {string} */ secret) {
  const base = await crypto.subtle.importKey('raw', Buffer.from(secret, 'base64url'), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: Buffer.from('form live key') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return {
    async event(/** @type {any} */ message, /** @type {any[]} */ tags) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.from(JSON.stringify(message))));
      return { id: crypto.randomUUID(), pubkey: 'someone', kind: 25173, tags, content: Buffer.concat([iv, sealed]).toString('base64') };
    },
    async read(/** @type {any} */ event) {
      const bytes = Buffer.from(event.content, 'base64');
      return JSON.parse(Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12))).toString());
    },
  };
}
/** A page from before this file learned to recover: it keeps one name, and never asks for what it missed. */
async function olderPage(/** @type {string} */ secret, /** @type {Awaited<ReturnType<typeof startRelay>>} */ relay) {
  const { event, read } = await insider(secret);
  const { tags } = relay.seen[0];
  const name = 'ab'.repeat(12);
  return {
    name,
    async enter() {
      const from = relay.seen.length;
      relay.pass(await event({ hello: true, from: name }, tags));
      for (const deadline = Date.now() + 5000; Date.now() < deadline; await sleep(50)) {
        for (const item of relay.seen.slice(from)) {
          const message = await read(item);
          if (message.welcome === name) return { to: message.from, from: name, session: message.session };
        }
      }
      throw new Error('nobody let it in');
    },
    say: async (/** @type {any} */ session, /** @type {number} */ number, /** @type {string} */ type) =>
      relay.pass(await event({ ...session, number, body: { kind: 'message', message: { type } } }, tags)),
  };
}
/** Sends everything again as a dishonest relay would: under new ids, which nobody checks. */
const replay = (/** @type {Awaited<ReturnType<typeof startRelay>>} */ relay, /** @type {any[]} */ events) => {
  for (const event of events) relay.pass({ ...event, id: crypto.randomUUID() });
};

describe('the private link', { concurrency: true }, () => {
  for (const [who, seconds] of /** @type {['phone' | 'computer' | 'both', number][]} */ ([['phone', 20], ['phone', 75], ['computer', 20], ['both', 75]])) {
    test(`comes back by itself after ${who === 'both' ? 'both ends were' : `the ${who} was`} offline for ${seconds} s`, async (t) => {
      const { home, away, computer, phone } = await connect(t);
      const lost = who === 'both' ? [home, away] : [who === 'phone' ? away : home];
      for (const door of lost) door.shut();
      await sleep(seconds * 1000);
      computer.show('second');
      for (const door of lost) door.open();
      // The longest wait for a relay is 30 s, and the computer's may come after the phone's.
      assert.ok(await until(() => phone.sees('second'), 60_000), `the phone shows ${phone.shown.at(-1)}, after ${phone.states}`);
      phone.send({ type: 'answer', answer: 'Now' });
      assert.ok(await until(() => computer.answers().includes('Now')), 'the computer hears the phone');
    });
  }

  test('asks for what it missed while the relay was away for a moment', async (t) => {
    const { home, away, computer, phone } = await connect(t);
    await sleep(500);
    home.shut();
    computer.show('second');
    home.open();
    assert.ok(await until(() => phone.sees('second')), `the phone shows ${phone.shown.at(-1)}`);
    assert.equal(computer.joins(), 1, 'without joining again');
    assert.equal(away.visits(), 1);
  });

  test('comes back when the straight connection dies without a word, and the computer lets go of the old one', async (t) => {
    const { computer, phone } = await connect(t, { direct: true });
    assert.ok(await until(() => phone.isDirect()));
    await sleep(4500);
    // No other test here connects straight.
    for (const { channel } of peers.values()) if (channel) channel.isDead = true;
    computer.show('second');
    assert.ok(await until(() => phone.sees('second'), 30_000), `the phone shows ${phone.shown.at(-1)}`);
    assert.ok(!phone.states.includes('lost'), 'the page never went blank');
    assert.ok(await until(() => computer.devices.size === 1, 5000));
    assert.ok(await until(() => phone.isDirect()), 'and it is straight again');
  });

  test('stays in one session when the relays that carry its heartbeats don’t reach the other end', async (t) => {
    const secret = newSecret();
    const relays = await Promise.all(Array.from({ length: 5 }, startRelay));
    const [a, b, c, d, shared] = relays.map(({ url }) => url);
    const computer = await startComputer(secret, [a, b, shared]);
    const phone = await startPhone(secret, [c, d, shared]);
    t.after(async () => {
      phone.close();
      await computer.close();
      await sleep(300);
      for (const relay of relays) await relay.close();
    });
    assert.ok(await until(() => phone.sees('first')));
    await sleep(55_000);
    assert.deepEqual(phone.states, ['looking', 'connected']);
    assert.equal(computer.joins(), 1);
  });

  test('lets an older page back in, which always uses the same name, and tells it what it missed', async (t) => {
    const { secret, relay, computer } = await connect(t);
    const page = await olderPage(secret, relay);
    const first = await page.enter();
    await page.say(first, 1, 'here');
    assert.ok(await until(() => computer.devices.has(page.name)));
    const joins = computer.joins();
    await page.say(first, 2, 'here');
    await sleep(500);
    assert.equal(computer.joins(), joins, 'nothing was missed');
    // It said these while its network was away, and doesn't know to ask for the cards.
    await page.say(first, 5, 'here');
    assert.ok(await until(() => computer.joins() === joins + 1), 'it gets the cards again');

    await page.say(first, 6, 'bye');
    assert.ok(await until(() => !computer.devices.has(page.name)));
    const second = await page.enter();
    assert.notEqual(second.session, first.session);
    await page.say(second, 1, 'here');
    assert.ok(await until(() => computer.devices.has(page.name)), 'it gets the cards after leaving, too');
  });

  test('a link that never drops says what it always has', async (t) => {
    const { secret, relay, phone, computer } = await connect(t);
    await sleep(13_000);
    const { read } = await insider(secret);
    const said = await Promise.all(relay.seen.map(async (event) => {
      const message = await read(event);
      return message.hello ? 'hello' : message.welcome ? 'welcome' : message.body.message.type;
    }));
    assert.deepEqual(said.slice(0, 5).sort(), ['cards', 'hello', 'here', 'here', 'welcome']);
    assert.ok(said.length >= 9 && said.slice(5).every((kind) => kind === 'here'), said.join());
    assert.deepEqual([computer.joins(), phone.states.join()], [1, 'looking,connected']);
  });

  test('a stalled link that comes back by itself keeps its session', async (t) => {
    const { home, computer, phone } = await connect(t);
    home.shut();
    await sleep(14_000);
    home.open();
    computer.show('second');
    const [name] = computer.devices.keys();
    assert.ok(await until(() => phone.sees('second'), 30_000));
    assert.deepEqual([...computer.devices.keys()], [name]);
    assert.ok(!phone.states.includes('lost'));
  });

  test('an answer sent once is acted on once, whatever a relay sends again', async (t) => {
    const { relay, away, computer, phone } = await connect(t);
    phone.send({ type: 'answer', answer: 'Yes' });
    assert.ok(await until(() => computer.answers().length));
    const before = [...relay.seen];
    replay(relay, before);
    await sleep(1000);
    assert.deepEqual(computer.answers(), ['Yes'], 'in the same session');

    away.shut();
    await sleep(20_000);
    computer.show('second');
    away.open();
    assert.ok(await until(() => phone.sees('second'), 45_000));
    const [joins, shown] = [computer.joins(), phone.shown.length];
    replay(relay, before);
    await sleep(3000);
    assert.deepEqual(computer.answers(), ['Yes'], 'in the next session');
    assert.equal(computer.joins(), joins, 'an old hello lets nobody in');
    assert.equal(phone.shown.length, shown, 'and the phone shows nothing old');
    phone.send({ type: 'answer', answer: 'No' });
    assert.ok(await until(() => computer.answers().length === 2), 'while the real phone is still heard');
  });

  test('an old session can’t be brought back, not even the welcome to it', async (t) => {
    const { secret, relay, home, computer, phone } = await connect(t);
    await sleep(500);
    const before = [...relay.seen];
    await computer.close();
    // Its goodbye can get lost on a busy computer. Then the phone waits out 45 s of silence.
    assert.ok(await until(() => phone.states.includes('lost'), 60_000));
    const next = await startComputer(secret, [home.url], ['second']);
    t.after(next.close);
    assert.ok(await until(() => phone.sees('second')));
    const shown = phone.shown.length;
    replay(relay, before);
    await sleep(2000);
    assert.equal(phone.shown.length, shown, `the phone went back to ${phone.shown.at(-1)}`);
    phone.send({ type: 'answer', answer: 'Yes' });
    assert.ok(await until(() => next.answers().length === 1, 5000), 'the phone is still in the new session');
  });

  test('nobody is heard with a wrong secret, a wrong session or an old number', async (t) => {
    const { secret, relay, computer, phone } = await connect(t);
    const { event, read } = await insider(secret);
    const { tags } = relay.seen[0];
    phone.send({ type: 'answer', answer: 'mine' });
    assert.ok(await until(() => computer.answers().length));
    const real = await read(relay.seen.findLast((item) => item.pubkey !== 'someone'));
    const messages = await Promise.all(relay.seen.map(read));
    const mine = messages.find((message) => message.body?.message?.answer === 'mine');
    assert.ok(real && mine);
    const forged = (/** @type {any} */ change) => ({ ...mine, body: { kind: 'message', message: { type: 'answer', answer: 'forged' } }, ...change });

    const stranger = await insider(newSecret());
    relay.pass(await stranger.event(forged({ number: 1000 }), tags));
    relay.pass(await stranger.event({ hello: true, from: 'cd'.repeat(12) }, tags));
    relay.pass(await event(forged({ number: 1000, session: 'ef'.repeat(12) }), tags));
    relay.pass(await event(forged({ number: 1000, from: 'cd'.repeat(12) }), tags));
    relay.pass(await event(forged({}), tags));
    relay.pass(await event(forged({ number: undefined }), tags));
    await sleep(2000);
    assert.deepEqual(computer.answers(), ['mine']);
    assert.equal(computer.joins(), 1);
    // The same message is heard once its session and number are right, so the ones above were refused for those.
    relay.pass(await event(forged({ number: 1000 }), tags));
    assert.ok(await until(() => computer.answers().includes('forged')));
  });

  test('a relay that stays away is asked less and less often while another works', async (t) => {
    const relay = await startRelay();
    const gone = await relay.door();
    const secret = newSecret();
    const computer = await startComputer(secret, [relay.url, gone.url]);
    t.after(async () => {
      await computer.close();
      await gone.close();
      await relay.close();
    });
    await until(() => gone.visits());
    const RealSocket = globalThis.WebSocket;
    let tries = 0;
    globalThis.WebSocket = class extends RealSocket {
      constructor(/** @type {string | URL} */ address) {
        super(address);
        if (String(address).startsWith(gone.url)) tries++;
      }
    };
    gone.shut();
    await sleep(70_000);
    globalThis.WebSocket = RealSocket;
    // After 1, 2, 4, 8, 16 and 32 seconds, or up to half as long again.
    assert.ok(tries >= 4 && tries <= 6, `${tries} tries`);
  });
});
