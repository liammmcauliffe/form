/**
 * Sends pictures of a CAPTCHA from the computer it's on to one device someone solves it on.
 *
 * Only what changed since the last picture the device says it shows is sent, and the next one waits
 * until that arrived, so pictures never pile up. No message is bigger than a relay takes. Whenever
 * it isn't certain what the device shows, it gets the whole picture again. A page that's older than
 * this file can't say what it shows, and gets whole pictures.
 */

/** Through the relays, a check that moves by itself is shown only this often. */
const RELAY_MS = 1500;
/** For this long after a press, pictures don't wait for that, or for the one before to arrive. */
const PRESSED_MS = 2000;
/** With no word back for this long, plus what a line of 200 kbit/s would need, a picture counts as lost. */
const LOST_MS = 4000;
const LOST_MS_PER_BYTE = 0.15;
/** Each loss doubles that wait, up to this. The device may be back any moment. */
const MOST_LOST_MS = 20_000;
/**
 * Many relays refuse a message over 64 KB. An image grows 1.8 times on its way into one, so this
 * makes at most 30 KB. After a loss it's halved, in case a relay takes even less.
 */
const PIECE_BYTES = 16_000;
const LEAST_PIECE_BYTES = 4000;
/** An older page can't put pieces together, so its whole picture has to fit in 64 KB. */
const OLDER_BYTES = 34_000;
/** What each part's place adds to a message, at most. */
const PLACE_BYTES = 70;
const QUALITY = 0.6;
/** What changed is found and sent in squares this big. */
const SQUARE = 64;
/** A phone can't draw a picture with more dots than about twice this. */
const MOST_DOTS = 8_000_000;

/** @typedef {{x: number, y: number, width: number, height: number}} Part */
/** @typedef {{canvas: OffscreenCanvas, dots: Uint32Array, message: any}} Frame */
/** @typedef {{number: number, frame: Frame, isEverywhere: boolean, isLost: boolean}} Sent */

/** @param {Uint8Array} bytes */
function toBase64(bytes) {
  if ('toBase64' in bytes && typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let text = '';
  for (let start = 0; start < bytes.length; start += 32_768) text += String.fromCharCode(...bytes.subarray(start, start + 32_768));
  return btoa(text);
}

/** @param {string} data */
async function read(data) {
  const bytes = 'fromBase64' in Uint8Array && typeof Uint8Array.fromBase64 === 'function'
    ? Uint8Array.fromBase64(data)
    : Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes]));
  const scale = Math.min(1, Math.sqrt(MOST_DOTS / (image.width * image.height)));
  const canvas = new OffscreenCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
  const context = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return { canvas, dots: new Uint32Array(context.getImageData(0, 0, canvas.width, canvas.height).data.buffer) };
}
/** Every device looking gets the same picture, so it's read only once. @type {{data: string, frame: ReturnType<typeof read>} | undefined} */
let latest;
/** @param {any} message @returns {Promise<Frame>} */
async function frameOf(message) {
  if (latest?.data !== message.data) latest = { data: message.data, frame: read(message.data) };
  return { .../** @type {Omit<Frame, 'message'>} */ (await latest?.frame), message };
}

/** Whether one picture can be made from the other by changing parts of it. @param {Frame} a @param {Frame} b */
const isLike = (a, b) => a.canvas.width === b.canvas.width && a.canvas.height === b.canvas.height &&
  ['id', 'check', 'width', 'height', 'text'].every((key) => a.message[key] === b.message[key]);

/** Adds the squares that differ, as row * 1000 + column. @param {Frame} before @param {Frame} now @param {Set<number>} squares */
function addChanged(before, now, squares) {
  const { width, height } = now.canvas;
  // Once a square differs, the rest of its pixels don't matter, even on a moving picture.
  for (let y = 0; y < height; y += SQUARE) {
    const bottom = Math.min(y + SQUARE, height);
    for (let x = 0; x < width; x += SQUARE) {
      const right = Math.min(x + SQUARE, width);
      rows: for (let row = y; row < bottom; row++) {
        for (let at = row * width + x, end = row * width + right; at < end; at++) {
          if (before.dots[at] === now.dots[at]) continue;
          squares.add(y / SQUARE * 1000 + x / SQUARE);
          break rows;
        }
      }
    }
  }
  return squares;
}

/** Boxes that cover the squares: runs in a row, joined with the same run above. @param {Set<number>} squares @param {Frame} frame @returns {Part[]} */
function boxes(squares, { canvas }) {
  /** @type {Part[]} */
  const runs = [];
  for (const square of [...squares].sort((a, b) => a - b)) {
    const x = (square % 1000) * SQUARE, y = Math.floor(square / 1000) * SQUARE;
    const last = runs.at(-1);
    if (last && last.y === y && last.x + last.width === x) last.width += SQUARE;
    else runs.push({ x, y, width: SQUARE, height: SQUARE });
  }
  /** @type {Part[]} */
  const joined = [];
  for (const run of runs) {
    const above = joined.find((other) => other.x === run.x && other.width === run.width && other.y + other.height === run.y);
    if (above) above.height += SQUARE;
    else joined.push(run);
  }
  for (const box of joined) {
    box.width = Math.min(box.width, canvas.width - box.x);
    box.height = Math.min(box.height, canvas.height - box.y);
  }
  return joined;
}

