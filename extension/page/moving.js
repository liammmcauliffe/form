/**
 * Tells a decoration that never stops moving, such as a scripted background, from a page that's
 * still at work. Waiting for the first is pointless, and reading during the second is wrong, so
 * anything in doubt counts as a page at work, and Form waits for it as long as it ever does.
 */
(() => {
  const form = globalThis.__form;
  if (form.countsAsChange) return;
  const { visible, shown } = form;

  /** Nearly twice as long as settle() waits, so a spinner has been waited out before it could pass for a decoration. */
  const ENDLESS_MS = 15_000;
  /** Something that rests this long has stopped. If it moves again, that's a new movement. */
  const REST_MS = 1000;
  /** What starts moving this soon after a press or an answer is taken for the page's reply to it. */
  const REPLY_MS = 3000;

  /** Looking at more moving elements than this would itself take a while, so Form just waits. */
  const MOST = 300;

  /** The attributes that only change how a drawing looks. */
  const DRAWING = /^(?:d|points|transform|gradientTransform|viewBox|offset|width|height|[xy][12]?|c[xy]|f[xy]|r[xy]?|(?:fill|stroke|stop|flood)(?:-[a-z]+)*|opacity|filter|mask|clip-path)$/;
  /** The styles that only change how an element looks or where it's drawn. A width isn't one: progress bars grow. */
  const LOOKS = /^(?:transform|translate|rotate|scale|perspective|offset|opacity|filter|backdrop-filter|color|background|box-shadow|text-shadow|left|right|top|bottom|inset|border-radius|will-change|clip-path)(?:-|$)/;
  const CONTROLS = 'input:not([type=hidden], [type=search], [type=submit], [type=button]), select, textarea, [role=combobox], [contenteditable=true]';
  const BESIDE_THE_POINT = 'header, nav, footer, [role=search], [role=banner], [role=navigation], [role=contentinfo], [id*=cookie i], [class*=cookie i], [class*=newsletter i], [class*=search i]';
  const MATTERS = 'input, select, textarea, button, a, label, iframe, dialog, progress, output, [contenteditable], [tabindex="0"], [onclick], [aria-live], [aria-busy]';
  const NAMED = ['spinner', 'loading', 'loader', 'progress', 'skeleton', 'error', 'invalid', 'modal'].map((name) => `[class*=${name} i], [id*=${name} i]`).join(', ');
  const INSIDE = `${MATTERS}, ${NAMED}, [role]:not([role=img], [role=presentation], [role=none])`;
  const AROUND = `${MATTERS}, ${NAMED}, ${['alert', 'alertdialog', 'button', 'combobox', 'dialog', 'link', 'listbox', 'log', 'progressbar', 'status', 'timer'].map((role) => `[role=${role}]`).join(', ')}`;
  /** The same signs of work as look() goes by. */
  const BUSY = '[aria-busy=true], [class*=spinner i], [class*=loading i]';

  /** @typedef {{first: number, last: number, isReply: boolean, address: string, parent?: Element | null, place?: string}} Movement */
  /** @type {WeakMap<Node, Movement>} */
  const movements = new WeakMap();
  /** What has moved for long enough that it may be a decoration. @type {Set<Element>} */
  const endless = new Set();

  let acted = -Infinity;
  for (const type of ['pointerdown', 'click', 'input', 'change', 'keydown', 'submit', 'drop']) {
    addEventListener(type, () => void (acted = Date.now()), { capture: true, passive: true });
  }

  /** The whole drawing an element is part of, or else the element itself. @param {Element} element @returns {Element} */
  const wholeOf = (element) => {
    let whole = element;
    for (let svg = element.closest('svg'); svg; svg = svg.parentElement?.closest('svg') ?? null) whole = svg;
    return whole;
  };

  /** What the page is using it for, as far as that shows apart from its movement. Empty if nobody can see it. @param {any} whole */
  const placeOf = (whole) => {
    const parent = whole.parentElement;
    if (!parent?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return '';
    const styles = [...whole.style].filter((/** @type {string} */ name) => !LOOKS.test(name)).map((/** @type {string} */ name) => `${name}:${whole.style.getPropertyValue(name)}`);
    return JSON.stringify([shown(parent), styles]);
  };

  /** Whether a change is only a movement. @param {MutationRecord} record */
  const isMovement = ({ type, target, attributeName }) =>
    type === 'attributes' && (attributeName === 'style' || (target instanceof SVGElement && DRAWING.test(attributeName ?? '')));

  /** Notes a change, and says whether settle() has to wait for it. It runs on every change, so it looks at the page once for each long movement at most. @param {MutationRecord} record @param {number} now */
  const countsAsChange = (record, now) => {
    const element = /** @type {Element} */ (record.target);
    if (!isMovement(record)) {
      // It has changed in another way, so it has to prove itself again.
      movements.delete(element);
      return true;
    }
    let movement = movements.get(element);
    if (!movement || now - movement.last > REST_MS) {
      movements.set(element, (movement = { first: now, last: now, isReply: now - acted < REPLY_MS, address: location.href }));
    }
    movement.last = now;
    if (movement.isReply || now - movement.first < REST_MS) return true;
    // Compared later, so that something hidden until the page is at work isn't taken for a decoration.
    if (movement.place === undefined) {
      const whole = wholeOf(element);
      movement.parent = whole.parentElement;
      movement.place = whole.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ? placeOf(whole) : '';
    }
    if (!movement.place || now - movement.first < ENDLESS_MS) return true;
    if (!endless.has(element)) {
      if (endless.size > 500) for (const other of endless) if (now - (movements.get(other)?.last ?? 0) > REST_MS) endless.delete(other);
      endless.add(element);
    }
    return false;
  };

  /** Whether an element, or the layer it's on, is in front of a question or the middle of the window. @param {Element} whole @param {Element[]} controls */
  const covers = (whole, controls) => {
    const isInFront = (/** @type {number} */ x, /** @type {number} */ y, /** @type {Element | undefined} */ control) => {
      const front = document.elementFromPoint(x, y);
      if (!front || !(whole.contains(front) || front.contains(whole)) || (control && front.contains(control))) return false;
      if (control) return true;
      for (let node = /** @type {Element | null} */ (whole); node; node = node.parentElement) if (getComputedStyle(node).position === 'fixed') return true;
      return false;
    };
    return isInFront(innerWidth / 2, innerHeight / 2, undefined) || controls.some((control) => {
      const box = control.getBoundingClientRect();
      return isInFront(box.x + box.width / 2, box.y + box.height / 2, control);
    });
  };

  /** Whether anything on the page points to an element or to something around it. @param {Element} whole @param {Set<string>} pointedTo */
  const isPointedTo = (whole, pointedTo) => {
    for (let node = /** @type {Element | null} */ (whole); node; node = node.parentElement) if (node.id && pointedTo.has(node.id)) return true;
    return [...whole.querySelectorAll('[id]')].some(({ id }) => pointedTo.has(id));
  };

  /**
   * What has kept moving in the last `quietMs`, once nothing else changes: nothing, only
   * decorations on a page that has its questions, or something that may mean the page is at work.
   * @param {number} quietMs @returns {'decoration' | 'page' | undefined}
   */
  const stillMoving = (quietMs) => {
    const now = Date.now();
    /** @type {[Element, Movement][]} */
    const recent = [];
    for (const element of endless) {
      const movement = movements.get(element);
      if (!element.isConnected || !movement || now - movement.last > REST_MS) endless.delete(element);
      else if (now - movement.last <= quietMs) recent.push([element, movement]);
    }
    if (recent.length > MOST) return 'page';

    /** Each with its place. @type {Map<Element, string>} */
    const moving = new Map();
    let isSame = true;
    for (const [element, movement] of recent) {
      const whole = wholeOf(element);
      const place = moving.get(whole) ?? placeOf(whole);
      if (movement.address === location.href && whole.parentElement === movement.parent && place === movement.place) {
        moving.set(whole, place);
        continue;
      }
      // The page has gone on to its next part, or has put this to another use, so it has to prove itself again.
      endless.delete(element);
      if (movement.address === location.href) movements.delete(element);
      else movements.set(element, { first: now, last: now, isReply: false, address: location.href });
      isSame = false;
    }
    if (!isSame) return 'page';
    if (!moving.size) return undefined;

    const controls = [...document.querySelectorAll(CONTROLS)].filter((control) => !control.closest(BESIDE_THE_POINT) && visible(control));
    if (!controls.length || [...document.querySelectorAll(BUSY)].some(visible)) return 'page';
    const inView = controls.filter((control) => {
      const { top, bottom } = control.getBoundingClientRect();
      return bottom > 0 && top < innerHeight;
    }).slice(0, 20);
    const pointers = ['aria-describedby', 'aria-labelledby', 'aria-controls', 'aria-owns', 'aria-errormessage', 'aria-details'];
    const pointedTo = new Set([...document.querySelectorAll(pointers.map((name) => `[${name}]`).join())]
      .flatMap((element) => pointers.flatMap((name) => (element.getAttribute(name) ?? '').split(/\s+/))));
    const isDecoration = (/** @type {Element} */ whole) =>
      !whole.matches(INSIDE) && !whole.querySelector(INSIDE) && !whole.closest(AROUND) && !isPointedTo(whole, pointedTo) && !covers(whole, inView);
    return [...moving.keys()].every(isDecoration) ? 'decoration' : 'page';
  };

  Object.assign(form, { countsAsChange, stillMoving });
})();
