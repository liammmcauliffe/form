/** Finds the questions on a page and describes them. */
(() => {
  const form = globalThis.__form;
  if (form.sections.fields) return;
  const { clean, shown, nameOf, isError, lines, textOf, targets, partIn, choiceIn, innerText, boxOf, idOf, everywhere } = form;

  /**
   * One question. `element` stands for it; `controls` are all the parts that answer it.
   *
   * kind: text, rich (an editable area), date, parts (a date with a box for each part), select, list (a custom dropdown),
   * toggles (choices shown on the page), check (one checkbox), or file, which is
   * only here so its text isn't mistaken for another question's.
   *
   * @typedef {{
   *   id: string, kind: string, type: string, element: any, controls: any[], multi: boolean,
   *   label: string, required: boolean, description?: string, error?: string,
   * }} Field
   */

  const TEXT_TYPES = ['text', 'email', 'tel', 'url', 'number', 'search', 'range', ''];
  const DATE_FORMATS = /** @type {Record<string, string>} */ ({
    date: 'YYYY-MM-DD', month: 'YYYY-MM', week: 'YYYY-Www', time: 'HH:MM', 'datetime-local': 'YYYY-MM-DDTHH:MM',
  });
  const CANDIDATES =
    'input, textarea, select, button, a[aria-haspopup], [role="button"], [role="combobox"], [role="radio"], [role="checkbox"], [role="switch"], [contenteditable=""], [contenteditable="true"]';
  // Keep the first observation separate from any answer supplied later.
  const initialChecks = new WeakMap();
  /** Lists that somebody, or Form, has answered. */
  const chosen = new WeakSet();
  document.addEventListener('change', (event) => { if (event.target instanceof HTMLSelectElement) chosen.add(event.target); }, true);
  /** Whether a dropdown still shows the "no answer" it opened with, which nobody chose. @param {any} element */
  const isUntouched = (element) => {
    if (!(element instanceof HTMLSelectElement) || chosen.has(element) || element.multiple) return false;
    const now = element.selectedOptions[0];
    const isDefault = now && (now.defaultSelected || (element.selectedIndex === 0 && ![...element.options].some((option) => option.defaultSelected)));
    return Boolean(isDefault) && /^(?:no answer|not (?:specified|answered|selected|provided)|(?:i )?(?:decline|prefer not|choose not|do not wish|don['’]t wish) to (?:answer|say|specify|self[- ]identify|disclose)|undisclosed|unspecified)\.?$/i.test(clean(now.textContent));
  };
  // A person who opens a calendar has seen its date, even if they leave it as it was.
  document.addEventListener('pointerdown', (event) => { if (event.isTrusted && event.target instanceof HTMLInputElement) chosen.add(event.target); }, true);
  /**
   * Whether a calendar still shows the day the page was opened, which nobody chose. Only for dates
   * that are about the Applicant's plans: beside a signature, today is the answer.
   * @param {any} element @param {string} label @param {any} value
   */
  const isTodayByDefault = (element, label, value) => {
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
    return value === today && element.readOnly === true && !chosen.has(element) &&
      /\b(?:start|begin|available|availability|graduat\w*)\b/i.test(label) && !/\b(?:today|sign\w*)\b/i.test(label);
  };
  /** Help that a page shows the way it shows errors, such as ADP's "If you don't see the code in your inbox, check your spam folder". */
  const HELPS = /^(?:if you|did(?:n['’]t| not)|have(?:n['’]t| not)|can['’]t)\b.{0,40}\b(?:see|receive|received|get|got|find)\b.{0,60}\b(?:code|e-?mail|inbox|message)\b/i;
  const STAR = /\s*(?:[*✱＊]|\(required\))\s*$/i;
  /** The site's own menus, such as Workday's "Settings", which ask nothing. */
  const SITE_MENUS = 'header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"]';
  const SUGGESTS = /dropdown|autocomplete|typeahead|suggest|pac-target/i;
  const SIGNATURE_INPUT = /(?<!\bmiddle )\binitials\b|\binitial (?:here|below)\b|\bsignature\b|\bsign (?:here|below)\b/i;
  /** A name box is nearly always just that, so it needs words nearby that make it a signature. The same words are in src/mcp/sensitive.js. */
  const NAME_INPUT = /^\W*(?:please )?(?:type |enter |print )?(?:your |applicant(?:['’]s)? )?(?:full |legal |first and last )*name\W*$/i;
  const SIGNS = /\b(?:e[- ]?|electronic |digital )signature\s*(?::|[*✱]?\s*$)|\b(?:your|my|an?|as|legal|binding) (?:legal |binding )*(?:electronic|digital|e-?) ?signature\b|\bas (?:your|my|a) (?:legal )?signature\b|\b(?:typing|entering|writing|providing|signing)\b[^.]{0,60}\b(?:name|here|below)\b[^.]{0,80}\b(?:agree|accept|consent|certify|attest|acknowledge|sign|signature)\b|\bplease sign (?:here|below)\b/i;
  const GIVES_UP_RIGHTS = /\barbitrat(?:e|ion)\b|\bjury trial\b|\btrial by jury\b|\bclass[- ]action\b|\bwaive (?:my|your|any|all|the) (?:legal )?(?:rights?|claims?)\b|\brelease of liability\b/i;
  const AGREEMENT_TEXT_LIMIT = 1600;
  /** Visible wording above an agreement belongs outside controls and hidden text. */
  const NOT_AGREEMENT_TEXT = 'script, style, noscript, template, svg, select, textarea, button, [role="button"], [role="listbox"], [role="alert"], [role="log"], [aria-live], [id$="live-region"], [id$="placeholder"], input, [role="option"]';
  /** @param {string} text @param {number} limit */
  const bounded = (text, limit) => (text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text);

  /** Long terms, cut to their start and end, but never without the sentences that sign or give something up. @param {string} text */
  const shortTerms = (text) => {
    if (text.length <= AGREEMENT_TEXT_LIMIT) return text;
    const [start, middle, end] = [text.slice(0, 400), text.slice(400, -600), text.slice(-600)];
    const matters = middle.split(/(?<=[.;])\s+/).filter((sentence) => SIGNS.test(sentence) || GIVES_UP_RIGHTS.test(sentence) || /\b(?:sms|texting permission|text messages?)\b/i.test(sentence)).join(' ');
    return `${start.trimEnd()}… ${matters ? `${bounded(matters, 580)} … ` : ''}${end.trimStart()}`;
  };

  /** CAPTCHAs are for the Applicant, so their frames have no questions. */
  const isCaptcha =
    /(^|\.)(hcaptcha\.com|recaptcha\.net|challenges\.cloudflare\.com|captcha-delivery\.com|arkoselabs\.com)$/.test(location.hostname) ||
    location.pathname.startsWith('/recaptcha/');

  const same = (/** @type {string} */ a, /** @type {string} */ b) => a.replace(STAR, '') === b.replace(STAR, '');

  const labelsOf = (/** @type {any} */ element) => /** @type {Element[]} */ ([...(element.labels ?? [])]);

  /**
   * An element's aria-label, unless it only repeats the answer. Workday names a dropdown
   * "Select One Required", then "Yes Required", and puts the question in the legend.
   */
  const ariaLabel = (/** @type {Element | null} */ element) => {
    const label = clean(element?.getAttribute('aria-label'));
    if (!element?.matches('button[aria-haspopup]')) return label;
    return label.replace(/\s*Required$/, '') === textOf(element) ? '' : label;
  };

  const dateFormat = (/** @type {HTMLInputElement} */ element) => {
    const input = boxOf(element);
    if (DATE_FORMATS[input.type]) return DATE_FORMATS[input.type];
    const hint = input.placeholder.toUpperCase().trim();
    if (form.isDateBox(input) && !/^(?:MM[-/. ]YYYY|YYYY[-/. ]MM)$/.test(hint) && form.readDate(input.value)?.length !== 7) return 'YYYY-MM-DD';
    if (/^(?:MM[-/. ]YYYY|YYYY[-/. ]MM)$/.test(hint)) return hint;
    if (element.matches('spl-month-picker, [precision="month"], [type="month"], [mode="month"], [granularity="month"]') ||
        input.closest('[class*="month-picker" i], [class*="monthpicker" i]')) return 'YYYY-MM';
    if (/^(MM|DD|YYYY)([-/. ])(MM|DD|YYYY)\2(MM|DD|YYYY)$/.test(hint)) return hint;
    if (input.closest('[class*="date-picker" i], [class*="datepicker" i], [data-testid*="datepicker" i]') || input.getAttribute('aria-haspopup') === 'grid') {
      return /^\d{4}-\d{2}-\d{2}$/.test(input.value) ? 'YYYY-MM-DD' : 'MM/DD/YYYY';
    }
    return /date-?picker/i.test(nameOf(input)) || /date-?picker/.test(element.localName) || input.closest('.react-datepicker-wrapper') ? 'MM/DD/YYYY' : undefined;
  };

  const PARTS = /** @type {Record<string, string>} */ ({ Year: 'YYYY', Month: 'MM', Day: 'DD' });
  /**
   * Which part of a date a box holds. Workday gives each part its own box, shrinks that box to
   * nothing and shows its text beside it, so it would look hidden.
   */
  const datePart = (/** @type {Element} */ element) =>
    PARTS[/^dateSection(Year|Month|Day)-input$/.exec(element.getAttribute('data-automation-id') ?? '')?.[1] ?? ''];
  const dateBox = (/** @type {Element} */ element) => element.closest('[data-automation-id="dateInputWrapper"], [role="group"]') ?? element.parentElement;
  /** The parts a date asks for, such as YYYY-MM. */
  const partsFormat = (/** @type {Element[]} */ controls) => ['YYYY', 'MM', 'DD'].filter((part) => controls.some((control) => datePart(control) === part)).join('-');

  /** A plain text box with a suggestion list built around it. */
  const suggests = (/** @type {HTMLInputElement} */ input) => {
    if (['tel', 'email'].includes(input.type)) return false;
    if (SUGGESTS.test(input.className)) return true;
    return [...(input.parentElement?.children ?? [])].some(
      (other) => other !== input && SUGGESTS.test(nameOf(other)) && !other.querySelector('input, select, textarea'),
    );
  };

  /** The choices of a menu that a page uses as a dropdown, as Comeet does: links under a "Choose" link, in a question of their own. @param {Element} element @returns {{link: HTMLElement, text: string}[] | undefined} */
  const menuOf = (element) => {
    const question = element.matches('a[aria-haspopup]') && !element.closest(SITE_MENUS) && element.closest('fieldset');
    if (!question || !question.querySelector('legend') || question.querySelectorAll('a[aria-haspopup]').length > 1) return undefined;
    const links = /** @type {HTMLElement[]} */ ([...question.querySelectorAll('ul li a')]).filter((link) => !link.contains(element));
    // A link that goes somewhere is navigation, not an answer.
    if (links.length < 2 || [element, ...links].some((link) => !/^(?:#.*|javascript:.*)?$/i.test(link.getAttribute('href') ?? ''))) return undefined;
    return links.map((link) => ({ link, text: clean(link.textContent) }));
  };

  /** Whether this only narrows down a menu that another control opens, such as the search box in a list of dialing codes. @param {Element} element */
  const filtersMenu = (element) => {
    if (!element.matches('input')) return false;
    for (let node = element.parentElement, up = 0; node && up < 4; up++, node = node.parentElement) {
      if (node.id && [...document.querySelectorAll('button[aria-haspopup][aria-controls]')].some((button) => button.getAttribute('aria-controls') === node?.id && !button.contains(element))) return true;
    }
    return false;
  };

  /** What part an element plays in a question, if any. */
  const kindOf = (/** @type {any} */ element) => {
    if (element.type === 'file') return 'file';
    // SAP's visible text box mirrors the file selection.
    if (element.matches('.sapUiFup .sapUiFupVisual input')) return undefined;
    // Lever renders the school picker with Select2. Its visible caption changes
    // after each choice. The adjacent select owns the required flag and values.
    if (element.closest('.application-university')) {
      const widget = element.closest('.select2-container');
      const select = widget ? widget.previousElementSibling : element;
      if (select instanceof HTMLSelectElement && select.matches('select.select2-hidden-accessible') &&
          select.options.length > 1 && select.nextElementSibling?.matches('.select2-container') &&
          shown(select.nextElementSibling)) return widget ? undefined : 'select';
    }
    if (element.getAttribute('aria-hidden') === 'true' || form.isInPopup(element) || filtersMenu(element)) return undefined;
    if (menuOf(element)) return shown(element) ? 'menu' : undefined;
    if (element.matches('a')) return undefined;
    // International phone widgets can wrap the editable number and prefix selector in one combobox.
    if (element instanceof HTMLInputElement && element.type === 'tel' && shown(element) &&
        /phone number/i.test(clean(element.placeholder || element.getAttribute('aria-label'))) &&
        !element.matches('[aria-autocomplete], [aria-controls], [aria-owns]')) return 'text';
    if (form.popupOf(element)) return shown(element) ? 'popup' : undefined;
    if (datePart(element)) return element.parentElement && shown(element.parentElement) ? 'parts' : undefined;
    // Workday's lists have a radio button or checkbox in each option.
    if (element.closest('[role="option"], [data-automation-id="activeListContainer"]')) return undefined;
    const part = partIn(element);
    if (part) return !shown(element) ? undefined : part.kind === 'text' && dateFormat(element) ? 'date' : part.kind;
    const role = element.getAttribute('role');
    const native = element instanceof HTMLInputElement ? element.type : '';
    if (native === 'button' && /^(?:yes|no)$/i.test(clean(element.value)) && shown(element)) return 'press';
    if (['radio', 'checkbox'].includes(native) || ['radio', 'checkbox', 'switch'].includes(role)) {
      return shown(element) || labelsOf(element).some(shown) ? (native === 'radio' || role === 'radio' ? 'radio' : 'checkbox') : undefined;
    }
    const isInput = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
    const isList =
      (isInput && element.dataset.uxiWidgetType === 'selectinput') ||
      (role === 'combobox' && (isInput || !element.querySelector('input'))) ||
      (isInput && (/list|both/.test(element.getAttribute('aria-autocomplete') ?? '') || element.parentElement?.closest('[role="combobox"]'))) ||
      (element.getAttribute('aria-haspopup') === 'listbox' && element.tabIndex >= 0 && !isInput && (!element.closest(SITE_MENUS) || element.closest('form, main, fieldset')));
    if (native === 'text' && shown(element) && dateFormat(element)) return 'date';
    if (isList) {
      // Some lists shrink or hide the box itself, so look at what surrounds it.
      let node = element;
      for (let up = 0; up < 4 && node; up++, node = node.parentElement) if (shown(node)) return 'list';
      return undefined;
    }
    if (!shown(element)) return undefined;
    if (element instanceof HTMLSelectElement) return 'select';
    if (element instanceof HTMLTextAreaElement) return 'text';
    if (element instanceof HTMLInputElement) {
      if (dateFormat(element)) return 'date';
      if (!TEXT_TYPES.includes(element.getAttribute('type')?.toLowerCase() ?? '')) return undefined;
      return suggests(element) ? 'list' : 'text';
    }
    if (element.isContentEditable) return 'rich';
    const pressable = element.hasAttribute('aria-pressed') || /^(yes|no)$/i.test(clean(element.textContent));
    return pressable && clean(element.textContent) && !element.closest('[role="toolbar"]') ? 'press' : undefined;
  };

  const AGREES = /^(yes|agree|i agree|accept|i accept|acknowledge|i acknowledge|confirm|i confirm|i understand)[.!]?$/i;
  /** A box to agree to something, whose label may not say what. */
  const CONSENTS = /\b(authorize|certify|release|consent|agree|accept|acknowledge(?:ment)?|acknowledgment|privacy|signify(?:ing)?)\b/i;
  const GROUP = 'fieldset, [role="group"], [role="radiogroup"]';

  /**
   * Checkboxes the page doesn't group, but that share a box with a question at the top.
   * @param {any} element @param {any[]} alike @param {Map<any, string>} kinds
   */
  const askedTogether = (element, alike, kinds) => {
    let node = element.parentElement;
    for (let up = 0; up < 4 && node && !node.matches('form, main, body'); up++, node = node.parentElement) {
      const inside = [...kinds.keys()].filter((other) => node.contains(other));
      if (inside.some((other) => !alike.includes(other))) break;
      if (inside.length < 2) continue;
      const parts = inside.flatMap((other) => [other, ...labelsOf(other)]);
      const above = lines(node, (/** @type {Element} */ part) => (parts.includes(part) ? 'own' : undefined));
      const end = above.findIndex((/** @type {any} */ line) => line.mark);
      if (above.slice(0, end).some((/** @type {any} */ line) => /[?:]$/.test(line.text.replace(STAR, '')))) return inside;
    }
    return [element];
  };

  /**
   * Radio buttons that nothing ties together, except sitting in the same small part of the page.
   * @param {any} element @param {any[]} alike @param {Map<any, string>} kinds
   */
  const besides = (element, alike, kinds) => {
    let node = element.parentElement;
    for (let up = 0; up < 4 && node && !node.matches('form, main, body'); up++, node = node.parentElement) {
      const inside = [...kinds.keys()].filter((other) => node.contains(other));
      if (inside.length > 1) return inside.every((other) => alike.includes(other) && !other.name) ? inside : [element];
    }
    return [element];
  };

  /** The same, for any element, leaving out what isn't part of applying. */
  const partOf = (/** @type {any} */ element) =>
    (!element.matches(CANDIDATES) && !partIn(element)) || form.inChat(element) || form.isJobSearch(element) ? undefined : kindOf(element);

  /** The controls on the page, gathered into questions. `part` is what each control is by itself. @returns {{kind: string, part: string, multi: boolean, controls: any[]}[]} */
  const gather = () => {
    /** @type {Map<any, string>} */
    const kinds = new Map();
    for (const element of everywhere()) {
      const kind = partOf(element);
      if (kind) kinds.set(element, kind);
    }
    // Styled controls may expose both a native input and a second ARIA control
    // in the same label. The native checked state is authoritative.
    for (const [control, kind] of kinds) {
      if (!['radio', 'checkbox'].includes(kind) || control instanceof HTMLInputElement) continue;
      const label = control.closest('label');
      const native = label?.control ?? control.querySelector('input[type=radio], input[type=checkbox]');
      if (native && kinds.get(native) === kind) kinds.delete(control);
    }
    const taken = new Set();
    const questions = [];
    for (const [element, kind] of kinds) {
      if (taken.has(element)) continue;
      const alike = [...kinds].filter((entry) => entry[1] === kind && !taken.has(entry[0])).map((entry) => entry[0]);
      let controls = [element];
      if (kind === 'radio' || kind === 'checkbox') {
        const group = element.closest(GROUP);
        // Ashby names a box after its answer, so boxes for separate questions can all be called "Yes".
        const set = kind === 'checkbox' ? element.closest('fieldset') : null;
        const named = element.name ? alike.filter((other) => other.name === element.name && other.getRootNode() === element.getRootNode() && other.form === element.form && (kind === 'radio' || other.closest('fieldset') === set)) : [];
        if (named.length > 1) controls = named;
        else if (group && [...kinds].every(([other, type]) => type === kind || !group.contains(other))) {
          controls = alike.filter((other) => group.contains(other));
        } else controls = (kind === 'checkbox' ? askedTogether : besides)(element, alike, kinds);
      } else if (kind === 'parts') {
        controls = alike.filter((other) => dateBox(other) === dateBox(element));
      } else if (kind === 'press') {
        let node = element.parentElement;
        for (let up = 0; up < 6 && node && !node.matches("form,main,body,dialog,[role=dialog]") && controls.length < 2; up++, node = node.parentElement) {
          controls = alike.filter((other) => node.contains(other));
          if (controls.length > 1 && controls.some((control) => /^(yes|no)$/i.test(clean(control.value || control.textContent)))) {
            if (controls.length !== 2 || controls.map((control) => clean(control.value || control.textContent).toLowerCase()).sort().join() !== 'no,yes' ||
                node.querySelector('input:not([type=button],[type=hidden],[type=checkbox],[type=radio]),textarea,select') ||
                controls.some((control) => control.closest('fieldset,[role=group]') !== element.closest('fieldset,[role=group]'))) {
              controls = [];
              break;
            }
          }
          // Any checkbox in there is where the page keeps the answer.
          if (controls.length > 1) node.querySelectorAll('input[type=checkbox],input[type=radio]').forEach((/** @type {any} */ input) => taken.add(input));
        }
        if (controls.length < 2) continue;
      }
      // Repeated experience entries can reuse both the name and the checkbox wording.
      if (kind === 'checkbox' && controls.length > 1 && choiceText(element) && controls.every((control) => choiceText(control) === choiceText(element))) controls = [element];
      controls.forEach((control) => taken.add(control));
      // A lone box that only says "Yes" needs the question above it.
      const single = kind === 'checkbox' && controls.length === 1 && !(element.closest('fieldset') && AGREES.test(choiceText(element)));
      questions.push({
        kind: single ? 'check' : ['radio', 'checkbox', 'press'].includes(kind) ? 'toggles' : kind,
        part: kind,
        multi: (kind === 'checkbox' && !single) || kind === 'popup',
        controls,
      });
    }
    return questions;
  };

  /** What a choice says. */
  const choiceText = (/** @type {any} */ control) => {
    if (control instanceof HTMLInputElement && control.type === 'button') return clean(control.value);
    const labels = clean(labelsOf(control).filter((label) => label.querySelectorAll('input[type=radio],input[type=checkbox]').length < 2).map(textOf).join(' '));
    // Workable names each choice with its question too, which the other choices then share.
    const names = targets(control, 'aria-labelledby');
    const beside = names.length > 1 ? [...(control.closest(GROUP)?.querySelectorAll('[aria-labelledby]') ?? [])].filter((other) => other !== control && !control.contains(other) && !other.contains(control)) : [];
    const own = names.filter((/** @type {Element} */ name) => !beside.some((other) => targets(other, 'aria-labelledby').includes(name)));
    const named = clean((own.length ? own : names).map(textOf).join(' ')) || clean(control.getAttribute('aria-label'));
    if (labels || named) return labels || named;
    const enclosing = control.closest('label');
    if (enclosing && enclosing.querySelectorAll('input').length < 2 && textOf(enclosing)) return textOf(enclosing);
    if (!(control instanceof HTMLInputElement)) {
      const inner = choiceIn(control);
      return textOf(control) || clean(control.getAttribute('label')) || clean(inner?.getAttribute('aria-label')) || innerText(control) || (inner ? innerText(inner) : '');
    }
    let text = '';
    for (let next = control.nextSibling; next && !(next instanceof HTMLInputElement); next = next.nextSibling) text += next.textContent;
    return clean(text) || control.value;
  };

  const isOn = (/** @type {any} */ element) => {
    const control = choiceIn(element) ?? element;
    if (control instanceof HTMLInputElement && control.type !== 'button') return control.checked;
    const native = control.querySelector('input[type=radio],input[type=checkbox]');
    if (native) return native.checked;
    if (control.matches('[data-state=checked],[data-state=on],[data-selected=true]')) return true;
    for (const name of ['aria-checked', 'aria-pressed', 'aria-selected']) {
      if (control.hasAttribute(name)) return control.getAttribute(name) === 'true';
    }
    return /(^|[-_\s])(active|selected|checked)([-_\s]|$)/i.test(nameOf(control));
  };

  /** Splits the text above an answer into the question and any help below it. @param {string[]} above */
  const split = (above) => {
    /** @type {string[]} */
    const parts = [];
    for (const text of above) {
      if (/^[*✱＊]$/.test(text) && parts.length) parts[parts.length - 1] += ` ${text}`;
      else parts.push(text);
    }
    let index = parts.findIndex((text) => /[?:]\s*$/.test(text.replace(STAR, '')) || STAR.test(text));
    // A long run of text is the page's introduction, so the question is what comes last.
    if (index < 0) index = parts.length > 3 ? parts.length - 1 : 0;
    return { label: parts[index] ?? '', help: parts.slice(index + 1).join(' ') };
  };

  /** A CAPTCHA the site made itself: a picture, and a box for what it says. */
  const CAPTCHA_BOX = /\bcaptcha\b|\b(?:enter|type) the (?:characters|letters|text|code)\b.{0,20}\b(?:you see|shown|in the (?:image|picture))\b/i;
  /** @type {Element[]} */
  let captchaBoxes = [];

  /** For each question found by the last look, a way to describe it again by itself. @type {Map<string, () => Field | undefined>} */
  let lookAgain = new Map();

  /**
   * Describes each question: its label, help text, error and whether it's required.
   * @returns {Field[]}
   */
  const scan = form.onceWhileLooking(() => form.looking(() => {
    if (isCaptcha || (window !== top && (innerWidth < 10 || innerHeight < 10))) return [];
    const started = performance.now();
    const questions = gather();
    /** Which question each control, and each choice's label, belongs to. @type {Map<Element, number>} */
    const owner = new Map();
    questions.forEach(({ controls }, index) => {
      for (const control of controls) for (const part of [control, ...labelsOf(control)]) owner.set(part, index);
    });
    const allControls = questions.flatMap(({ controls }, index) => controls.map((control) => ({ control, index })));

    const describe = (/** @type {{kind: string, multi: boolean, controls: any[]}} */ { kind, multi, controls }, /** @type {number} */ index) => {
      const element = controls[0];
      const isGroup = kind === 'toggles';
      const contains = (/** @type {Element} */ node) => controls.every((control) => node.contains(control));
      const isAlone = (/** @type {Element} */ node) => allControls.every((other) => other.index === index || !node.contains(other.control));
      const mark = (/** @type {Element} */ node) => {
        const holder = owner.get(node);
        if (holder === undefined) return node.localName.includes('-') && form.uploadIn(node) ? 'other' : undefined;
        if (holder !== index) return ['toggles', 'check'].includes(questions[holder].kind) && node.matches('input') && !labelsOf(node).length ? 'other choice' : 'other';
        return isGroup || controls.includes(node) ? 'own' : undefined;
      };

      /** Text in a node before the answer, and after it when nothing else is in there. */
      const around = (/** @type {Element} */ node) => {
        /** @type {string[]} */
        const above = [];
        /** @type {string[]} */
        const below = [];
        let reached = false;
        let choice = false;
        for (const line of lines(node, mark)) {
          // The text after an unlabelled radio button is what that button says.
          const skip = choice && !line.mark;
          choice = line.mark === 'other choice';
          if (skip) continue;
          if (line.mark === 'own') reached = true;
          else if (line.mark && !reached) above.length = 0;
          else if (line.mark) return { above, below: [] };
          else (reached ? below : above).push(line.text ?? '');
        }
        return { above, below };
      };

      // The widest part of the page that holds only this question.
      let box = element.parentElement ?? element.getRootNode().host;
      while (!contains(box)) box = box.parentElement;
      const nearest = box;
      while (box.parentElement && !box.matches('form, main, body') && !box.parentElement.matches('form, main, body') && isAlone(box.parentElement)) {
        box = box.parentElement;
      }

      const group = isGroup ? element.closest(GROUP) : null;
      const named = isGroup ? (group && contains(group) && isAlone(group) ? group : null) : kind === 'parts' ? dateBox(element) : element;
      const labels = isGroup ? [] : labelsOf(element);
      let raw = named ? clean(targets(named, 'aria-labelledby').filter((/** @type {Element} */ node) => node !== element && !(kind === 'parts' && node.getAttribute('aria-hidden') === 'true')).map((/** @type {Element} */ node) => textOf(node) || node.textContent).join(' ')) : '';
      raw ||= clean(
        labels
          .map((label) => {
            if (!label.contains(element) || kind === 'check') return textOf(label);
            const { above, below } = around(label);
            return (above.length ? above : below).join(' ');
          })
          .join(' '),
      );
      if (kind === 'check') raw ||= choiceText(element);
      // Ashby opens a group with a label that points at nothing, and a long form can follow it.
      const first = isGroup && !raw && group && contains(group) && isAlone(group) ? group.firstElementChild : null;
      const title = first instanceof HTMLLabelElement && !first.control && !first.querySelector('input') && shown(first) ? textOf(first) : '';
      raw ||= title;
      const placeholder = /^(?:please )?select (?:one of the options|one|an option)\s*[.:…]*$/i;
      // Paycom names some boxes after the kind of question, and shows the question itself above.
      const generic = /^(?:(?:text|numeric|number|date|multiple choice) question|date input|select|search|selecciona una opción|rec-form_.+)\s*[*✱]?$/i;
      if (/^required$/i.test(raw) || placeholder.test(raw) || generic.test(raw)) raw = '';
      const part = partIn(element);
      // SmartRecruiters' own name for a dropdown is "Select" and then the question.
      if (part?.label && !isGroup && ariaLabel(named).endsWith(part.label)) raw ||= part.label;
      if (!/^required$/i.test(ariaLabel(named)) && !placeholder.test(ariaLabel(named)) && !generic.test(ariaLabel(named))) raw ||= ariaLabel(named);
      const fieldset = isGroup ? null : element.closest('fieldset');
      const legend = fieldset && isAlone(fieldset) ? fieldset.querySelector('legend') : null;
      let underLegend = '';
      if (legend && fieldset) {
        if (!raw && kind !== 'parts') underLegend = around(fieldset).above.filter((text) => !same(text, textOf(legend))).join(' ');
        raw ||= textOf(legend);
      }
      if (kind === 'parts') raw ||= [...(element.closest('[data-automation-id^="formField"]')?.querySelectorAll('label, legend') ?? [])].map(textOf).find(Boolean) ?? '';
      if (part && !isGroup) raw ||= part.label;

      let help = underLegend;
      if (raw && !isGroup) {
        // Help sits between the label and the answer, or just after it.
        const label = labels[0] ?? targets(element, 'aria-labelledby')[0];
        if (label && box.contains(label) && !label.contains(element)) {
          const { above, below } = around(box);
          const start = above.findIndex((text) => raw.startsWith(text.replace(STAR, '')) || text.startsWith(raw.replace(STAR, '')));
          help = [...(start < 0 ? [] : above.slice(start + 1).filter((text) => !raw.includes(text))), ...below].join(' ');
        }
      } else {
        for (let node = nearest; node && node !== document.documentElement; node = node.parentElement) {
          const above = around(node).above.filter((text) => !generic.test(text));
          if (above.length) {
            const found = split(above);
            help = title ? above.filter((text) => text !== title).join(' ') : raw && !raw.startsWith(found.label.replace(STAR, '')) ? '' : found.help;
            raw ||= found.label;
            break;
          }
          if (!isAlone(node)) break;
        }
      }
      if (kind === 'check' && /^(?:on|1|checkbox field)?$/i.test(raw)) {
        const wording = [...box.querySelectorAll('label, span, p')].find((node) => shown(node) && /^i (agree|consent|acknowledge)\b/i.test(textOf(node)));
        if (wording) raw = textOf(wording);
      }
      if (kind === 'check' && /^(?:on|1|checkbox field)?$/i.test(raw)) {
        const adjacent = clean(element.nextElementSibling?.textContent);
        if (/^by checking this box\b.*\b(?:privacy|consent)\b/i.test(adjacent)) raw = adjacent;
      }
      if (['list', 'finder', 'select'].includes(kind) && /^(?:country|countrycode)$/i.test(element.name ?? '') &&
          raw && same(raw, element.value) && !labels.length) raw = 'Country';
      raw ||= clean(boxOf(element).placeholder) || ariaLabel(named) || element.name || '';
      if (/^authorization\s*[*✱:]?$/i.test(raw) && SIGNATURE_INPUT.test(element.placeholder ?? ''))
        raw = clean(element.placeholder) + (STAR.test(raw) ? ' *' : '');
      // Comeet titles a signature "Authorization", and says what it is only at the end of the terms above it.
      const asksToSign = ['text', 'rich'].includes(kind) ? /\bsignature\s*(?:\((?:type|print|enter)[^)]*\))?\s*[:*✱]?$/i.exec(help)?.[0] : undefined;
      if (asksToSign && !SIGNATURE_INPUT.test(raw)) raw = clean(asksToSign) + (STAR.test(raw) ? ' *' : '');
      if (/^resumator[-_]eeoc[-_]disability/i.test(raw)) raw = 'Disability status';
      if (/^these classifications are defined as follows:?$/i.test(raw) &&
          controls.some((control) => /protected veteran/i.test(choiceText(control)))) raw = 'Protected veteran status';
      if (/^country united states(?: of america)?$/i.test(raw)) raw = 'Country';
      if (/^(?:search|select|selected country|\+1\s*\+1)?$/i.test(raw) && element.closest('[class^="iti"],[class*=phone i],[class*=tel-input i],[data-testid*=phone i]') &&
          !element.matches('input[type=tel]')) raw = 'Phone country code';
      if (/^delete$/i.test(raw) && element.matches('textarea') && /summary/i.test([element.placeholder, element.name, element.id].join(' '))) raw = 'Experience Summary';
      raw = raw.replace(/^choose answer for\s+(?=\S)/i, '');
      const partName = kind === 'parts' ? undefined : /^(month|day|year|mm|dd|yyyy)$/i.exec(clean(element.placeholder || element.getAttribute('aria-label') || raw || (element instanceof HTMLSelectElement ? element.options[0]?.textContent : '')))?.[1];
      if (partName) {
        const DATE_TITLE = /^(?:start|end|graduation|from|to)(?: date)?\s*[*✱]?$/i;
        let title = '';
        // Both dates can share an area, so the title is the last one above this box.
        for (let area = element.parentElement, up = 0; area && up < 5 && !title; up++, area = area.parentElement) {
          if (area.matches('form, main, body')) break;
          title = [...area.querySelectorAll('legend,label,h3,h4,p,span,[role=heading]')]
            .filter((node) => node.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING && shown(node))
            .map((node) => clean(node.textContent)).filter((text) => DATE_TITLE.test(text)).at(-1) ??
            (DATE_TITLE.test(clean(area.getAttribute('aria-label'))) ? clean(area.getAttribute('aria-label')) : '');
        }
        if (title)
          raw = title.replace(STAR, '') + ' ' + ({ mm: 'month', dd: 'day', yyyy: 'year' }[partName.toLowerCase()] ?? partName);
      }
      if (generic.test(raw) || !raw) {
        const title = [...box.querySelectorAll('label,legend,h3,h4,[role=heading]')].map(textOf).find((word) => word && !generic.test(word));
        raw = title || clean(element.name || element.id).replace(/^rec-form_/i, '').replace(/[_-]+/g, ' ') || raw;
      }
      // Paycom numbers its questions "1 * . Are you…", which hides both the question and its star.
      const numbered = /^\d{1,3}\s*[*✱＊]\s*\.\s*(?=\S)/.exec(raw)?.[0] ?? '';
      raw = raw.slice(numbered.length);
      // Some pages put the word "Required" in its own element, right after the question.
      const tagged = /\S\s*\(?required\)?$/i.test(raw) && [...labels, ...targets(named ?? element, 'aria-labelledby'), ...box.querySelectorAll('label, legend')]
        .some((node) => [...node.querySelectorAll('*')].some((/** @type {Element} */ inner) => !inner.childElementCount && /^\(?required\)?$/i.test(clean(inner.textContent))));
      if (tagged) raw = raw.replace(/\s*\(?required\)?$/i, '');

      const notes = targets(named ?? element, 'aria-describedby');
      const noted = notes.filter((/** @type {Element} */ node) => !isError(node) && !/placeholder/i.test(node.id) && node.getAttribute('role') !== 'alert');
      let description = clean(noted.map((/** @type {Element} */ node) => node.textContent).join(' ')) || help;
      if (!noted.length && /^e-?mail(?: address)?\s*[*:]?$/i.test(raw) && /forgot (?:your )?password/i.test(description))
        description = description.split(/\bpassword\s*[:*]|forgot (?:your )?password/i)[0].trim();
      if (/^location of residence and language/i.test(raw) && /\bprivacy (?:notice|policy|statement)/i.test(description)) description = '';
      if (kind === 'check' && /^confirm\s*[*:]?$/i.test(raw)) {
        const area = element.closest('fieldset, [role=group], [role=dialog], section, form');
        const notices = [...area?.querySelectorAll('a,legend,h2,h3,p') ?? []].filter((node) =>
          shown(node) && /\b(?:data )?privacy (?:notice|policy|statement)\b/i.test(clean(node.textContent)));
        if (notices.length === 1) description = clean(notices[0].textContent);
      }
      description = clean(description.replace(/\bhoneypot\b/gi, ''));
      if (/^(?:(?:mobile|contact|cell|primary) )?(?:phone|telephone)(?: number)?\s*[*✱]?$/i.test(raw)) {
        const notice = [...box.querySelectorAll('p,small,[role=note],span')].find((node) => shown(node) &&
          !node.querySelector('input,textarea,select') && /\b(?:sms|text messages?)\b/i.test(textOf(node)) &&
          /\b(?:providing|entering|agree|consent|permission)\b/i.test(textOf(node)));
        if (notice && !description.includes(textOf(notice))) description = clean(description + ' ' + textOf(notice));
      }
      const isText = ['text', 'rich'].includes(kind);
      const isSignature = isText && SIGNATURE_INPUT.test(raw);
      const isName = isText && NAME_INPUT.test(raw.replace(STAR, ''));
      const isConsent = (['check', 'select', 'list', 'picker', 'finder'].includes(kind) || isGroup) && CONSENTS.test(raw);
      let requiredConsent = false;
      /** @type {string[]} */
      const chunks = [];
      /** @param {Element} node @returns {boolean} */
      const visible = (node) => node.getAttribute('aria-hidden') !== 'true' && !node.matches(NOT_AGREEMENT_TEXT) && (getComputedStyle(node).display === 'contents' || shown(node));
      const isDocumentLink = (/** @type {HTMLAnchorElement} */ link) => {
        const href = link.getAttribute('href')?.trim();
        return href && href !== '#' && /^https?:$/.test(link.protocol) && link.href.length < 500;
      };
      // Keep a signing link next to its text, within the same visibility and question boundaries.
      const signingLink = (/** @type {Node} */ node) => (isSignature || isName) && node instanceof HTMLAnchorElement &&
        isDocumentLink(node) && /\b(?:terms|arbitration|agreement|privacy)\b/i.test(textOf(node)) ? node.href : '';
      /** @param {Element} root */
      const visibleTextOf = (root) => {
        /** @type {string[]} */
        const parts = [];
        const walk = (/** @type {Node} */ parent) => {
          for (const child of parent.childNodes) {
            if (child instanceof Text) {
              const text = clean(child.data);
              if (text) parts.push(text);
            } else if (child instanceof Element && visible(child)) walk(child);
          }
          const url = signingLink(parent);
          if (url) parts.push(url);
        };
        walk(root);
        return clean(parts.join(' '));
      };
      /** Text above this question, stopping at any other control so answers cannot leak in. */
      const aboveQuestion = () => {
        const before = (/** @type {Node} */ parent) => {
          for (const child of parent.childNodes) {
            if (child instanceof Text) {
              const text = clean(child.data);
              if (text) chunks.push(text);
            } else if (child instanceof Element) {
              if (controls.some((/** @type {Element} */ control) => child === control || child.contains(control))) return true;
              if (allControls.some((entry) => entry.index !== index && (child === entry.control || child.contains(entry.control)))) {
                chunks.length = 0;
                continue;
              }
              if (visible(child) && before(child)) return true;
            }
          }
          const url = signingLink(parent);
          if (url) chunks.push(url);
          return false;
        };
        before(nearest);
        const own = new Set([raw.replace(STAR, ''), ...labels.map((label) => textOf(label).replace(STAR, ''))].map(clean).filter(Boolean));
        const found = chunks.filter((text) => !own.has(text));
        let node = nearest;
        for (let up = 0; node && node !== document.documentElement && up < 8; up++, node = node.parentElement) {
          let sibling = node.previousElementSibling;
          while (sibling) {
            if (sibling.matches('input, select, textarea') || sibling.querySelector('input, select, textarea')) return clean(found.join(' '));
            if (allControls.some((entry) => entry.index !== index && (sibling === entry.control || sibling.contains(entry.control)))) return clean(found.join(' '));
            if (visible(sibling)) {
              const text = visibleTextOf(sibling);
              if (text && !own.has(text)) found.unshift(text);
            }
            sibling = sibling.previousElementSibling;
          }
          if (node.matches('form, main, body')) break;
        }
        return clean(found.join(' '));
      };
      if (isSignature || isName || isConsent) {
        let statement = aboveQuestion();
        if (isConsent) {
          // Login controls are excluded from questions, but still bound the consent notice.
          statement = statement.replace(/^.*?\b(?:password verify new password|this is how we.ll communicate with you\.)\s*/i, '');
          const scope = element.closest('section,fieldset,[data-automation-id*=consent i],[data-automation-id*=privacy i]') ?? box;
          const noticeBox = isAlone(scope) ? scope : box;
          const links = [...noticeBox.querySelectorAll('a[href]')].filter(shown);
          const details = [...noticeBox.querySelectorAll('p,[role=note]')].filter((node) =>
            visible(node) && !node.querySelector('input,select,textarea') && /\b(?:privacy|personal data|personal information|recruitment)\b/i.test(textOf(node)));
          for (const detail of details) {
            const words = visibleTextOf(detail);
            if (words && !statement.includes(words) && !description.includes(words)) statement = clean(statement + ' ' + words);
          }
          const notice = links.find((link) => /privacy|data.protection/i.test([link.title, link.getAttribute('aria-label'), link.getAttribute('href')].join(' ')));
          if (notice && !/privacy/i.test(statement)) {
            const title = [notice.getAttribute('aria-label'), notice.getAttribute('title')].find((name) => /privacy|data.protection/i.test(name ?? ''));
            statement = clean(statement + ' ' + (title || 'Privacy notice'));
          }
          const policyUrls = links.filter(isDocumentLink).filter((link) => /privacy|data.protection/i.test(textOf(link) + ' ' + link.href) || /\b(?:terms|arbitration|agreement)\b/i.test(textOf(link)))
            .map((link) => link.href);
          if (policyUrls.length) statement = clean(statement + ' ' + [...new Set(policyUrls)].join(' '));
          if (!noted.length && (/password|how we.ll communicate|by clicking .?continue/i.test(description) || /privacy|personal data/i.test(statement))) description = '';
          requiredConsent = /\b(?:consent|acceptance|agreement|acknowledg(?:e)?ment) (?:is )?required\b|\b(?:must|required to) (?:read and )?(?:agree|accept|consent|acknowledge)\b/i.test(statement);
        }
        let nearby = isName ? statement.slice(-AGREEMENT_TEXT_LIMIT) : shortTerms(statement);
        // Oracle can put a lengthy privacy notice between the heading and the signature.
        if (isName && /\b(?:e[- ]?|digital |electronic )signature\b/i.test(statement)) {
          const scope = element.closest('form,main') ?? document.body;
          const heading = [...scope.querySelectorAll('h1,h2,h3,h4,legend,[role=heading]')].reverse().find((node) =>
            visible(node) && (node.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) &&
            /^(?:e[- ]?|digital |electronic )signature\s*[:*✱]?$/i.test(clean(node.textContent)) &&
            statement.includes(clean(node.textContent)));
          if (heading) {
            const title = clean(heading.textContent);
            const notice = statement.slice(statement.indexOf(title) + title.length).trim();
            nearby = shortTerms(clean(title.replace(/\s*[:*✱]$/, '') + ': ' + notice));
          }
        }
        if (nearby && (!isName || SIGNS.test(nearby)) && !description.includes(nearby)) description = clean(`${nearby} ${same(description, raw) ? '' : description}`);
      }

      const invalid = [named, part?.control, ...controls].some((node) => node?.getAttribute('aria-invalid') === 'true');
      const shadow = part && form.shadowOf(element);
      const complaints = [
        ...(shadow ? form.deep(shadow, '[slot*="error" i], [role="alert"], [part="error"], [class*="error" i]').filter((/** @type {Element} */ node) => !node.contains(part.control) && !node.querySelector('input, textarea, select')) : []),
        ...targets(element, 'aria-errormessage'),
        ...notes.filter((/** @type {Element} */ node) => !noted.includes(node)),
        ...[...box.querySelectorAll('[role="alert"], [class*="error" i], [slot*="error" i], [data-automation-id="inputAlert"][id^="error"]')].filter((node) => !controls.some((control) => node.contains(control) || control.contains(node))),
      ];
      const complaint = complaints.filter((node) => !/placeholder/i.test(node.id) && shown(node)).map((node) => clean(node.textContent)).find((text) => text && !same(text, raw) && !HELPS.test(text) && !/^(?:bravo! we have your resume|successfully uploaded|upload successful)[.!]?$/i.test(text));
      const refused = ['text', 'date'].includes(kind) && boxOf(element).value && !boxOf(element).validity?.valid ? boxOf(element).validationMessage : '';

      const voluntary = /\b(?:gender|ethnicity|race|veteran|disability)\b/i.test(raw) &&
        /\b(?:voluntary|optional)\b/i.test(raw + ' ' + description);
      const markedGroup = !voluntary && isAlone(box) && [...box.querySelectorAll('span, abbr, sup, strong, b, i, em, [class*="required" i], img[alt], [title="Required" i]')]
        .some((node) => shown(node) && (/^[*✱＊]$/.test(clean(node.textContent)) || /^(?:required|[*✱＊])$/i.test(clean(node.getAttribute('alt') || node.getAttribute('title')))) && !node.closest('[role=alert], [role=option], button'));
      const starred = [...labels, ...targets(named ?? element, 'aria-labelledby'), ...(isGroup || !labels.length ? box.querySelectorAll('label, legend') : [])]
        .filter((node) => !isGroup || !owner.has(node))
        .some((node) => /[*✱＊]/.test(getComputedStyle(node, '::after').content + getComputedStyle(node, '::before').content));

      let type = /** @type {Record<string, string>} */ ({ list: 'choice', menu: 'choice', picker: 'choice', finder: 'choice', select: 'choice', check: 'checkbox', rich: 'long_text', parts: 'date' })[kind] ?? kind;
      if (boxOf(element) instanceof HTMLTextAreaElement && kind === 'text') type = 'long_text';
      if (kind === 'toggles') {
        const choices = controls.map((control) => choiceText(control).toLowerCase()).sort().join();
        type = multi ? 'multi_choice' : choices === 'no,yes' ? 'yes_no' : 'choice';
      }
      const isMulti = multi || element.multiple === true || part?.list?.getAttribute('aria-multiselectable') === 'true';
      const format = kind === 'date' ? dateFormat(element) : undefined;
      if (format?.includes('YYYY') && format.includes('MM') && !format.includes('DD')) {
        description = clean(description + ' Use YYYY-MM.');
      }
      return {
        kind, element, controls,
        multi: isMulti,
        type: isMulti ? 'multi_choice' : type,
        // Some pages add this once the question has been missed. The question, and its id, stay the same.
        label: raw.replace(STAR, '').replace(/^[*✱＊]\s*/, '').replace(/(?<=\S)\s+is required\.?$/i, ''),
        required: Boolean(numbered) || /^\(required\)\s/i.test(raw) ||
          (/(?:^|\.)adp\.com$/i.test(location.hostname) && /^(?:email(?: address)?|passcode)$/i.test(raw) &&
            /\b(?:passcode|verification code|one.time code|sign in)\b/i.test(document.body.innerText)) ||
          requiredConsent || markedGroup || starred || tagged || (element.matches('button[aria-haspopup]') && /\bRequired$/.test(clean(element.getAttribute('aria-label')))) || STAR.test(raw) || /\S\s+is required\.?$/i.test(raw.replace(STAR, '')) || [part && element, isGroup && nearest, named].some((node) => node && node.localName.includes('-') && node.hasAttribute('required')) || [named, part?.control, part?.list, ...controls].some((node) => node?.required || node?.getAttribute('aria-required') === 'true'),
        description: bounded(clean(kind === 'parts' ? `${description} Use ${partsFormat(controls)}.` : kind === 'date' && !['date', 'text', 'month'].includes(boxOf(element).type) ? `${description} Use ${dateFormat(element)}.` : description).replace(/<br\s*\/?>/gi, ' '), kind === 'check' || isConsent || isSignature || isName ? 2000 : 600) || undefined,
        // Some widgets start aria-invalid before a person has typed anything.
        error: complaint ?? (refused || (invalid && !(kind === 'finder' && !part?.control.value) ? 'Not accepted' : undefined)),
      };
    };
    const described = questions.map(describe);

    /** @type {Map<string, number>} */
    const counts = new Map();
    const keys = described.map(({ kind, label }) => `${kind === 'file' ? 'file ' : ''}${label}`);
    /** @type {Map<string, number>} */
    const totals = new Map();
    for (const name of keys) totals.set(name, (totals.get(name) ?? 0) + 1);
    captchaBoxes = [];
    /** @type {typeof lookAgain} */
    const again = new Map();
    lookAgain = again;
    form.lookMs = performance.now() - started;
    return described.flatMap((field, index) => {
      if (field.kind === 'text' && CAPTCHA_BOX.test(field.label)) {
        captchaBoxes.push(boxOf(field.element));
        return [];
      }
      if (field.kind === 'file' || (field.kind === 'check' && /^(?:show|display|reveal) (?:my )?passwords?$/i.test(field.label))) return [];
      const name = keys[index];
      counts.set(name, (counts.get(name) ?? 0) + 1);
      const id = idOf(field.element, name, `${counts.get(name)} of ${totals.get(name)}`);
      const { part, controls } = questions[index];
      again.set(id, () => (controls.every((control) => partOf(control) === part) ? { ...describe(questions[index], index), id } : undefined));
      return [{ ...field, id }];
    });
  }));

  const fieldOf = (/** @type {Element} */ element) => scan().find((/** @type {Field} */ field) => field.element === element);

  /**
   * What Form found before an answer, kept for the next one, because most answers change nothing
   * about which questions there are. Only filling uses it: checking and reading always look for themselves.
   * @type {{fields: Map<string, Field>, again: typeof lookAgain, own: Element[], url: string} | undefined}
   */
  let kept;
  const changes = new MutationObserver((records) => notice(records));
  const forget = () => {
    kept = undefined;
    changes.disconnect();
  };
  /**
   * Whether a change can add, remove or replace questions. Many pages mark a question as touched, or
   * copy what's typed into the `value` attribute. That can only change what one looks like or asks,
   * which questionFor() checks by itself.
   */
  const matters = (/** @type {MutationRecord} */ { type, attributeName, oldValue, target }) => {
    if (type !== 'attributes') return true;
    if (attributeName === 'class' || attributeName === 'style') return false;
    if (attributeName === 'value' && target instanceof HTMLInputElement && !['button', 'submit', 'reset', 'image', 'radio', 'checkbox', 'hidden'].includes(target.type)) return false;
    return /** @type {Element} */ (target).getAttribute(attributeName ?? '') !== oldValue;
  };
  const notice = (/** @type {MutationRecord[]} */ records) => {
    if (records.some(matters)) forget();
  };

  const keep = () => {
    forget();
    const fields = scan();
    const own = [...document.getElementsByTagName('*')].filter((element) => element.localName.includes('-'));
    // Changes inside an element of the page's own kind can't be noticed from out here.
    if (own.some(form.shadowOf)) return;
    kept = { fields: new Map(fields.map((/** @type {Field} */ field) => [field.id, field])), again: lookAgain, own, url: location.href };
    changes.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true });
  };

  /** Everything about a question that says what it asks. An error, or being filled in, doesn't. */
  const asks = (/** @type {Field} */ { element, controls, error, ...rest }) => JSON.stringify([rest, rest.kind === 'toggles' ? controls.map(choiceText) : []]);

  /**
   * The question with an id, to answer it now. A page can change what a question asks without
   * changing any element, such as with a style for `:checked`. So this one is always described
   * again, and if it isn't the same question in every way, Form goes over the whole page.
   * @param {string} id @returns {Field | undefined}
   */
  form.questionFor = (id) => form.looking(() => {
    notice(changes.takeRecords());
    const before = kept?.fields.get(id);
    if (kept && before && form.elementOf(id) === before.element && location.href === kept.url && !kept.own.some(form.shadowOf)) {
      const now = kept.again.get(id)?.();
      if (now && asks(now) === asks(before)) return now;
    }
    keep();
    const element = form.elementOf(id);
    return element && fieldOf(element);
  });

  form.captchaBoxes = () => {
    scan();
    return captchaBoxes;
  };
  /** Notes that Form answered this, so its value is no longer the page's own. */
  form.noteAnswer = (/** @type {Element} */ element) => void chosen.add(element);
  Object.assign(form, { scan, menuOf, fieldOf, choiceText, isOn, dateFormat, datePart, partsFormat });

  const SHOWN_OPTIONS = 100;
  form.SHOWN_OPTIONS = SHOWN_OPTIONS;
  /** Long lists are cut short, with the full count alongside. `total` is that count for one that wasn't read to its end. */
  form.listed = (/** @type {string[] | undefined} */ options, /** @type {number} */ total = 0) =>
    options && (options.length > SHOWN_OPTIONS || total > options.length)
      ? { options: options.slice(0, SHOWN_OPTIONS), optionsTotal: Math.max(options.length, total) }
      : { options };

  /** Only an explicit record heading identifies a repeated job. @param {Element} element */
  function workEntry(element) {
    for (let node = element.parentElement; node && !node.matches('main, form, body'); node = node.parentElement) {
      const headings = [...node.querySelectorAll('legend, h2, h3, h4, [role=heading]')].filter((heading) =>
        shown(heading) && /^(?:work experience|employment history) \d+$/i.test(clean(heading.textContent)));
      if (headings.length > 1) break;
      if (headings.length) return Number(clean(headings[0].textContent).split(' ').at(-1));
    }
    return undefined;
  }

  /** Every question as it stands. It leaves dropdowns closed, so it's safe at any moment. */
  form.questions = () => {
    const numberedJobs = [...document.querySelectorAll('legend,h2,h3,h4,[role=heading]')].some((node) =>
      /^(?:work experience|employment history) \d+$/i.test(clean(node.textContent)));
    return scan().map((/** @type {Field} */ field) => {
      const { id, label, type, required, description, error } = field;
      let value = form.valueOf(field);
      // Some phone boxes show the dialing code twice.
      if (typeof value === 'string' && (field.element.matches('input[type=tel]') || /\b(phone|dial(?:ing)? code|country code)\b/i.test(label))) value = value.replace(/(\+\d{1,4})\s+\1$/, '$1');
      const entry = numberedJobs && workEntry(field.element);
      if (type === 'checkbox' && !initialChecks.has(field.element)) initialChecks.set(field.element, value === true);
      return {
        id, label,
        ...(type === 'checkbox' && /\/sites\/[^/]+\/job\/[^/]+\/apply\/email\/?$/i.test(location.pathname) &&
          /^i agree (?:with|to) the terms and conditions[.]?$/i.test(label) && { accountConsent: true }),
        ...(field.element.matches(':disabled,[aria-disabled=true]') && { disabled: true }),
        ...((field.kind === 'select' ? isUntouched(field.element) : field.kind === 'date' && isTodayByDefault(field.element, label, value)) && { untouched: true }),
        ...(entry && { workEntry: entry }), type: form.typeOf(field) ?? type, required, value,
        ...(value === true && initialChecks.get(field.element) && { initiallyChecked: true }),
        ...form.listed(form.optionsOf(field), field.kind === 'list' ? form.listInfo(field).total : undefined),
        ...(field.kind === 'list' && !value?.length && form.listInfo(field).unread && { optionsUnread: true }), description, error,
      };
    });
  };

  form.sections.fields = async (/** @type {boolean | undefined} */ isQuick) => {
    // Looking inside a dropdown can make the page redraw, so finish that before describing anything.
    await form.lookInside(scan(), isQuick);
    await form.lookInFinders(scan());
    return form.questions();
  };
})();
