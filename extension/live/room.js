/**
 * Joins the Applicant's own devices, without a server of Form's.
 *
 * Both sides know a secret from the link. From it they work out a meeting place on public Nostr
 * relays and a key. Everything sent there is encrypted with that key, so a relay sees only when
 * and how much. The two then connect straight to each other, and the relays drop out. Where a
 * phone's network doesn't allow that, the same encrypted messages keep going through the relays.
 *
 * The Extension uses this file, and so does the page the link opens (site/live).
 */
import { schnorr, utils } from '../vendor/secp256k1.js';

export const RELAYS = ['wss://relay.primal.net', 'wss://nos.lol', 'wss://offchain.pub', 'wss://relay.snort.social', 'wss://purplerelay.com', 'wss://relay.nostr.net', 'wss://nostr.mom'];
/** Finds each device's own address, so the two can reach each other. */
const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
/** Relays pass this kind on without keeping it. */
const KIND = 25173;
const HELLO_MS = 4000;
/** A device that has said nothing for this long has gone. */
const GONE_MS = 45_000;
/** With every relay out of reach, each is tried this often, plus up to half as long again. */
const RETRY_MS = 20_000;
/** While another relay works, one that's down can wait. */
const SPARE_RETRY_MS = 300_000;
/** A page nobody has looked at for this long stops trying until they do. */
const REST_MS = 300_000;
/** This many heartbeats without a word back mean the straight way to the other device is broken. */
const MOST_UNANSWERED = 2;
const MOST_DEVICES = 6;
/** Long enough for a last message to get out. */
const GOODBYE_MS = 200;
/** WebRTC's safe size for one message. */
const PIECE = 60_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const hex = (/** @type {Uint8Array} */ bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const randomId = () => hex(crypto.getRandomValues(new Uint8Array(12)));
const sha256 = async (/** @type {string} */ text) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));