/** @param {Frame} frame @param {Part} part @param {number} [scale] */
async function encode({ canvas }, part, scale = 1) {
  const copy = new OffscreenCanvas(Math.max(1, Math.round(part.width * scale)), Math.max(1, Math.round(part.height * scale)));
  copy.getContext('2d')?.drawImage(canvas, part.x, part.y, part.width, part.height, 0, 0, copy.width, copy.height);
  return new Uint8Array(await (await copy.convertToBlob({ type: 'image/webp', quality: QUALITY })).arrayBuffer());
}

/** Cuts a part in two until each half is small enough. @param {Frame} frame @param {Part} part @param {number} most @returns {Promise<{part: Part, bytes: Uint8Array}[]>} */
async function cut(frame, part, most) {
  const bytes = await encode(frame, part);
  const { x, y, width, height } = part;
  if (bytes.length + PLACE_BYTES <= most || Math.max(width, height) <= SQUARE / 2) return [{ part, bytes }];
  const across = Math.ceil(width / 2), down = Math.ceil(height / 2);
  const halves = width > height
    ? [{ x, y, width: across, height }, { x: x + across, y, width: width - across, height }]
    : [{ x, y, width, height: down }, { x, y: y + down, width, height: height - down }];
  return (await Promise.all(halves.map((half) => cut(frame, half, most)))).flat();
}

/** Puts the parts in as few messages as they fit in. @param {{part: Part, bytes: Uint8Array}[]} parts @param {number} most */
function pack(parts, most) {
  /** @type {{size: number, parts: (Part & {data: string})[]}[]} */
  const pieces = [];
  for (const { part, bytes } of parts.sort((a, b) => b.bytes.length - a.bytes.length)) {
    const size = bytes.length + PLACE_BYTES;
    let piece = pieces.find((other) => other.size + size <= most);
    if (!piece) pieces.push((piece = { size: 0, parts: [] }));
    piece.size += size;
    piece.parts.push({ ...part, data: toBase64(bytes) });
  }
  // Smallest first. A message that comes after a later one is ignored, and a relay that refuses the big ones may be quicker than one that takes them.
  return pieces.sort((a, b) => a.size - b.size);
}

/** What one device gets to see of a check. */
export class PictureSender {
  /** @param {import('./room.js').Connection} connection */
  constructor(connection) {
    this.connection = connection;
    this.number = 0;
    this.sentAt = 0;
    this.pressedAt = 0;
    this.pieceBytes = PIECE_BYTES;
    /** Whether to use every relay, because the usual two don't seem to reach the device. */
    this.isEverywhere = false;
    /** @type {any} */
    this.timer = undefined;
    /** @type {any} */
    this.lostTimer = undefined;
    this.busy = Promise.resolve();
    /** The Handoff being looked at. @type {string | undefined} */
    this.id = undefined;
    /** Which of the device's requests the pictures answer, or 0 for an older page. */
    this.view = 0;
    /** @type {Frame | undefined} */
    this.newest = undefined;
    /** What the device said it shows. @type {Sent | undefined} */
    this.shown = undefined;
    /** What it hasn't said that about yet. @type {Sent[]} */
    this.going = [];
    this.isUnsure = false;
    this.losses = 0;
    /** The last picture that counted as lost. It may still come, so no parts are sent until the device shows a later one. */
    this.lastLost = 0;
  }

  /**
   * Takes note of what the device says.
   * @param {any} message @returns {any} the message to pass on, if any
   */
  hear(message) {
    const { type, phase, view, number } = message ?? {};
    if (type === 'watch' || type === 'unwatch') {
      // A retry of the same request shouldn't restart a slow transfer.
      if (type === 'watch' && message.retry && this.view && message.parts === this.view && message.id === this.id) return message;
      // Asked again while already looking, the page may show nothing any more, and nothing new may come.
      const again = type === 'watch' && this.newest?.message.id === message.id ? this.newest : undefined;
      this.close();
      if (type === 'watch') {
        this.id = message.id;
        this.view = Number.isInteger(message.parts) ? message.parts : 0;
        this.newest = again;
        this.next();
      }
      return message;
    }
    const isCurrent = view === this.view;
    if (this.view && isCurrent && number) this.arrived(number);
    if (type === 'seen') return undefined;
    if (type === 'pointer' && (!this.id || (view !== undefined && !isCurrent))) return undefined;
    if (type === 'pointer' && phase === 'down' && this.view) {
      // Nobody can say what this press was meant for, so it's left out and they see the check afresh.
      if (!isCurrent || !this.shown || this.shown.number !== number) {
        if (!this.waitingFor()) this.isUnsure = true;
        this.next();
        return undefined;
      }
      const { width, height, check } = this.shown.frame.message;
      return { ...message, saw: { width, height, check } };
    }
    if (type === 'text' || (type === 'pointer' && phase === 'up')) this.pressedAt = Date.now();
    return message;
  }

