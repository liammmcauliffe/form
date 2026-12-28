/** Draws a brain out of what Form remembers. Every fold is written with real answers, so it fills up as Form learns. */

/** @typedef {'contact' | 'work' | 'conditions' | 'permission' | 'personal' | 'other'} Group */
/** @typedef {{key: string, group: Group, text: string}} Memory */

/** The folds, one bit per letter and one line per row. The small one is for the side panel. @type {Record<number, string>} */
const FOLDS = {
  104: '00000000000000000000000000 00000000000fffff0000000000 000000001fffffffff00000000 00000003ffff87f3fff8000000 0000003fff8003c007ff000000 000001ff800003c0007fe00000 000007f8000003c00007f80000 00001fc0000783c1e000fe0000 00007e001fff83c3fe00ff8000 0001f801ffff83c3ffc0f1e000 0007e00fffff03e1ffc1e0f000 000fc07fe01f03e007c1e0f800 001f00fe000f03f003c1e07e00 003f03f8000f03f003c1f03f00 007c07e03c1f07e00781f01f80 00f80fc0fe1f07c01f83e007c0 01e007c0fe1f0f81ff03e003e0 03c003e07c1e0f03fe07c1c1e0 07c1c1f0003e0f07fc0f83e0f0 0783e0fc007c1f07f01f83e0f0 0783e07f80f81f07801f03e0f8 0f07e01fc1f03f00001f03e078 0f07c00fc1f03f00001f03e07c 0f07c00383e07e003e0f81f07c 0f0783c003e0f803ff1fc1f03c 0f0783e007c1f01ffe1fc1f03c 0f0783e01fc1e07ffc1f81f03c 0f0781f9ff81c0ff000001f03c 0f0780fffe01e3f8000003f03c 0f07c0fff003ffe000000fe07c 0783fff80007ff800fffffc078 0781ffc0003ff000ffffff00f8 03c07f0007ff0007fffff001f0 03e00000fffe001ff8000007e0 00f80007fff000ffc000001fc0 007e003ff80007fe000001ff00 003fe0ff80003ff0000ffffc00 000ffff80003ff800fffffe000 0000ffe001fffe007ffff80000 000003c03ffff001ff80000000 000001c03fff000ff1ffffff00 000001f01f80003f9fffffff80 000000fc000001fe0000000000 0000007f00001ff87fffffffc0 0000001fe003ffe0ffffffffc0 00000007fffffffe0000000000 00000000ffffe0ff7fffffff00 000000000000007fbffffffc00 000000000000007fc000000000 000000000000003ff1fffe0000 000000000000003ff000000000 000000000000001ff800000000 000000000000001ff800000000 000000000000000ffc00000000 000000000000000ffc00000000',
  64: '0000000000000000 000003fffff00000 00007ff871ff0000 0003f0007007e000 000f000c71807800 003c0ffc73f87e00 00f07ffc71fc6380 01c1f018701ce1c0 038780187818f1e0 070f0f18f078f070 0e070f38e3f0e038 1c638038e7e1c718 18f1f070e783871c 18f078e1e003870c 38e230e3c073c70e 38e701c70ff3c38e 38e387c61fe3c38e 18e1ff067c00078e 18f3f80ff0083f0c 1c7f003f01fffc1c 0e0c0ff807f80038 07007fc03f0001f0 03e1f001f801ffc0 00ff801fe07ffe00 000707ff03f00000 000387e00f800000 0001e0007cfffff0 0000f80ff0000000 00001fffbeffffe0 000000001f000000 000000001fdffc00 000000000fc00000 000000000fe00000 0000000007e00000',
};
/** The outline without the round part at the back and the stem, on a sheet 100 wide and 80 tall. */
const TOP = new Path2D('M5 41C2 27 13 11 31 5.5C47 .5 68 1.5 80 9.5C92 17.5 98.5 30 96.5 42C95 51 88 54.5 78 55C70 55.5 65 57 60 60.5C54 66 42 69.5 33 67C26 65 22.5 60.5 22 55.5C13 56.5 6 50.5 5 41Z');
/** The middle of each fold, and what's kept there. @type {[number, number, Group][]} */
const SEATS = [
  [13, 28, 'contact'], [50, 55, 'personal'], [88, 22, 'permission'], [52, 8, 'work'], [80, 65, 'other'], [29, 42, 'contact'], [69, 32, 'conditions'], [33, 14, 'contact'],
  [90, 43, 'permission'], [33, 61, 'other'], [72, 11, 'conditions'], [46, 30, 'work'], [60, 72, 'other'], [72, 49, 'personal'], [12, 46, 'contact'],
];
const BACK = 4;
const STEM = 12;
const NOISE = '/|+=<>*#%:;';
const FONT = '"JetBrains Mono", ui-monospace, Menlo, monospace';

/** @param {string} light @param {string} dark */
const shade = (light, dark) => (matchMedia('(prefers-color-scheme: dark)').matches ? dark : light);

/**
 * @param {HTMLCanvasElement} canvas
 * @param {(key: string | undefined, group: Group) => void} [onChoose] called when a fold is clicked
 */