/** @param {Uint8Array} bytes */
function toBase64(bytes) {
  let text = '';
  for (let start = 0; start < bytes.length; start += 32_768) text += String.fromCharCode(...bytes.subarray(start, start + 32_768));
  return btoa(text);
}
const fromBase64 = (/** @type {string} */ text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

/** Whether this could be a link's secret. @param {unknown} value @returns {value is string} */
export const isSecret = (value) => typeof value === 'string' && /^[\w-]{43}$/.test(value);

/** @param {string} secret */
async function keysFrom(secret) {
  const base = await crypto.subtle.importKey('raw', fromBase64(secret.replaceAll('-', '+').replaceAll('_', '/') + '='), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const derive = (/** @type {string} */ info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode(info) });
  const topic = hex(new Uint8Array(await crypto.subtle.deriveBits(derive('form live topic'), base, 128)));
  const key = await crypto.subtle.deriveKey(derive('form live key'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { topic, key };
}

/** The encrypted meeting place on the relays. */
class Relays {
  /** @param {string[]} addresses @param {{topic: string, key: CryptoKey}} keys @param {(message: any) => void} onMessage @param {() => void} onOpen @param {() => boolean} [isResting] whether to leave the relays alone for now */
  constructor(addresses, keys, onMessage, onOpen, isResting = () => false) {
    this.keys = keys;
    this.onMessage = onMessage;
    this.onOpen = onOpen;
    this.isResting = isResting;
    this.signer = utils.randomSecretKey();
    this.name = hex(schnorr.getPublicKey(this.signer));
    this.closed = false;
    // Encrypting takes longer for a picture than for a tap, so each waits for the one before.
    this.reading = Promise.resolve();
    this.writing = Promise.resolve();
    /** @type {Map<string, WebSocket>} */
    this.open = new Map();
    /** @type {Set<string>} */
    this.seen = new Set();
    /** @type {Set<WebSocket>} */
    this.sockets = new Set();
    /** Relays to try again, and when. @type {Map<string, ReturnType<typeof setTimeout> | undefined>} */
    this.waiting = new Map();
    this.hurry = this.hurry.bind(this);
    globalThis.addEventListener?.('online', this.hurry);
    for (const address of addresses) this.connect(address, 1000);
  }

  /** @param {string} address @param {number} retryMs */
  connect(address, retryMs) {
    if (this.closed) return;
    this.waiting.delete(address);
    if (this.isResting()) return void this.waiting.set(address, undefined);
    /** @type {WebSocket} */
    let socket;
    try { socket = new WebSocket(address); } catch { return; }
    this.sockets.add(socket);
    socket.onopen = () => socket.send(JSON.stringify(['REQ', 'form', { kinds: [KIND], '#x': [this.keys.topic], since: Math.floor(Date.now() / 1000) - 60 }]));
    socket.onmessage = ({ data }) => {
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message[0] === 'EOSE') {
        retryMs = 1000;
        this.open.set(address, socket);
        this.onOpen();
      } else if (message[0] === 'EVENT') this.reading = this.reading.then(() => this.receive(message[2]));
      // This one won't take Form's messages, so asking again is pointless.
      else if (message[0] === 'CLOSED' || (message[0] === 'OK' && message[2] === false && /blocked|auth|restrict|kind/i.test(message[3] ?? ''))) {
        retryMs = Infinity;
        socket.close();
      }
    };
    socket.onclose = () => {
      this.sockets.delete(socket);
      if (this.open.get(address) === socket) this.open.delete(address);
      if (this.closed || retryMs === Infinity) return;
      // The random part keeps everyone from coming back to a restarted relay at the same moment.
      const wait = Math.min(retryMs, this.open.size ? SPARE_RETRY_MS : RETRY_MS) * (1 + Math.random() / 2);
      this.waiting.set(address, setTimeout(() => this.connect(address, Math.min(retryMs * 2, SPARE_RETRY_MS)), wait));
    };
  }

  /** The network or the person is back, so there's no reason to wait any longer. */
  hurry() {
    for (const [address, timer] of [...this.waiting]) {
      clearTimeout(timer);
      this.connect(address, 1000);
    }
  }

  /** @param {any} event */
  async receive(event) {
    if (typeof event?.id !== 'string' || typeof event.content !== 'string' || event.pubkey === this.name || this.seen.has(event.id)) return;
    this.seen.add(event.id);
    if (this.seen.size > 4000) this.seen.clear();
    try {
      const bytes = fromBase64(event.content);
      // Only someone with the secret can have written it, so the relay's own signature adds nothing.
      const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, this.keys.key, bytes.subarray(12));
      this.onMessage(JSON.parse(decoder.decode(text)));
    } catch { /* Somebody else's message. */ }
  }

  /** @param {any} message @param {boolean} [once] through a couple of relays only, for pictures */
  send(message, once = false) {
    return (this.writing = this.writing.then(() => this.write(message, once)).catch(() => {}));
  }

  /** @param {any} message @param {boolean} once */
  async write(message, once) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.keys.key, encoder.encode(JSON.stringify(message))));
    const content = new Uint8Array(12 + sealed.length);
    content.set(iv);
    content.set(sealed, 12);
    const event = { pubkey: this.name, created_at: Math.floor(Date.now() / 1000), kind: KIND, tags: [['x', this.keys.topic]], content: toBase64(content) };
    const id = await sha256(JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]));
    const sig = hex(await schnorr.signAsync(id, this.signer));
    const text = JSON.stringify(['EVENT', { ...event, id: hex(id), sig }]);
    const open = [...this.open.values()].filter((socket) => socket.readyState === WebSocket.OPEN);
    for (const socket of once ? open.slice(0, 2) : open) socket.send(text);
  }

  close() {
    this.closed = true;
    globalThis.removeEventListener?.('online', this.hurry);
    for (const timer of this.waiting.values()) clearTimeout(timer);
    for (const socket of this.sockets) socket.close();
  }
}

