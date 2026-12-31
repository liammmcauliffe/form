/** Fills questions, and checks what the page made of each answer. */
(() => {
  const form = globalThis.__form;
  if (form.search) return;
  const { clean, sleep, focus, blur, press, setText, same, match, choiceText, isOn, menuOf, deep, partIn, choiceIn, boxOf, fieldOf, dateFormat, datePart, partsFormat, listed } = form;

  const optionText = (/** @type {HTMLOptionElement} */ option) => clean(option.label || option.textContent);

  /** A dropdown's real choices, without a "Select…" line at the top. */
  const choices = (/** @type {HTMLSelectElement} */ select) =>
    [...select.options].filter((option, index) => !option.disabled && !(option.value === '' && (index === 0 || !optionText(option))));

  /** What a dropdown built from the page's own elements offers. "Clear all" and headings can't be selected. @param {any} element @returns {{option: any, text: string, isOn: boolean}[]} */
  const pickable = (element) =>
    deep(partIn(element)?.list ?? element, '[role="option"][aria-selected]:not([aria-disabled="true"])').map((/** @type {any} */ option) => ({ option, text: form.textOf(option) || clean(option.getAttribute('aria-label')), isOn: option.getAttribute('aria-selected') === 'true' }));

  form.optionsOf = (/** @type {any} */ { id, kind, element, controls }) => {
    if (kind === 'select') return choices(element).map(optionText);
    if (kind === 'toggles') return controls.map(choiceText).filter(Boolean);
    if (kind === 'picker') return pickable(element).map(({ text }) => text);
    if (kind === 'menu') return (menuOf(element) ?? []).map((/** @type {any} */ { text }) => text);
    if (kind === 'list') {
      const known = form.listInfo({ id }).options;
      return known?.length ? known : undefined;
    }
    if (kind === 'popup') return form.popupOf(element)?.options.map((/** @type {any} */ { text }) => text);
    if (kind === 'finder') return form.finderInfo({ id }).options?.length ? form.finderInfo({ id }).options : undefined;
    if (kind === 'text' && element.list) return [...element.list.options].map((option) => option.value || optionText(option));
    return undefined;
  };

  form.typeOf = (/** @type {any} */ field) => {
    if (field.kind === 'finder') return form.finderInfo(field).options?.length ? 'choice' : 'search';
    if (field.kind !== 'list') return undefined;
    if (field.element.dataset?.uxiWidgetType === 'selectinput' && /^(?:school or university|field of study)$/i.test(field.label)) return 'search';
    if (form.isMultiList(field)) return 'multi_choice';
    return form.listInfo(field).search ? 'search' : 'choice';
  };

  /** Turns a date the page shows into YYYY-MM-DD. */
  const toIso = (/** @type {string} */ text, /** @type {string} */ format) => {
    // A picker can display a local format while storing an ISO date.
    if (/^\d{4}-\d{2}(?:-\d{2})?$/.test(text)) return format.includes('DD') ? text : text.slice(0, 7);
    const parts = text.match(/\d+/g) ?? [];
    /** @type {string[]} */
    const names = format.match(/YYYY|MM|DD/g) ?? [];
    // A calendar can write its date any way it likes, such as "December 28, 2026".
    const read = /[a-z]/i.test(text) || (names[0] === 'YYYY' && !/^\d{4}/.test(text)) ? form.readDate(text) : undefined;
    if (read) return format.includes('DD') ? read : read.slice(0, 7);
    if (parts.length !== names.length || ![2, 3].includes(parts.length)) return text;
    const part = (/** @type {string} */ name) => parts[names.indexOf(name)].padStart(2, '0');
    return ['YYYY', 'MM', 'DD'].filter((name) => names.includes(name)).map(part).join('-');
  };

  form.valueOf = (/** @type {any} */ field) => {
    const { kind, element, controls, multi } = field;
    if (kind === 'check') return isOn(element);
    if (kind === 'list') return form.listValue(field);
    if (kind === 'finder') return form.finderValue(element);
    if (kind === 'popup') return (form.popupOf(element)?.options ?? []).filter((/** @type {any} */ { box }) => box.checked).map((/** @type {any} */ { text }) => text);
    // Until something is chosen, it says "Choose".
    if (kind === 'menu') return (menuOf(element) ?? []).map((/** @type {any} */ { text }) => text).find((/** @type {string} */ text) => same(text, element.textContent)) ?? '';
    if (kind === 'rich') return element.innerText.trim();
    if (kind === 'date') return boxOf(element).type === 'text' ? toIso(boxOf(element).value, dateFormat(element)) : boxOf(element).value;
    if (kind === 'parts') {
      if (controls.every((/** @type {any} */ control) => !control.value)) return '';
      return partsFormat(controls).split('-').map((/** @type {string} */ part) => {
        const { value } = controls.find((/** @type {any} */ control) => datePart(control) === part);
        return value ? value.padStart(part.length, '0') : part;
      }).join('-');
    }
    if (kind === 'text') return boxOf(element).value;
    if (kind === 'picker') {
      const picked = pickable(element).filter(({ isOn }) => isOn).map(({ text }) => text);
      return multi ? picked : (picked[0] ?? '');
    }
    const chosen = kind === 'select'
      ? choices(element).filter((option) => option.selected).map(optionText)
      : controls.filter(isOn).map(choiceText).filter(Boolean);
    return multi ? chosen : (chosen[0] ?? '');
  };

  const isEmpty = (/** @type {any} */ value) => value === '' || value === false || (Array.isArray(value) && !value.length);

  /** The answer as a list of option texts. @param {any} value */
  const answers = (value) =>
    (Array.isArray(value) ? value : [value])
      .map((item) => (typeof item === 'boolean' ? (item ? 'Yes' : 'No') : String(item)))
      .filter((item) => item !== '');

  /** @param {any} value @param {any} field @returns {boolean | undefined} */
  const asBoolean = (value, field) => {
    if (typeof value === 'boolean') return value;
    const text = String(value);
    if (/^(true|yes)$/i.test(text) || same(text, field.label)) return true;
    return /^(false|no|)$/i.test(text) ? false : undefined;
  };

  /** Finds each answer among options. @param {{text: string}[]} options @param {string[]} wanted */
  const findAll = (options, wanted) => {
    const found = [];
    for (const answer of wanted) {
      const { option, several } = match(options, answer);
      if (!option) {
        return {
          problem: {
            status: 'no_match',
            message: several
              ? `More than one option says "${answer}". Ask the Applicant to choose on the page.`
              : `No option says "${answer}". Choose from the options exactly as written.`,
            ...listed(options.map(({ text }) => text)),
          },
        };
      }
      found.push(option);
    }
    return { found };
  };

  /** Clicks a choice, or its label if the page ignores that. @param {any} field @param {any} control */
  const flip = async (field, control) => {
    const before = isOn(control);
    const text = choiceText(control);
    // One that looks ignored may be showing another choice by now, which nobody asked for.
    const isIgnored = () => control.isConnected && isOn(control) === before && choiceText(control) === text && form.questionFor(field.id)?.controls.includes(control);
    if (control instanceof HTMLInputElement) control.click();
    else press(choiceIn(control) ?? control);
    await sleep(30);
    if (control.labels?.length && isIgnored()) {
      press(control.labels[0]);
      await sleep(30);
    }
    // Workable wraps each hidden radio button in an element of its own, and only the inside one listens.
    const inner = control instanceof HTMLInputElement ? null : control.querySelector('input[type=radio], input[type=checkbox]');
    if (inner && isIgnored()) {
      press(inner.labels?.[0] ?? inner);
      await sleep(80);
    }
  };

  const DONE = { status: 'filled' };
  const digits = (/** @type {any} */ value) => String(value).replace(/\D/g, '');

  /** Whether a text box is for a whole phone number. Many aren't marked as one, so go by the question too. */
  const isPhone = (/** @type {any} */ { element: owner, label }) => {
    const element = boxOf(owner);
    if (element.type === 'tel' || /^tel(-national)?$/.test(element.autocomplete)) return true;
    return element.type === 'text' && /\b(tele)?phone\b|\b(mobile|cell)( number)?$/i.test(label) && !/\b(code|ext|extension|type|country)\b/i.test(label);
  };

  /** The ten digits of a US or Canadian phone number, without the country code. */
  const tenDigits = (/** @type {any} */ text) => /^\s*(?:\+?1\D*)?(\d{3}\D*\d{3}\D*\d{4})\s*$/.exec(String(text))?.[1].replace(/\D/g, '');

  /** Some pages cut a phone number short once it's typed. The bare ten digits fit where a written-out number doesn't. */
  const keepPhone = async (/** @type {any} */ element, /** @type {string} */ text) => {
    const bare = tenDigits(text);
    if (!bare) return;
    // The page may send it to its server first, so give it a moment to change what was typed.
    // Chrome runs a background tab's timers only once a second, so there it needs longer.
    const settled = async (/** @type {string} */ typed) => {
      const deadline = Date.now() + (document.hidden ? 2000 : 800);
      while (Date.now() < deadline && element.isConnected && element.value === typed) await sleep(50);
    };
    await settled(text);
    if (!element.isConnected || !element.value || digits(element.value).endsWith(bare)) return;
    setText(element, bare);
    await settled(bare);
  };

  /** @type {Record<string, (field: any, value: any) => Promise<any>>} */
  const fillKind = {
    async text(field, value) {
      const { element: owner } = field;
      const element = boxOf(owner);
      const text = String(Array.isArray(value) ? value.join(', ') : value);
      if (element.maxLength >= 0 && text.length > element.maxLength) {
        return { status: 'rejected', message: `This field takes at most ${element.maxLength} characters. Send a shorter answer.` };
      }
      // Some compensation widgets commit on a debounced input event before blur.
      if (/\b(?:desired|expected) (?:compensation|salary|pay)\b/i.test(field.label) &&
          (element instanceof HTMLTextAreaElement || element.type === 'text')) {
        focus(element);
        form.type(element, text);
        await sleep(350);
        if (element.isConnected && element.value === text) element.dispatchEvent(new Event('change', { bubbles: true }));
        blur(element);
      } else setText(element, text);
      if (isPhone(field)) await keepPhone(element, text);
      return DONE;
    },

    async rich({ element }, value) {
      focus(element);
      getSelection()?.selectAllChildren(element);
      document.execCommand(String(value) ? 'insertText' : 'delete', false, String(value));
      blur(element);
      return DONE;
    },

    async date({ element: owner }, value) {
      const format = dateFormat(owner);
      const element = boxOf(owner);
      let text = String(value);
      const [, year, month, day] = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(text) ?? [];
      if (text && element.type === 'text') {
        if (!format.includes('DD')) {
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return { status: 'rejected', message: 'Send the month as YYYY-MM.' };
        } else if (!day) return { status: 'rejected', message: 'Send the date as YYYY-MM-DD.' };
        text = format.replace('YYYY', year).replace('MM', month).replace('DD', day);
      } else if (text && element.type === 'month' && year) text = `${year}-${month}`;
      setText(element, text);
      if (text && !element.value) return { status: 'rejected', message: `Send this as ${format}.` };
      if (element.type === 'text') form.key(element, 'Escape');
      return DONE;
    },

    async parts({ controls }, value) {
      const format = partsFormat(controls);
      const text = String(value).trim();
      const [, YYYY = '', MM = '', DD = ''] = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text) ?? [];
      const sent = /** @type {Record<string, string>} */ ({ YYYY, MM, DD });
      const isReal = !MM || new Date(`${YYYY}-${MM}-${DD || '01'}T00:00:00Z`).toJSON()?.startsWith(`${YYYY}-${MM}`);
      if (text && (!isReal || format.split('-').some((/** @type {string} */ part) => !sent[part]))) return { status: 'rejected', message: `Send a real date as ${format}.` };
      // Leaving halfway makes the page complain about an unfinished date, so only leave at the end.
      for (const control of controls) {
        focus(control);
        form.type(control, sent[/** @type {string} */ (datePart(control))]);
        await sleep(30);
      }
      blur(controls.at(-1));
      await sleep(30);
      return DONE;
    },

    async select({ element, multi }, value) {
      const wanted = answers(value);
      if (!multi && wanted.length > 1) return { status: 'no_match', message: 'This question takes one answer.', ...listed(choices(element).map(optionText)) };
      const { found, problem } = findAll(choices(element).map((option) => ({ option, text: optionText(option) })), wanted);
      if (problem) return problem;
      const chosen = /** @type {any[]} */ (found).map(({ option }) => option);
      focus(element);
      if (multi) for (const option of element.options) option.selected = chosen.includes(option);
      else element.selectedIndex = chosen.length ? chosen[0].index : [...element.options].findIndex((option) => option.value === '');
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      blur(element);
      return DONE;
    },

    async toggles(field, value) {
      const wanted = answers(value);
      const optionsOf = (/** @type {any} */ { controls }) => controls.map((/** @type {any} */ control) => ({ control, text: choiceText(control) })).filter((/** @type {any} */ option) => option.text);
      const all = optionsOf(field);
      if (!field.multi && wanted.length > 1) return { status: 'no_match', message: 'This question takes one answer.', ...listed(all.map((/** @type {any} */ { text }) => text)) };
      const { found, problem } = findAll(all, wanted);
      if (problem) return problem;
      let now = all;
      for (const { text } of all) {
        const want = /** @type {any[]} */ (found).some((option) => option.text === text);
        if (!want && !field.multi) continue;
        // Each press can make the page redraw, so find the choices again after it.
        now ??= optionsOf(form.questionFor(field.id) ?? { controls: [] });
        const control = now.find((/** @type {any} */ option) => option.text === text)?.control;
        if (!control || isOn(control) === want) continue;
        await flip(field, control);
        now = undefined;
      }
      return DONE;
    },

    async picker(field, value) {
      const wanted = answers(value);
      const all = pickable(field.element);
      if (!field.multi && wanted.length > 1) return { status: 'no_match', message: 'This question takes one answer.', ...listed(all.map(({ text }) => text)) };
      const { found, problem } = findAll(all, wanted);
      if (problem) return problem;
      const isOpen = () => partIn(field.element)?.control.getAttribute('aria-expanded') === 'true';
      const wasOpen = isOpen();
      for (const { text } of all) {
        const item = pickable(field.element).find((option) => option.text === text);
        const want = /** @type {any[]} */ (found).some((option) => option.text === text);
        if (!item || item.isOn === want || (!want && !field.multi)) continue;
        press(item.option);
        await sleep(50);
      }
      if (isOpen() && !wasOpen) press(partIn(field.element)?.control);
      return DONE;
    },

    async menu({ element }, value) {
      const [wanted, ...more] = answers(value);
      const options = menuOf(element) ?? [];
      if (more.length) return { status: 'no_match', message: 'This question takes one answer.', ...listed(options.map((/** @type {any} */ { text }) => text)) };
      if (wanted === undefined) return { status: 'rejected', message: "This dropdown can't be cleared." };
      const { found, problem } = findAll(options, [wanted]);
      if (problem) return problem;
      press(element);
      await sleep(50);
      press(/** @type {any[]} */ (found)[0].link);
      await sleep(80);
      if (element.getAttribute('aria-expanded') === 'true') press(element);
      return DONE;
    },

    async popup({ element }, value) {
      const { found, problem } = findAll(form.popupOf(element)?.options ?? [], answers(value));
      return problem ?? form.fillPopup(element, /** @type {any[]} */ (found).map(({ text }) => text));
    },

    async finder(field, value) {
      const wanted = answers(value);
      if (wanted.length > 1) return { status: 'no_match', message: 'This question takes one answer.', ...listed(form.finderInfo(field).options) };
      return form.fillFinder(field, wanted);
    },

    async check(field, value) {
      const want = asBoolean(value, field);
      if (want === undefined) return { status: 'no_match', message: 'This is a single checkbox. Send true or false.' };
      if (isOn(field.element) !== want) await flip(field, field.element);
      return DONE;
    },

    async list(field, value) {
      const wanted = answers(value);
      if (wanted.length > 1 && !form.isMultiList(field)) {
        return { status: 'no_match', message: 'This question takes one answer.', ...listed(form.listInfo(field).options, form.listInfo(field).total) };
      }
      return form.fillList(field, wanted);
    },
  };

  const plain = (/** @type {any} */ value) => String(value).replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim();

  /** An amount such as "$70,720", as a number. Anything starting with a zero is more likely a zip code or an ID. @param {any} text */
  const amount = (text) => {
    const [, figure] = /^\s*[$€£]?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*$/.exec(String(text)) ?? [];
    return figure && !/^0\d/.test(figure) ? Number(figure.replaceAll(',', '')) : undefined;
  };

  /** Whether the page holds the answer that was sent. @param {any} field @param {any} held @param {any} value @param {any} filled */
  const holds = (field, held, value, filled) => {
    const { kind } = field;
    const element = boxOf(field.element);
    if (kind === 'check') return held === asBoolean(value, field);
    if (Array.isArray(held)) {
      const wanted = [...new Set(answers(value))];
      const remaining = held.slice();
      if (remaining.length !== wanted.length) return false;
      for (const answer of wanted) {
        const at = remaining.findIndex((item) => same(item, answer));
        if (at < 0) return false;
        remaining.splice(at, 1);
      }
      return true;
    }
    if (kind === 'text' || kind === 'rich') {
      const text = Array.isArray(value) ? value.join(', ') : value;
      if (plain(held) === plain(text)) return true;
      if (element.type === 'number') return held !== '' && Number(held) === Number(text);
      // Workday shows 70720 as 70,720.
      if (amount(held) !== undefined && amount(held) === amount(text)) return true;
      // Phone boxes often add their own spacing, or move the country code out.
      const [shorter, longer] = [digits(held), digits(text)].sort((a, b) => a.length - b.length);
      return isPhone(field) && shorter.length >= (tenDigits(text) ? 10 : 7) && longer.endsWith(shorter);
    }
    if (kind === 'date' || kind === 'parts') {
      const sent = (element.readOnly && form.readDate(String(value))) || String(value);
      return held !== '' && (sent.startsWith(held) || held.startsWith(sent));
    }
    return same(held, answers(value)[0] ?? '') || (filled?.shows !== undefined && filled.shows === held);
  };

  const CANT_TYPE = { status: 'not_understood', message: "Form can't type in this field. Ask the Applicant to fill it." };

  /** A box that takes no typing can still have a calendar to choose from. @param {any} field @param {any} value */
  const fillReadOnly = async (field, value) => {
    const { element: owner, kind } = field;
    const element = boxOf(owner);
    const date = form.readDate(String(value));
    if (!date && kind === 'date' && String(value)) return { status: 'rejected', message: 'Send the date as YYYY-MM-DD.' };
    if (!date) return CANT_TYPE;
    if (date.length < 10) return { status: 'rejected', message: 'This calendar needs a day too. Send the date as YYYY-MM-DD, with the first of the month if only the month is known.' };
    const before = { error: field.error, value: JSON.stringify(form.valueOf(field)) };
    const outcome = form.valueOf(field) === date ? DONE : await form.pickDate(element, date);
    if (!outcome) return CANT_TYPE;
    if (outcome.status === 'filled') form.noteAnswer(element);
    return { ...outcome, before };
  };

  /** Kinds of question answered by typing. */
  const TYPED = new Set(['text', 'rich', 'date', 'parts']);
  /**
   * How long each answer used to take, in looks at the whole form as fast as they are now. A page had
   * that long to act on it before Form checked, so a check that comes sooner has to wait. The other
   * kinds wait for the page anyway.
   */
  const LOOKS = /** @type {Record<string, number>} */ ({ text: 6, rich: 6, date: 6, parts: 6, select: 9, check: 9, toggles: 24 });
  /** Typed answers that a page may use to choose what a dropdown offers, such as the cities in a zip code. */
  const PLACE = /\b(zip|post(al)?[ -]?code|city|town|county|state|province|region|country|address|location|school|university|college|employer|company)\b/i;

  form.fillers.push({
    matches: fieldOf,
    find: form.questionFor,

    async fill(/** @type {any} */ element, /** @type {any} */ value, /** @type {any} */ field) {
      if (field.controls.every((/** @type {any} */ control) => control.disabled || control.getAttribute('aria-disabled') === 'true')) {
        return { status: 'rejected', message: 'The page has this field turned off. It may depend on another answer.' };
      }
      if (['text', 'date'].includes(field.kind) && boxOf(element).readOnly) {
        return fillReadOnly(field, value);
      }
      const before = { error: field.error, value: JSON.stringify(form.valueOf(field)) };
      const outcome = await fillKind[field.kind](field, value);
      // Looking in every dropdown again takes far longer than typing, so only do it after an answer they could depend on.
      if (!TYPED.has(field.kind) || PLACE.test(field.label)) {
        form.looking(() => {
          form.forgetOptions();
          form.forgetFinders();
        });
      }
      return { ...outcome, before, ...(LOOKS[field.kind] && { quick: LOOKS[field.kind] * form.lookMs }) };
    },

    check(/** @type {any} */ element, /** @type {any} */ value, /** @type {any} */ filled) {
      const field = fieldOf(element);
      const held = form.valueOf(field);
      const { validity } = boxOf(element);
      const shows = Array.isArray(held) ? held.join(', ') : held;
      if (field.kind === 'check' && asBoolean(value, field) === false && held === false && value === false) return { status: 'filled' };
      if ((value !== false && isEmpty(value)) || (field.kind === 'check' && asBoolean(value, field) === false)) {
        return isEmpty(held) ? { status: 'empty' } : { status: 'rejected', message: `The page wouldn't clear this. It still holds "${shows}".` };
      }
      if (isEmpty(held)) {
        const silent = field.kind === 'toggles' && field.controls.map((/** @type {any} */ control) => choiceIn(control) ?? control).every((/** @type {any} */ control) => !(control instanceof HTMLInputElement) && !['aria-checked', 'aria-pressed', 'aria-selected'].some((name) => control.hasAttribute(name)));
        if (silent) return { status: 'not_understood', message: "Form pressed the button, but the page doesn't show which one is chosen. Ask the Applicant to check it." };
        if (field.kind === 'text' && /\b(?:salary|compensation|pay)\b/i.test(field.label) && !/\d/.test(String(value))) {
          return { status: 'empty', message: 'The page kept nothing, so this box probably takes only a number. Leave it blank if it isn\'t required. Otherwise ask the Applicant for a figure, and never make one up.' };
        }
        return { status: 'empty', message: `The page didn't keep that answer.${field.error ? ` It says: ${field.error}` : ' Try again, or ask the Applicant to fill it.'}` };
      }
      if (field.kind === 'text' && !holds(field, held, value, filled) && amount(held) !== undefined && amount(value) === undefined && /\d/.test(String(value))) {
        return { status: 'rejected', message: `This box takes only a number, so the page turned that into "${shows}". Send just the number, such as 70720.` };
      }
      if (!holds(field, held, value, filled)) return { status: 'rejected', message: `The page now holds "${shows}" instead.` };
      // Some pages keep showing "required" until the next submit, even once there's an answer.
      const stale = /required|blank|empty|missing/i.test(field.error ?? '') && !/valid/i.test(field.error ?? '') && validity?.valid !== false;
      if (!field.error || stale) return { status: 'filled' };
      // Many pages only check an answer again on submit, so an error about the old answer says nothing about this one.
      if (filled?.before?.error === field.error && filled.before.value !== JSON.stringify(held) && validity?.valid !== false) {
        return { status: 'filled', message: `The page still shows an error from before this answer: "${field.error}" It may clear when you submit.` };
      }
      return { status: 'rejected', message: `The page says: ${field.error}` };
    },
  });

  /** @param {string[]} options */
  const results = (options) =>
    options.length ? listed(options) : { options, reason: 'no_match', message: 'Nothing matched. Try a shorter search, or "Other" if the list may not have the answer.' };

  /** Options for a search, for the Bot to choose from. @param {string} id @param {string} query */
  form.search = async (id, query) => {
    const element = form.elementOf(id);
    const field = element && fieldOf(element);
    if (!field) return undefined;
    if (field.kind === 'list' || field.kind === 'finder') {
      const finder = field.kind === 'finder';
      const before = finder ? '' : JSON.stringify(form.listValue(field));
      field.searchReason = undefined;
      const found = results(await (finder ? form.searchFinder : form.searchList)(field, query));
      if (!found.options?.length) {
        found.reason = field.searchReason ?? (form.listInfo(field).unread ? 'loading' : 'no_match');
        if (found.reason === 'list_not_open') found.message = 'No list opened after typing. Check any earlier required fields and try again.';
        if (found.reason === 'no_options') found.message = 'The list opened without selectable results. Try a shorter search.';
      }
      if (found.reason === 'loading') found.message = "The page was still loading this list, so Form couldn't see its options. Try again in a moment, or ask the Applicant to choose on the page.";
      if (finder) return found;
      const left = [form.listValue(fieldOf(element) ?? field)].flat().filter(Boolean);
      if (!left.length || JSON.stringify(form.listValue(fieldOf(element) ?? field)) === before) return found;
      return { ...found, message: `The page chose "${left.join('", "')}" during the search, and Form couldn't undo it. Correct this field with fill_form before going on.` };
    }
    const options = form.optionsOf(field);
    if (!options) return { options: [], reason: 'not_searchable', message: 'This field has no options. Fill it with fill_form.' };
    return results(options.filter((/** @type {string} */ option) => option.toLowerCase().includes(query.toLowerCase())));
  };
})();