export function drawBrain(canvas, onChoose) {
  const brush = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** @type {{c: number, r: number, seat: number, glyph: string, key?: string, far: number}[]} */
  let cells = [];
  /** @type {number[]} */
  let owners = [];
  /** @type {Memory[]} */
  let memories = [];
  let cols = 0;
  let rows = 0;
  let next = 0;
  let known = '';
  /** When each fold last changed, so its letters can settle into place. @type {number[]} */
  const changed = SEATS.map(() => -1e9);
  /** @type {{key?: string, group?: Group}} */
  let lit = {};

  /** Which fold a spot belongs to. @param {number} x @param {number} y */
  const ownerOf = (x, y) => {
    if (!brush.isPointInPath(TOP, x, y) && y >= 56) return y > 55 && x > 66 + (y - 66) * 0.2 ? BACK : x > 51 ? STEM : 9;
    let nearest = 0;
    let least = Infinity;
    SEATS.forEach(([a, b], seat) => {
      const distance = Math.hypot(x - a, (y - b) * 1.2);
      if (seat !== BACK && seat !== STEM && distance < least) [nearest, least] = [seat, distance];
    });
    return nearest;
  };

  /** What's written in each fold: its group's memories, shared out between the group's folds. */
  const written = () => {
    const seats = SEATS.map(() => /** @type {{glyph: string, key: string}[]} */ ([]));
    /** @type {Record<string, number>} */
    const count = {};
    for (const { key, group, text } of memories) {
      const own = SEATS.flatMap(([, , name], seat) => (name === group ? [seat] : []));
      const turn = (count[group] = (count[group] ?? -1) + 1);
      seats[own[turn % own.length]].push(...[...`${text.toUpperCase()}  `].map((glyph) => ({ glyph, key })));
    }
    return seats;
  };

  const plan = () => {
    brush.setTransform(1, 0, 0, 1, 0, 0);
    const sheet = FOLDS[cols].split(' ').map((row) => [...row].map((digit) => parseInt(digit, 16).toString(2).padStart(4, '0')).join(''));
    rows = sheet.length;
    const on = (/** @type {number} */ c, /** @type {number} */ r) => sheet[r]?.[c] === '1';
    const at = SEATS.map(() => 0);
    const words = written();
    cells = [];
    owners = Array.from({ length: cols * rows }, (_, index) => {
      const c = index % cols;
      const r = Math.floor(index / cols);
      const x = ((c + 0.5) * 100) / cols;
      const y = ((r + 0.5) * 80) / rows;
      if (!on(c, r)) return brush.isPointInPath(TOP, x, y) ? ownerOf(x, y) : -1;
      const seat = ownerOf(x, y);
      const letter = words[seat].length ? words[seat][at[seat]++ % words[seat].length] : undefined;
      cells.push({ c, r, seat, glyph: letter?.glyph ?? '·', key: letter?.key, far: Math.hypot(x - SEATS[seat][0], y - SEATS[seat][1]) });
      return seat;
    });
  };

  const draw = () => {
    const wide = canvas.clientWidth;
    if (!wide) return;
    const wanted = wide < 420 ? 64 : 104;
    if (wanted !== cols) {
      cols = wanted;
      plan();
      canvas.style.aspectRatio = String(cols / (rows * 1.5));
    }
    const scale = Math.min(3, devicePixelRatio || 1);
    const w = wide / cols;
    const h = w * 1.5;
    canvas.width = Math.round(wide * scale);
    canvas.height = Math.round(h * rows * scale);
    brush.setTransform(scale, 0, 0, scale, 0, 0);
    brush.font = `800 ${w / 0.6}px ${FONT}`;
    brush.textAlign = 'center';
    brush.textBaseline = 'middle';
    const now = performance.now();
    let busy = false;
    for (const { c, r, seat, glyph, key, far } of cells) {
      const isLit = key !== undefined && (lit.key ? key === lit.key : lit.group === SEATS[seat][2]);
      const age = still ? 1 : (now - changed[seat] - far * 16) / 150;
      if (age < 1) busy = true;
      if (isLit) {
        brush.fillStyle = shade('#1b35ff', '#ff6a4d');
        brush.fillRect(c * w, r * h, w + 0.4, h + 0.4);
      }
      brush.fillStyle = isLit ? shade('#ffffff', '#0d1030') : key === undefined ? shade('#c9806b', '#5d64a0') : shade('#1b35ff', '#9aa8ff');
      brush.fillText(age >= 0 && age < 1 ? NOISE[(c * 7 + r * 13 + Math.floor(now / 50)) % NOISE.length] : glyph, (c + 0.5) * w, (r + 0.5) * h);
    }
    if (busy) next = requestAnimationFrame(draw);
  };
  const redraw = () => {
    cancelAnimationFrame(next);
    draw();
  };

  /** The memory under the pointer. @param {MouseEvent} event */
  const under = ({ offsetX, offsetY }) => {
    const c = Math.floor((offsetX / canvas.clientWidth) * cols);
    const r = Math.floor((offsetY / canvas.clientHeight) * rows);
    const seat = owners[r * cols + c] ?? -1;
    if (seat < 0) return null;
    return { key: cells.find((cell) => cell.c === c && cell.r === r)?.key, group: SEATS[seat][2] };
  };
  if (onChoose) {
    canvas.addEventListener('pointermove', (event) => light(under(event) ?? {}));
    canvas.addEventListener('pointerleave', () => light({}));
    canvas.addEventListener('click', (event) => {
      const found = under(event);
      if (found) onChoose(found.key, found.group);
    });
  }
  new ResizeObserver(redraw).observe(canvas);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
  void document.fonts.load(`800 12px ${FONT}`).then(redraw);

  /** Lights up one memory, or a whole group. @param {{key?: string, group?: Group}} wanted */
  function light(wanted) {
    if (wanted.key === lit.key && wanted.group === lit.group) return;
    lit = wanted;
    redraw();
  }

  return {
    light,
    /** @param {Memory[]} now */
    show(now) {
      const text = JSON.stringify(now);
      if (text === known) return;
      known = text;
      const before = written().map((seat) => seat.map(({ glyph }) => glyph).join(''));
      memories = now;
      written().forEach((seat, index) => {
        if (seat.map(({ glyph }) => glyph).join('') !== before[index]) changed[index] = performance.now();
      });
      if (cols) plan();
      redraw();
    },
  };
}