/**
 * One end of a connection to another device: straight to it when possible, through the relays if not.
 * Every message carries the session both agreed on and a rising number, so an old one can't be used again.
 */
class Device {
  /** @param {{id: string, session: string, me: string, relays: Relays, starts: boolean, stun: boolean, onMessage: (message: any) => void, onChange: () => void}} details */
  constructor(details) {
    this.details = details;
    this.lastHeard = Date.now();
    this.sent = 0;
    this.received = 0;
    /** The highest number seen, whatever it was on, and how many before it never came. */
    this.highest = 0;
    this.missing = 0;
    /** Heartbeats sent since the other device was last heard. A slow first answer isn't a broken connection, so this counts only after one. */
    this.unanswered = -Infinity;
    /** @type {RTCDataChannel | undefined} */
    this.channel = undefined;
    /** @type {string[]} */
    this.pieces = [];
    this.closed = false;
    this.peer = new RTCPeerConnection({ iceServers: details.stun ? STUN : [] });
    this.peer.onicecandidate = ({ candidate }) => candidate && void this.relay({ kind: 'candidate', candidate: candidate.toJSON() });
    if (details.starts) this.use(this.peer.createDataChannel('form'));
    else this.peer.ondatachannel = ({ channel }) => this.use(channel);
    /** @type {RTCIceCandidateInit[]} */
    this.early = [];
  }

  get isDirect() {
    return this.channel?.readyState === 'open';
  }

  /** Chrome can call a connection open for minutes after its path is gone. */
  get isStuck() {
    return this.isDirect && this.unanswered > MOST_UNANSWERED;
  }

  heard() {
    this.lastHeard = Date.now();
    this.unanswered = 0;
  }

  async start() {
    await this.peer.setLocalDescription(await this.peer.createOffer());
    await this.relay({ kind: 'offer', sdp: this.peer.localDescription?.sdp });
  }

  /** @param {RTCDataChannel} channel */
  use(channel) {
    this.channel = channel;
    channel.onopen = () => this.details.onChange();
    channel.onclose = () => !this.closed && this.details.onChange();
    channel.onmessage = ({ data }) => {
      this.heard();
      this.pieces.push(data.slice(1));
      if (this.pieces.length > 100) this.pieces = [];
      if (data[0] !== '.') return;
      const text = this.pieces.join('');
      this.pieces = [];
      try { this.details.onMessage(JSON.parse(text)); } catch { /* Not one of Form's. */ }
    };
  }

  /** @param {any} body @param {boolean} [once] */
  relay(body, once) {
    const { me, id, session, relays } = this.details;
    return relays.send({ from: me, to: id, session, number: ++this.sent, body }, once);
  }

  /** @param {any} message from the relays, already known to be for this session */
  async hear({ number, body }) {
    if (number > this.highest) {
      this.missing += number - this.highest - 1;
      this.highest = number;
    } else if (body.kind === 'candidate' && this.missing) this.missing--; // Only late. Anything else that's late is ignored below, so it stays missing.
    // Relays can deliver a message late or twice. Candidates are worth having in any order.
    if (body.kind !== 'candidate') {
      if (!(number > this.received)) return;
      this.received = number;
    }
    this.heard();
    if (body.kind === 'message') this.details.onMessage(body.message);
    else if (body.kind === 'offer' || body.kind === 'answer') {
      await this.peer.setRemoteDescription({ type: body.kind, sdp: body.sdp });
      if (body.kind === 'offer') {
        await this.peer.setLocalDescription(await this.peer.createAnswer());
        await this.relay({ kind: 'answer', sdp: this.peer.localDescription?.sdp });
      }
      for (const candidate of this.early.splice(0)) await this.peer.addIceCandidate(candidate).catch(() => {});
    } else if (body.kind === 'candidate') {
      if (this.peer.remoteDescription) await this.peer.addIceCandidate(body.candidate).catch(() => {});
      else this.early.push(body.candidate);
    }
  }

