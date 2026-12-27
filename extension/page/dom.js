/** What a person would see on the page, and the events their mouse and keyboard would cause. */
(() => {
  const form = globalThis.__form;
  if (form.shown) return;

  const clean = (/** @type {string | null | undefined} */ text) =>
    (text ?? '').replace(/[\u200b\u200c\ufeff]/g, '').replace(/\s+/g, ' ').trim();

  /** Whether an element takes up space on the page. */
  const visible = (/** @type {Element} */ element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden';
  };

  /**
   * Oracle's chat box, whose message and résumé fields go to a chatbot and not the employer. It's
   * matched by its exact name because some employers run the whole application as a chat.
   */
  const inChat = (/** @type {Element} */ element) => Boolean(element.closest('ai-assistant-container, ai-assistant-widget'));

  /** Whether a person could see an element. Traps for bots are usually see-through, clipped or off the page. */
  const shown = (/** @type {Element} */ element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || getComputedStyle(element).visibility !== 'visible') return false;
    let [right, bottom] = [box.right + scrollX, box.bottom + scrollY];
    for (let node = /** @type {Element | null} */ (element); node; node = node.parentElement) {
      const style = getComputedStyle(node);
      // Fade-ins stay at zero in a background tab, so an animated element still counts.
      if (style.opacity === '0' && !node.getAnimations().length) return false;
      if (/^rect\((0|1)px, (0|1)px/.test(style.clip) || /^inset\((50|100)%/.test(style.clipPath)) return false;
      if (node === element) continue;
      const outer = node.getBoundingClientRect();
      if (style.overflow !== 'visible' && style.display !== 'contents' && (outer.width < 2 || outer.height < 2)) return false;
      if (node !== document.documentElement && node !== document.body) {
        right += node.scrollLeft;
        bottom += node.scrollTop;
      }
    }
    return right > 0 && bottom > 0;
  };

  const SILENT = 'script, style, noscript, template, svg, select, textarea, button, [role="button"], [role="listbox"], [role="alert"], [role="log"], [aria-live], [id$="live-region"], [id$="placeholder"]';
  const nameOf = (/** @type {Element} */ element) => `${element.id} ${element.getAttribute('class') ?? ''}`;
  const isError = (/** @type {Element} */ element) => /error|invalid/i.test(nameOf(element));

  /**
   * The text in an element, one entry per line as laid out. `mark` can name an
   * element to put `{mark}` in the list instead of that element's text.
   *
   * @param {Element} root @param {(element: Element) => string | undefined} [mark]
   * @returns {{text?: string, mark?: string}[]}
   */
  const lines = (root, mark) => {
    /** @type {{text?: string, mark?: string}[]} */
    const found = [];
    let fresh = true;
    const walk = (/** @type {Element} */ parent) => {
      for (const child of parent.childNodes) {
        if (child instanceof Text) {
          if (!clean(child.data)) {
            if (!fresh) /** @type {any} */ (found.at(-1)).text += ' ';
            continue;
          }
          if (fresh) found.push({ text: '' });
          /** @type {any} */ (found.at(-1)).text += child.data;
          fresh = false;
        } else if (child instanceof Element) {
          const name = mark?.(child);
          if (name) {
            found.push({ mark: name });
            fresh = true;
            continue;
          }
          if (child.tagName === 'BR') fresh = true;
          if (child.matches(SILENT) || (child.localName.includes('-') && (buttonIn(child) || uploadIn(child))) || !child.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })) continue;
          const alone = !/^(inline|contents)/.test(getComputedStyle(child).display);
          if (isError(child) && !child.querySelector('input, select, textarea')) continue;
          if (alone) fresh = true;
          walk(child);
          if (alone) fresh = true;
        }
      }
    };
    walk(root);
    return found.map((line) => (line.mark ? line : { text: clean(line.text) }));
  };

  const textOf = (/** @type {Element} */ element) => clean(lines(element).map((line) => line.text).join(' '));

  /** The elements an aria attribute points to. @returns {Element[]} */
  const targets = (/** @type {Element} */ element, /** @type {string} */ attribute) =>
    (element.getAttribute(attribute) ?? '')
      .split(/\s+/)
      .flatMap((id) => (id && document.getElementById(id)) || []);

  /** Text of the elements an aria attribute points to. */
  const referenced = (/** @type {Element} */ element, /** @type {string} */ attribute) =>
    clean(targets(element, attribute).map((target) => target.textContent).join(' '));

  /**
   * The layer over a button, if it has one. Workday covers its account buttons with one, and
   * the button underneath does nothing by itself. The layer is what a person presses.
   * @returns {HTMLElement | undefined}
   */
  const layerOver = (/** @type {Element} */ element) =>
    /** @type {any} */ (element.closest('[data-automation-id="click_filter"]') ?? element.parentElement?.querySelector(':scope > [data-automation-id="click_filter"]') ?? undefined);
  const isCovered = (/** @type {Element} */ element) => (layerOver(element) ?? element) !== element;

  const CHOICE = 'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [role="switch"]';
  const BOX = 'textarea, input:not([type]), input[type="text"], input[type="email"], input[type="tel"], input[type="url"], input[type="number"], input[type="password"]';
  const CONTROL = `input, select, textarea, button[aria-haspopup], [role="combobox"], ${CHOICE}`;
  /** The names of elements that hold several questions, rather than being one. */
  const HOLDS_QUESTIONS = /^[a-z][\w.]*-(.*-)?(form|forms|questions|page)$/;
  const shadowOf = (/** @type {Element} */ element) =>
    element.localName.includes('-') && element instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(element) : null;

  /** Everything in an element that matches, including inside the page's own kinds of element. @param {Element | ShadowRoot} root @param {string} selector @returns {any[]} */
  const deep = (root, selector) =>
    [...root.querySelectorAll('*')].flatMap((element) => {
      const shadow = shadowOf(element);
      return [...(element.matches(selector) ? [element] : []), ...(shadow ? deep(shadow, selector) : [])];
    });

  /**
   * The control a page's own kind of element keeps inside itself, where querySelector doesn't
   * look. ADP builds its radio buttons, dropdowns and text boxes this way.
   * @param {Element} element
   * @returns {{kind: 'radio' | 'checkbox' | 'text' | 'picker' | 'finder', control: any, list?: any, label: string} | undefined}
   */
  const partIn = (element) => {
    // One that wraps ordinary controls is only part of the layout.
    if (element.matches(CHOICE) || element.querySelector(CONTROL)) return undefined;
    const root = shadowOf(element);
    if (!root || HOLDS_QUESTIONS.test(element.localName)) return undefined;
    // A box that filters a dropdown's options isn't a question.
    const boxes = deep(root, BOX).filter((box) => box.getAttribute('role') !== 'combobox' && box.type !== 'password');
    const label = () => clean(element.getAttribute('label')) || clean([...element.querySelectorAll(':scope > [slot="label-content"], :scope > [slot="label"]')].map((part) => part.textContent).join(' ')) || clean(deep(root, 'label').map((part) => [...part.childNodes].filter((node) => node instanceof Text).map((node) => node.data).join(' ')).find((text) => clean(text)));
    if (boxes.length) return boxes.length === 1 || /date|phone/.test(element.localName) ? { kind: 'text', control: boxes[0], label: label() } : undefined;
    const lists = deep(root, '[role="listbox"]');
    if (lists.length) {
      const [control] = deep(root, '[aria-expanded]:not(input)');
      const finders = deep(root, 'input[role="combobox"][aria-autocomplete="list"]');
      if (!control && lists.length === 1 && finders.length === 1) return { kind: 'finder', control: finders[0], list: lists[0], label: label() };
      return lists.length === 1 && control ? { kind: 'picker', control, list: lists[0], label: label() } : undefined;
    }
    const choices = deep(root, CHOICE);
    // More than one means it's a whole question, not a choice.
    if (choices.length !== 1) return undefined;
    return { kind: choices[0].matches('[type="radio"], [role="radio"]') ? 'radio' : 'checkbox', control: choices[0], label: label() };
  };

  /**
   * Every element a question could be: those on the page, and those inside an element that holds a
   * whole form. SmartRecruiters keeps its screening questions that way.
   * @param {ParentNode} [root] @returns {any[]}
   */
  const everywhere = (root = document) =>
    [...root.querySelectorAll('*')].flatMap((element) => {
      const shadow = HOLDS_QUESTIONS.test(element.localName) ? shadowOf(element) : null;
      return shadow ? [element, ...everywhere(shadow)] : [element];
    });

  /** The words an element shows from inside itself. ADP's Yes and No are kept there. @param {Element} element */
  const innerText = (element) => {
    const root = shadowOf(element);
    return root ? clean(deep(root, 'label').map((label) => label.textContent).find((text) => clean(text))) : '';
  };

  /** The radio button or checkbox inside an element. @param {Element} element @returns {any} */
  const choiceIn = (element) => {
    const part = partIn(element);
    return part && ['radio', 'checkbox'].includes(part.kind) ? part.control : undefined;
  };

  /** The text box to type in: the element itself, or the one inside it. @param {any} element @returns {any} */
  const boxOf = (element) => {
    const part = partIn(element);
    return part?.kind === 'text' ? part.control : element;
  };

  const PRESSABLE = 'button, input[type="submit"], input[type="button"], a[href], [role="button"]';
  /**
   * The real button inside a page's own kind of button. UKG builds its buttons this way, with
   * the words outside and nothing on the outside that says it's a button.
   * @param {Element} element @returns {any}
   */
  const buttonIn = (element) => {
    if (element.matches(PRESSABLE) || element.querySelector(`${PRESSABLE}, ${CONTROL}`)) return undefined;
    const root = shadowOf(element);
    if (!root || deep(root, CONTROL).length) return undefined;
    const buttons = deep(root, PRESSABLE);
    return buttons.length === 1 ? buttons[0] : undefined;
  };

  /** Every button in part of a page, in order: those that match, and the page's own kinds. @param {ParentNode} root @param {string} selector @returns {any[]} */
  const buttonsWithin = (root, selector) => [...root.querySelectorAll('*')].filter((element) => element.matches(selector) || buttonIn(element));

  /** What a button of either kind says. @param {any} element */
  const buttonText = (element) => {
    const inner = buttonIn(element);
    if (!inner) return clean(element.innerText);
    return clean(inner.innerText) || (inner.querySelector('slot') ? clean(element.innerText) : '') || clean(inner.getAttribute('aria-label'));
  };

  /** The upload a page's own kind of element keeps inside itself. @param {Element} element @returns {HTMLInputElement | undefined} */
  const uploadIn = (element) => {
    if (element.querySelector('input[type="file"]')) return undefined;
    const root = shadowOf(element);
    return root ? deep(root, 'input[type="file"]')[0] : undefined;
  };

  // Chrome sends no focus events in a background tab, so these fill in when it doesn't.
  const focus = (/** @type {HTMLElement} */ element) => {
    let noticed = document.activeElement === element && document.hasFocus();
    const notice = () => (noticed = true);
    element.addEventListener('focus', notice, { once: true });
    element.focus({ preventScroll: true });
    element.removeEventListener('focus', notice);
    if (noticed) return;
    element.dispatchEvent(new FocusEvent('focus'));
    element.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  };

  const blur = (/** @type {HTMLElement} */ element) => {
    let noticed = false;
    const notice = () => (noticed = true);
    element.addEventListener('blur', notice, { once: true });
    element.blur();
    element.removeEventListener('blur', notice);
    if (noticed) return;
    element.dispatchEvent(new FocusEvent('blur'));
    element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  };

  const key = (/** @type {Element} */ element, /** @type {string} */ name) => {
    for (const type of ['keydown', 'keyup']) {
      element.dispatchEvent(new KeyboardEvent(type, { key: name, code: name, bubbles: true, cancelable: true }));
    }
  };

  /** Clicks the way a mouse does: some pages act on the press, others on the click. */
  const press = (/** @type {HTMLElement} */ element) => {
    const box = element.getBoundingClientRect();
    const at = {
      bubbles: true, cancelable: true, composed: true, button: 0, detail: 1,
      clientX: box.x + box.width / 2, clientY: box.y + box.height / 2,
    };
    const pointer = { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    element.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
    element.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
    element.dispatchEvent(new PointerEvent('pointerup', pointer));
    element.dispatchEvent(new MouseEvent('mouseup', at));
    element.click();
  };

  /** Puts text in a box the way typing does, so pages that manage their own state notice. */
  const type = (/** @type {HTMLInputElement | HTMLTextAreaElement} */ input, /** @type {string} */ text) => {
    const name = text.at(-1) ?? 'Backspace';
    const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(input, text);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    input.dispatchEvent(new KeyboardEvent('keyup', { key: name, bubbles: true, cancelable: true }));
  };

  /** Replaces a box's text and moves on to the next one. */
  const setText = (/** @type {HTMLInputElement | HTMLTextAreaElement} */ input, /** @type {string} */ text) => {
    focus(input);
    type(input, text);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    blur(input);
  };

  Object.assign(form, {
    clean, visible, inChat, shown, layerOver, isCovered, deep, everywhere, partIn, choiceIn, innerText, boxOf, buttonIn, buttonsWithin, buttonText, uploadIn, shadowOf, nameOf, isError, lines, textOf, targets, referenced, focus, blur, key, press, type, setText,
  });
})();