  /** @param {any} message a new picture */
  show(message) {
    this.queue(async () => {
      if (message.id !== this.id) return;
      const frame = await frameOf(message);
      if (message.id === this.id) this.newest = frame;
    });
    this.next();
  }

  /** Nobody is looking any more. */
  close() {
    clearTimeout(this.timer);
    clearTimeout(this.lostTimer);
    this.id = this.newest = this.shown = latest = undefined;
    this.view = this.losses = 0;
    this.going = [];
    this.isUnsure = false;
  }

  /** @param {() => Promise<void>} work */
  queue(work) {
    this.busy = this.busy.then(work).catch((error) => {
      console.warn("Form couldn't send a picture of a check", error);
      if (this.id) this.expect(0);
    });
  }

  next() {
    this.queue(() => this.send());
  }

  waitingFor() {
    return this.going.filter(({ isLost }) => !isLost).length;
  }

  /** @param {number} number the picture the device shows */
  arrived(number) {
    const sent = this.going.find((other) => other.number === number);
    if (!sent) return;
    this.shown = sent;
    this.going = this.going.filter((other) => other.number > number);
    this.losses = 0;
    if (!sent.isEverywhere) this.isEverywhere = false;
    if (!this.waitingFor()) clearTimeout(this.lostTimer);
    this.next();
  }

  /** Waits for word that a picture arrived. @param {number} bytes */
  expect(bytes) {
    clearTimeout(this.lostTimer);
    const wait = LOST_MS + bytes * LOST_MS_PER_BYTE;
    this.lostTimer = setTimeout(() => {
      this.losses++;
      // The first loss may only be a slow line, where more copies would make it slower.
      if (this.losses > 1) this.isEverywhere = true;
      this.pieceBytes = Math.max(LEAST_PIECE_BYTES, this.pieceBytes / 2);
      // One that comes late after all still counts.
      this.lastLost = this.number;
      this.going = this.going.slice(-2).map((sent) => ({ ...sent, isLost: true }));
      this.isUnsure = true;
      this.next();
    }, Math.min(wait * 2 ** this.losses, Math.max(wait * 2, MOST_LOST_MS)));
  }

  /** Sends the newest picture, if there's room for it. */
  async send() {
    const { newest: frame, view, shown, going } = this;
    if (!frame) return;
    const isPressed = view > 0 && Date.now() - this.pressedAt < PRESSED_MS;
    if (this.waitingFor() >= (isPressed ? 2 : 1)) return;
    const last = going.at(-1) ?? shown;
    const changes = last && !this.isUnsure && isLike(last.frame, frame) ? addChanged(last.frame, frame, new Set()) : undefined;
    if (changes && !changes.size) return;
    clearTimeout(this.timer);
    const early = this.connection.isDirect() || isPressed ? 0 : RELAY_MS - (Date.now() - this.sentAt);
    if (early > 0) return void (this.timer = setTimeout(() => this.next(), early));
    if (!view) return this.sendWhole(frame);

    // Parts have to fit whatever the device shows by then: the last picture it told of, or any sent since.
    const base = !this.isUnsure && shown && shown.number > this.lastLost && [shown, ...going].every((other) => isLike(other.frame, frame)) ? shown : undefined;
    const { width, height } = frame.canvas;
    let parts = [{ x: 0, y: 0, width, height }];
    if (base) {
      /** @type {Set<number>} */
      const squares = changes ?? new Set();
      // Include every change along the way, even one the latest picture undoes.
      for (const sent of going) addChanged(base.frame, sent.frame, squares);
      parts = boxes(squares, frame);
    }
    // Before the wait below, during which something else can make it unsure again.
    this.isUnsure = false;
    const pieces = pack((await Promise.all(parts.map((part) => cut(frame, part, this.pieceBytes)))).flat(), this.pieceBytes);
    if (view !== this.view) return;
    const number = ++this.number;
    const { id, text } = frame.message;
    this.sentAt = Date.now();
    this.going.push({ number, frame, isEverywhere: this.isEverywhere, isLost: false });
    pieces.forEach((piece, at) => this.connection.send({
      type: 'picture', id, text, view, number, base: base?.number ?? 0, piece: at, pieces: pieces.length, size: { width, height }, parts: piece.parts,
    }, !this.isEverywhere));
    this.expect(pieces.reduce((sum, { size }) => sum + size, 0));
  }

  /** For an older page. @param {Frame} frame */
  async sendWhole(frame) {
    const { width, height } = frame.canvas;
    this.newest = undefined;
    let bytes = await encode(frame, { x: 0, y: 0, width, height });
    for (let scale = 0.85; !this.connection.isDirect() && bytes.length > OLDER_BYTES && scale > 0.1; scale *= 0.85) bytes = await encode(frame, { x: 0, y: 0, width, height }, scale);
    const { check: _, ...message } = frame.message;
    if (message.id !== this.id) return;
    this.sentAt = Date.now();
    this.connection.send({ ...message, data: toBase64(bytes) }, true);
  }
}