  /** @param {any} message @param {boolean} [once] */
  send(message, once) {
    if (!this.isDirect) return void this.relay({ kind: 'message', message }, once);
    const text = JSON.stringify(message);
    for (let start = 0; start < text.length; start += PIECE) this.channel?.send((start + PIECE >= text.length ? '.' : '+') + text.slice(start, start + PIECE));
  }

  close() {
    this.closed = true;
    this.peer.close();
  }

  /** Says goodbye through the relays, because the straight way may be what broke. */
  leave() {
    void this.relay({ kind: 'message', message: { type: 'bye' } });
    this.close();
  }
}

/** @typedef {{send: (message: any, once?: boolean) => void, isDirect: () => boolean}} Connection */

/**
 * The computer with the applications on it. Other devices come and go.
 * @param {{secret: string, relays?: string[], stun?: boolean, onJoin: (id: string, connection: Connection) => void, onMessage: (id: string, message: any) => void, onLeave: (id: string) => void}} details
 */
export async function hostRoom({ secret, relays: addresses = RELAYS, stun = true, onJoin, onMessage, onLeave }) {
  const me = randomId();
  /** @type {Map<string, Device>} */
  const devices = new Map();
  /** @type {Set<string>} */
  const joined = new Set();
  const leave = (/** @type {string} */ id) => {
    devices.get(id)?.close();
    // An older page comes back with the same id, and has to be let in again.
    joined.delete(id);
    if (devices.delete(id)) onLeave(id);
  };
  let isClosing = false;
  const relays = new Relays(addresses, await keysFrom(secret), (message) => {
    if (isClosing) return;
    if (message.hello) {
      const { from } = message;
      if (typeof from !== 'string' || !/^[a-f\d]{24}$/.test(from)) return;
      const known = devices.get(from);
      // The welcome may have been lost, so it's said again. A replayed hello gets nothing but this.
      if (known) return void relays.send({ welcome: from, from: me, session: known.details.session });
      if (devices.size >= MOST_DEVICES) return;
      const session = randomId();
      const device = new Device({ id: from, session, me, relays, starts: false, stun, onChange: () => {}, onMessage: (inner) => hear(from, inner) });
      devices.set(from, device);
      void relays.send({ welcome: from, from: me, session });
      return;
    }
    const device = message.to === me ? devices.get(message.from) : undefined;
    if (device && message.session === device.details.session) void device.hear(message).catch(() => {});
  }, () => {});
  /** @param {string} id @param {any} message */
  const hear = (id, message) => {
    const device = devices.get(id);
    if (!device || isClosing) return;
    // Nobody counts as joined until they've proved they got this session's welcome.
    // Whoever missed something is treated as new, so they get everything that's waiting.
    if (!joined.has(id) || (device.missing && message?.type === 'here')) {
      joined.add(id);
      device.missing = 0;
      onJoin(id, { send: (inner, once) => device.send(inner, once), isDirect: () => device.isDirect });
    }
    if (message?.type === 'here') return device.send({ type: 'here' }, true);
    if (message?.type === 'bye') return leave(id);
    onMessage(id, message);
  };
  const sweep = setInterval(() => {
    for (const [id, device] of devices) if (Date.now() - device.lastHeard > GONE_MS) leave(id);
  }, 5000);
  return {
    count: () => joined.size,
    /** Nobody gets in or is heard from here on. */
    close() {
      isClosing = true;
      clearInterval(sweep);
      for (const device of devices.values()) device.send({ type: 'bye' });
      return new Promise((resolve) => setTimeout(() => {
        for (const id of [...devices.keys()]) leave(id);
        relays.close();
        resolve(undefined);
      }, GOODBYE_MS));
    },
  };
}

/**
 * A phone or another computer.
 * @param {{secret: string, relays?: string[], stun?: boolean, direct?: boolean, onMessage: (message: any) => void, onState: (state: 'looking' | 'connected' | 'lost') => void}} details `direct: false` is for tests
 */
