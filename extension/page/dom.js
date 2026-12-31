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
  const inChat = (/** @type {Element} */ element) => Boolean(element.closest('ai-assistant-container, ai-assistant-widget, ph-chatbot, ph-chatbot-widget, [data-ph-id="ph-chatbot"], #chatbot-widget, .chatbot-widget, [aria-label="Chatbot" i], [placeholder="Enter text to search for help guides" i]'));

  /** What each form on the page says, by form. Laying that text out again for every question in it is slow. @type {() => Map<HTMLElement, string>} */
  const copies = form.onceWhileLooking(() => new Map());
  const copyOf = (/** @type {HTMLElement} */ area) => {
    const known = copies();
    const copy = known.get(area) ?? clean(area.innerText);
    known.set(area, copy);
    return copy;
  };

  /**
   * Whether an element belongs to a career site's job search or its job alerts, which sit beside a
   * job and aren't part of applying. A search inside another form may well be a question.
   */
  const isJobSearch = (/** @type {Element} */ element) => {
    if (element.matches('input[readonly], textarea[readonly]') &&
        /link to this job/i.test([element.getAttribute('aria-label'), ...[...(/** @type {HTMLInputElement} */ (element).labels ?? [])].map((label) => label.textContent)].join(' '))) return true;
    if (element.matches('input,select,[role=checkbox],[role=switch]') &&
        element.closest('[id*=cookie i], [class*=cookie i], [id*=onetrust i], [id*=language-switch i], [class*=language-switch i], [class*=share-job i]')) return true;
    const area = /** @type {HTMLElement | null} */ (element.closest('form,[role=form],[class*=job-alert i],[id*=jobAlert i],[class*=newsletter i]'));
    if (area && !area.querySelector('input[type=file],input[type=password],[autocomplete=given-name][required] ~ [autocomplete=family-name][required]')) {
      const copy = copyOf(area);
      if (area.matches('form[action*="auto_join" i], [class*=job-alert i], [id*=jobAlert i], [class*=newsletter i]') ||
          /^(?:sign up for job alerts?|join our mailing list|subscribe to (?:our |the )?newsletter|create (?:a )?job alert)\b|\bsend me jobs!?\s*$/i.test(copy) ||
          /\b(?:talk to us about|contact us)\b/i.test(copy) && /\b(?:what can we help you with|comments ?\/ ?questions|send message)\b/i.test(copy) ||
          area.querySelector('input[type=search]') && !area.querySelector('textarea,input:not([type=hidden],[type=search],[type=submit],[type=button])')) return true;
    }
    if (element.matches('input[type=search]') && element.closest('header,nav,[role=banner]')) return true;
    const names = [element.getAttribute('aria-label'), ...[...(/** @type {HTMLInputElement} */ (element).labels ?? [])].map(textOf)].map(clean).filter(Boolean);
    if (element.matches('input[type=checkbox]') && names.some((name) => /^show (?:the )?map$/i.test(name))) return true;
    // The language the site is shown in. One that's asked beside other questions is a question.
    if (element.matches('select') && (names.length ? names : [element.getAttribute('name') ?? '']).every((name) => /^(?:(?:select|choose|change|site|page) )?(?:your )?(?:language|locale)$/i.test(name)) &&
        !element.closest('form,[role=form],fieldset')?.querySelector('textarea, input:not([type=hidden], [type=submit], [type=button], [type=search])')) return true;
    if (/^(?:kwopt|fbcs_locales(?:SelectAll)?|customFilter_filter\d+)$/i.test(element.getAttribute('name') ?? '') &&
        element.closest('form[action*="search" i], #search-wrapper, [id*="jobsearch" i], [class*="jobsearch" i]')) return true;
    if (element.matches('input[type=file]:not([required]):not([aria-required=true])') && !visible(element) &&
        /\/sites\/[^/]+\/job\/[^/]+\/?$/i.test(location.pathname) && !element.closest('form, [role=dialog], dialog') &&
        /^(?:file|skip to main content)?$/i.test(clean(element.getAttribute('aria-label'))) &&
        !element.getAttribute('aria-labelledby') && !/** @type {HTMLInputElement} */ (element).labels?.length) return true;
    // Eightfold keeps a hidden résumé matcher on job descriptions, separate from the application.
    if (element.matches('input[type=file]') && !visible(element) && /^\/careers\/job\//i.test(location.pathname) &&
        !element.closest('form, [role=dialog], dialog') && !element.getAttribute('aria-label') &&
        document.querySelector('a[href*="/careers/apply"], [data-test-id*="apply" i]')) return true;
    if (element instanceof HTMLInputElement && [...(element.labels ?? [])].some((label) => /^select how often \(in days\) to receive an alert/i.test(clean(label.textContent)))) return true;
    if (element.closest('#search-filters, .job-search-filters, #job-search-form, #searchFilter, .job-alert-form, ph-subscribe, ph-job-alerts, [data-ph-id="ph-subscribe"], [aria-label="Save job" i], [aria-label^="Save this job" i]')) return true;
    if (element.closest('form[action*="/search" i], form[action*="/subscribe" i], form[role=search], [class~="savesearch"], [class~="emailsubscribe-form"]')) return true;
    return !element.closest('form') && Boolean(element.closest('[role=search]'));
  };

  // Fade-ins stay at zero in a background tab, so an animated element still counts.
  const seesThrough = (/** @type {Element} */ element, /** @type {CSSStyleDeclaration} */ style) =>
    (style.opacity === '0' && !element.getAnimations().length) ||
    /^rect\((0|1)px, (0|1)px/.test(style.clip) || /^inset\((50|100)%/.test(style.clipPath);

  /** What insideOf() has worked out, which holds only while nothing can change. @type {() => Map<Element, {left: number, top: number} | null>} */
  const worked = form.onceWhileLooking(() => new Map());
  /**
   * How far everything in an element is scrolled away, or null if the element hides what's in it.
   * Questions share most of what they're in, so it's worked out once for all of them.
   * @param {Element | null} element @returns {{left: number, top: number} | null}
   */
  const insideOf = (element) => {
    if (!element) return { left: 0, top: 0 };
    const known = worked();
    const earlier = known.get(element);
    if (earlier !== undefined) return earlier;
    const look = () => {
      const style = getComputedStyle(element);
      if (seesThrough(element, style)) return null;
      const box = element.getBoundingClientRect();
      if (style.overflow !== 'visible' && style.display !== 'contents' && (box.width < 2 || box.height < 2)) return null;
      const outer = insideOf(element.parentElement);
      if (!outer || element === document.documentElement || element === document.body) return outer;
      return { left: outer.left + element.scrollLeft, top: outer.top + element.scrollTop };
    };
    const now = look();
    known.set(element, now);
    return now;
  };

  /** Whether a person could see an element. Traps for bots are usually see-through, clipped or off the page. */
  const shown = (/** @type {Element} */ element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    const style = getComputedStyle(element);
    if (style.visibility !== 'visible' || seesThrough(element, style)) return false;
    const outer = insideOf(element.parentElement);
    return outer !== null && box.right + scrollX + outer.left > 0 && box.bottom + scrollY + outer.top > 0;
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
      .flatMap((id) => (id && /** @type {Document | ShadowRoot} */ (element.getRootNode()).getElementById?.(id)) || []);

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
  const BOX = 'input[type="month"], input[type="date"], textarea, input:not([type]), input[type="text"], input[type="email"], input[type="tel"], input[type="url"], input[type="number"], input[type="password"]';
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
    // Free-entry job titles and companies can suggest values without requiring a selection.
    if (element.matches('spl-input, spl-autocomplete, spl-typeahead') && !deep(root, '[role="listbox"]').length) {
      const inputs = deep(root, 'input[role="combobox"]:not([type=password])');
      if (inputs.length === 1 && inputs[0].getAttribute('aria-autocomplete') !== 'list') {
        return { kind: 'text', control: inputs[0], label: clean(element.getAttribute('label') || inputs[0].getAttribute('aria-label')) };
      }
    }
    const boxes = deep(root, BOX).filter((box) => box.getAttribute('role') !== 'combobox' && box.type !== 'password');
    const label = () => clean(element.getAttribute('label')) || clean([...element.querySelectorAll(':scope > [slot="label-content"], :scope > [slot="label"]')].map((part) => part.textContent).join(' ')) || clean(deep(root, 'label').map((part) => [...part.childNodes].filter((node) => node instanceof Text).map((node) => node.data).join(' ')).find((text) => clean(text)));
    if (boxes.length) return boxes.length === 1 || /date|phone/.test(element.localName) ? { kind: 'text', control: boxes[0], label: label() } : undefined;
    const lists = deep(root, '[role="listbox"]');
    // Some autocompletes create their menu only after the first keystroke.
    if (!lists.length && element.matches('spl-autocomplete, spl-input, spl-typeahead')) {
      const inputs = deep(root, 'input[role="combobox"][aria-autocomplete="list"]');
      if (inputs.length === 1) return { kind: 'finder', control: inputs[0], label: label() };
    }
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
  const buttonsWithin = (root, selector) => [...root.querySelectorAll('*')].flatMap((element) => {
    // A form or footer can contain several actions. Keep the individual controls and their names.
    if (HOLDS_QUESTIONS.test(element.localName) || /^sr-.*-(?:footer|actions|navigation)$/.test(element.localName)) {
      const shadow = shadowOf(element);
      if (shadow) return buttonsWithin(shadow, selector);
    }
    return element.matches(selector) || buttonIn(element) ? [element] : [];
  });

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
    input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: input.getAttribute('role') === 'combobox', data: text, inputType: 'insertText' }));
    input.dispatchEvent(new KeyboardEvent('keyup', { key: name, bubbles: true, cancelable: true }));
  };

  /** Replaces a box's text and moves on to the next one. */
  const setText = (/** @type {HTMLInputElement | HTMLTextAreaElement} */ input, /** @type {string} */ text) => {
    focus(input);
    type(input, text);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    blur(input);
  };

  const NOTICE = /\b(?:by (?:clicking|pressing|tapping|selecting|continuing|applying|submitting|signing (?:up|in)|registering|creating)|al (?:continuar|enviar|aplicar|hacer clic|registrarte))\b.{0,170}?\b(?:agree|acknowledge|accept|consent|(?=processed as per)|aceptas?|consientes?)\b.{0,150}?(?:privacy|terms (?:of|and)|data protection|processed as per|privacidad|términos|datos personales)[^.!?]{0,180}[.!?]?/gi;
  /** The button a notice names, as in "By clicking “Submit application”, you agree…". */
  const NAMED = /^[Bb]y (?:clicking|pressing|tapping|selecting)(?: on)?(?: the)? (?:["“'‘]([^"”’]{2,60})["”'’]|([A-Z][\w-]*(?: [\w-]+){0,4}?)(?= button\b|,| (?:below|above|you|I)\b))/;
  const spoken = (/** @type {string} */ text) => clean(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  /**
   * The notice that pressing a button accepts, if any. A policy link beside a button grants nothing,
   * and a notice that names one button says nothing about the others.
   * @param {HTMLElement | undefined} button @param {string} [kind] what the button does, as far as this frame can tell
   * @returns {{text: string, onSubmit: boolean}} `onSubmit`: it only counts if the button sends the application
   */
  form.noticeOn = (button, kind = '') => {
    if (!button) return { text: '', onSubmit: false };
    const scope = /** @type {HTMLElement} */ (button.closest('form,dialog,[role=dialog],[role=form],main') ?? document.body);
    const label = spoken(buttonText(button) || /** @type {any} */ (button).value || button.getAttribute('aria-label') || '');
    const labels = [...scope.querySelectorAll('button, input[type=submit], input[type=button], a, [role=button]')]
      .filter((other) => other !== button && visible(other)).map((/** @type {any} */ other) => spoken(buttonText(other) || other.value || ''));
    for (const [text] of clean(scope.innerText).matchAll(NOTICE)) {
      const match = NAMED.exec(text);
      const named = spoken(match?.[1] ?? match?.[2] ?? '');
      if (named && named !== label && !` ${label} `.includes(` ${named} `) && labels.includes(named)) continue;
      const isNamed = named !== '' && (named === label || ` ${label} `.includes(` ${named} `));
      if (!isNamed && /^by (?:signing|registering|creating)/i.test(text) && kind !== 'sign_in') continue;
      const onSubmit = !isNamed && (/^(?:by (?:applying|submitting)|al (?:enviar|aplicar))/i.test(text) || /^(?:submit|send|apply)\b/.test(named));
      if (onSubmit && ['next', 'sign_in', 'start', 'back'].includes(kind)) continue;
      return { text, onSubmit };
    }
    return { text: '', onSubmit: false };
  };

  Object.assign(form, {
    clean, visible, inChat, isJobSearch, shown, layerOver, isCovered, deep, everywhere, partIn, choiceIn, innerText, boxOf, buttonIn, buttonsWithin, buttonText, uploadIn, shadowOf, nameOf, isError, lines, textOf, targets, referenced, focus, blur, key, press, type, setText,
  });
})();
