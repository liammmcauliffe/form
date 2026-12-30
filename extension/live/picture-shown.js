/** The picture of a CAPTCHA on the device someone solves it on. picture-sender.js is the other end. */

/** @param {string} data @returns {Promise<HTMLImageElement>} */
const load = (data) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = reject;
  image.src = `data:image/webp;base64,${data}`;
});

// A card can be closed and opened again while its old messages are still arriving.
let nextView = 0;

export class ShownPicture {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    /** Which request the pictures have to answer. */
    this.view = 0;
    /** The picture on show. An older Extension doesn't number them, so then it's 0. */
    this.number = 0;
    /** Pictures that are partly here, by number. @type {Map<number, Map<number, any>>} */
    this.coming = new Map();
    this.heard = 0;
    this.drawn = 0;
  }

  /** Starts afresh. What was sent before doesn't count any more, however late it comes. @returns {number} what to ask with */
  ask() {
    this.number = 0;
    this.coming.clear();
    this.drawn = this.heard;
    return this.view = ++nextView;
  }

  /** Changes the picture all at once, when every piece is here. @param {any} message @returns {Promise<boolean>} whether it did */
  async add(message) {
    if (!message.parts) return !this.number && this.addWhole(message);
    const { view, number, base, piece, pieces, size } = message;
    const isUseful = () => view === this.view && number > this.number;
    if (!isUseful()) return false;
    const here = this.coming.get(number) ?? new Map();
    this.coming.set(number, here.set(piece, message.parts));
    // The sender can have two pictures in flight after a press. Older incomplete
    // retries mustn't accumulate for as long as the connection keeps losing pieces.
    if (this.coming.size > 2) this.coming.delete(Math.min(...this.coming.keys()));
    if (!this.coming.has(number) || here.size < pieces) return false;
    const parts = await Promise.all([...here.values()].flat().map(async (part) => ({ ...part, image: await load(part.data) })));
    // A newer one may have been quicker.
    const { canvas } = this;
    if (!isUseful() || base > this.number || (base && (canvas.width !== size.width || canvas.height !== size.height))) return false;
    if (!base) Object.assign(canvas, size);
    for (const { image, x, y, width, height } of parts) canvas.getContext('2d')?.drawImage(image, x, y, width, height);
    this.number = number;
    for (const other of [...this.coming.keys()]) if (other <= number) this.coming.delete(other);
    return true;
  }

  /** From an older Extension. @param {any} message */
  async addWhole({ data }) {
    const heard = ++this.heard;
    const image = await load(data);
    if (this.number || heard <= this.drawn) return false;
    this.drawn = heard;
    Object.assign(this.canvas, { width: image.naturalWidth, height: image.naturalHeight });
    this.canvas.getContext('2d')?.drawImage(image, 0, 0);
    this.number = 0;
    return true;
  }
}