export async function joinRoom({ secret, relays: addresses = RELAYS, stun = true, direct = true, onMessage, onState }) {
  /** @type {Device | undefined} */
  let device;
  /** A session that hasn't proved it works. Until it does, the one before it stays in use. @type {Device | undefined} */
  let next;
  /**
   * What this device calls itself while it asks to be let in. Each name is good for one session: a
   * second one under the same name would count its messages from 1 again, so old ones could pass as new.
   */
  let asking = '';
  let closed = false;
  let lastState = '';
  const say = (/** @type {'looking' | 'connected' | 'lost'} */ state) => {
    if (!closed && state !== lastState) onState((lastState = state));
  };
  const page = globalThis.document;
  let hiddenAt = Date.now();
  const isResting = () => Boolean(page?.hidden) && Date.now() - hiddenAt > REST_MS;
  const hello = () => {
    if (closed || isResting()) return;
    asking ||= randomId();
    void relays.send({ hello: true, from: asking });
  };
  const helloIfNeeded = () => !next && (!device || device.isStuck) && hello();
  const relays = new Relays(addresses, await keysFrom(secret), (message) => {
    if (asking && message.welcome === asking) {
      const mine = new Device({
        id: message.from, session: message.session, me: asking, relays, starts: true, stun, onChange: () => {},
        onMessage: (inner) => {
          if (mine === next) {
            next = undefined;
            // The old one spoke again after all, so nothing has to change.
            if (device && !device.isStuck) return mine.leave();
            device?.leave();
            device = mine;
            // What was being looked at has to be asked for again, so each session says it's connected.
            lastState = '';
          }
          if (mine !== device) return;
          if (inner?.type === 'bye') {
            device.close();
            device = undefined;
            return say('lost');
          }
          // These hold everything that's waiting, so nothing from before them is missing any more.
          if (inner?.type === 'cards') device.missing = 0;
          say('connected');
          if (inner?.type !== 'here') onMessage(inner);
        },
      });
      next = mine;
      asking = '';
      next.send({ type: 'here' });
      if (direct) void next.start().catch(() => {});
      return;
    }
    for (const one of [device, next]) {
      if (one && message.to === one.details.me && message.from === one.details.id && message.session === one.details.session) void one.hear(message).catch(() => {});
    }
  }, helloIfNeeded, isResting);
  say('looking');
  const isGone = (/** @type {Device | undefined} */ one) => one && Date.now() - one.lastHeard > GONE_MS;
  let beatAt = Date.now();
  const beat = () => {
    beatAt = Date.now();
    if (isGone(next)) {
      next?.close();
      next = undefined;
    }
    if (isGone(device)) {
      device?.close();
      device = undefined;
      say('lost');
    }
    if (device) {
      // Heartbeats take only a couple of relays, and those may be the broken ones. The cards take them all.
      const isUnsure = ++device.unanswered > 1 || device.missing > 0;
      device.send({ type: isUnsure ? 'list' : 'here' }, !isUnsure);
    }
    next?.send({ type: 'here' }, true);
    helloIfNeeded();
  };
  const timer = setInterval(beat, HELLO_MS);
  const onVisibility = () => {
    hiddenAt = Date.now();
    if (page.hidden) return;
    // A phone stops a page's clock while it's put away.
    relays.hurry();
    if (Date.now() - beatAt >= HELLO_MS) beat();
  };
  page?.addEventListener('visibilitychange', onVisibility);
  return {
    send: (/** @type {any} */ message) => (device ?? next)?.send(message),
    isDirect: () => Boolean(device?.isDirect),
    close() {
      (device ?? next)?.send({ type: 'bye' });
      closed = true;
      clearInterval(timer);
      page?.removeEventListener('visibilitychange', onVisibility);
      setTimeout(() => {
        device?.close();
        next?.close();
        relays.close();
      }, GOODBYE_MS);
    },
  };
}
