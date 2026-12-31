/**
 * Two kinds of question whose choices aren't on the page until they're opened:
 *
 * - finder: a search box and its list, both kept inside the page's own kind of element.
 *   SmartRecruiters builds its dropdowns this way.
 * - popup: Taleo's box that only shows what was chosen in a pop-up of checkboxes.
 */
(() => {
  const form = globalThis.__form;
  if (form.popupOf) return;
  const { clean, shown, sleep, until, focus, blur, key, press, type, deep, partIn, textOf, same, match } = form;

  // Taleo's pop-ups

  const POPUP = '.oracletaleocwsv2-multiselect';
  /** The pop-up behind a box, if it has one. @param {any} element */
  form.popupOf = (element) => {
    if (!element.matches(`${POPUP} input.oracletaleocwsv2-multiselect-input`)) return undefined;
    const root = element.closest(POPUP);
    const boxes = [...root.querySelectorAll('.oracletaleocwsv2-multiselect-content input[type="checkbox"]')];
    if (!boxes.length) return undefined;
    return {
      opener: root.querySelector('button.oracletaleocwsv2-multiselect-trigger') ?? element,
      save: root.querySelector('.oracletaleocwsv2-bottom-content .oracletaleocwsv2-close-popup-trigger:not(.oracletaleocwsv2-revert-data)'),
      options: boxes.map((box) => ({ box, text: clean((box.labels?.[0] ?? box.nextElementSibling ?? box.parentElement)?.textContent) })),
    };
  };
  /** Its checkboxes belong to that question, not to one of their own. */
  form.isInPopup = (/** @type {Element} */ element) => Boolean(element.closest(`${POPUP}-popup`));

  /** @param {any} element @param {string[]} wanted the options' own words */
  form.fillPopup = async (element, wanted) => {
    const now = () => form.popupOf(element);
    const isOpen = () => now()?.options.some((/** @type {any} */ { box }) => shown(box) || shown(box.parentElement));
    if (!isOpen()) {
      press(now()?.opener);
      if (!(await until(isOpen, 3000))) return { status: 'not_understood', message: "Form couldn't open this list. Ask the Applicant to choose on the page." };
    }
    for (const { text } of now().options) {
      const option = now().options.find((/** @type {any} */ other) => other.text === text);
      if (option && option.box.checked !== wanted.includes(text)) {
        option.box.click();
        await sleep(50);
      }
    }
    // Closing it any other way puts the old answer back.
    if (now().save) press(now().save);
    await until(() => !isOpen(), 2000);
    return { status: 'filled' };
  };

  // Search boxes with a list, inside one element

  const NOTHING = /^(no|0) (items?|results?|match(es)?|options?|data|locations?)\b.{0,40}$|^(loading|searching)\b/i;
  /** What each one offers before anything is typed, by field id. @type {Map<string, {options?: string[]}>} */
  const learned = new Map();

  const partsOf = (/** @type {any} */ element) => {
    const part = /** @type {{control: any, list: any}} */ (partIn(element));
    if (!part?.control || part.list) return part;
    // Some widgets mount the menu outside their shadow root. Only follow this input's ID.
    const id = part.control.getAttribute('aria-controls') || part.control.getAttribute('aria-owns');
    const list = id && (part.control.getRootNode().getElementById(id) || document.getElementById(id));
    return list && shown(list) ? { ...part, list } : part;
  };
  /** @param {any} element @returns {{option: any, text: string}[]} */
  const optionsIn = (element) => {
    const { control, list } = partsOf(element) ?? {};
    if (!list || control.getAttribute('aria-expanded') === 'false') return [];
    const marked = deep(list, '[role="option"]');
    return (marked.length ? marked : [...list.children])
      .filter((/** @type {any} */ option) => shown(option) && option.getAttribute('aria-disabled') !== 'true')
      .map((/** @type {any} */ option) => ({ option, text: textOf(option) || clean(option.getAttribute('aria-label')) || clean(option.getAttribute('label')) || form.innerText(option) }))
      .filter((/** @type {any} */ { text }) => text && !NOTHING.test(text));
  };

  /** Whether an open list says it found nothing. It may say it's still searching instead. @param {any} element */
  const foundNothing = (element) => {
    const { list } = partsOf(element) ?? {};
    return Boolean(list) && /^(no|0) /i.test(textOf(list)) && NOTHING.test(textOf(list));
  };

  /** Waits for the options to stop changing. @param {any} element @param {number} limitMs @param {string} [wanted] @param {string} [old] what was offered before a search */
  const settled = async (element, limitMs, wanted, old) => {
    const start = Date.now();
    let [last, since] = ['', start];
    for (;;) {
      const options = optionsIn(element);
      const state = options.map(({ text }) => text).join('\n');
      const now = Date.now();
      if (state !== last) [last, since] = [state, now];
      const isAnswer = options.length && (state !== old || now - start > 1500);
      if (isAnswer && now - since >= (wanted !== undefined && match(options, wanted).option ? 150 : 400)) return options;
      if (now - start >= limitMs || (!options.length && now - start > 1500 && foundNothing(element))) return options;
      await sleep(50);
    }
  };

  const open = async (/** @type {any} */ element) => {
    const { control } = partsOf(element);
    focus(control);
    await sleep(30);
    if (control.getAttribute('aria-expanded') !== 'true') press(control);
    if (!(await until(() => control.getAttribute('aria-expanded') === 'true', 300))) key(control, 'ArrowDown');
    return settled(element, 1200);
  };

  const close = async (/** @type {any} */ element, /** @type {string} */ original) => {
    const { control } = partsOf(element) ?? {};
    if (!control) return;
    if (control.value !== original) type(control, original);
    if (control.getAttribute('aria-expanded') === 'true') key(control, 'Escape');
    blur(control);
    await sleep(50);
  };

  form.finderInfo = (/** @type {any} */ { id }) => learned.get(id) ?? {};
  form.finderValue = (/** @type {any} */ element) => clean(partsOf(element)?.control.value);

  /** Finds out what each one offers, so the Bot can choose. */
  form.lookInFinders = async (/** @type {any[]} */ fields) => {
    for (const { id, kind, element } of fields) {
      if (kind !== 'finder' || learned.get(id)?.options || !element.isConnected || partsOf(element)?.control.disabled) continue;
      const original = partsOf(element).control.value;
      const options = await open(element);
      learned.set(id, { options: [...new Set(options.map(({ text }) => text))] });
      await close(element, original);
    }
  };
  form.forgetFinders = () => {
    if (!learned.size) return;
    for (const { id, kind, element } of form.scan()) if (kind === 'finder' && !form.finderValue(element)) learned.delete(id);
  };

  const search = async (/** @type {any} */ element, /** @type {string} */ query, /** @type {string} */ wanted = query) => {
    const old = optionsIn(element).map(({ text }) => text).join('\n');
    const { control } = partsOf(element);
    type(control, query);
    const first = await settled(element, 1800, wanted, old);
    if (first.length || foundNothing(element) || !query || query.length > 80 || !control.isConnected) return first;
    const busy = partsOf(element)?.list?.getAttribute('aria-busy') === 'true';
    if (!busy) {
      type(control, '');
      let prefix = '';
      for (const letter of query) {
        if (!control.isConnected) return [];
        type(control, prefix += letter);
        await sleep(25);
      }
      if (control.getAttribute('aria-expanded') !== 'true') key(control, 'ArrowDown');
    }
    return settled(element, 4200, wanted, old);
  };

  // A city name alone is ambiguous. Only equate locations when all three parts match.
  const states = new Map(('AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|' +
    'FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|' +
    'MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|' +
    'NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|' +
    'SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming')
    .toLowerCase().split('|').map((item) => [item.slice(3), item.slice(0, 2)]));
  const locationKey = (/** @type {string} */ text) => {
    const parts = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(',').map(clean);
    if (parts.length !== 3 || !/^(?:us|usa|united states(?: of america)?)$/.test(parts[2])) return undefined;
    return [parts[0], states.get(parts[1]) ?? parts[1]].join(',');
  };

  form.locationKey = locationKey;

  /** @param {any} field @param {string[]} wanted */
  form.fillFinder = async ({ element, label }, [wanted]) => {
    const original = partsOf(element).control.value;
    if (wanted === undefined) {
      await close(element, '');
      return { status: 'filled' };
    }
    if (same(original, wanted)) return { status: 'filled' };
    const first = await open(element);
    let options = first;
    let found = match(options, wanted);
    if (!found.option) {
      options = await search(element, wanted);
      found = match(options, wanted);
    }
    // Places are often listed under their first part: "Austin" finds "Austin, TX, United States".
    if (!found.option && !found.several && wanted.includes(',')) {
      const shorter = await search(element, wanted.split(',')[0].trim(), wanted);
      if (shorter.length) options = shorter;
      found = match(shorter, wanted);
      const location = locationKey(wanted);
      if (!found.option && !found.several && /^(?:city(?: or town)?|(?:current )?location)$/i.test(label) && location) {
        const matches = options.filter(({ text }) => locationKey(text) === location);
        found = { option: matches.length === 1 ? matches[0] : undefined, several: matches.length > 1 };
      }
    }
    if (!found.option) {
      const offered = [...new Set((options.length ? options : first).map(({ text }) => text))];
      await close(element, original);
      return form.noMatch(wanted, { several: found.several, offered });
    }
    const { option, text } = /** @type {any} */ (found.option);
    press(option);
    const closed = await until(() => partsOf(element)?.control.getAttribute('aria-expanded') !== 'true', 1000);
    if (!closed && option.id && option.isConnected && shown(option)) {
      const { control } = partsOf(element);
      if (!control.getAttribute('aria-activedescendant')) key(control, 'ArrowDown');
      await sleep(100);
      if (control.getAttribute('aria-expanded') === 'true' && control.getAttribute('aria-activedescendant') === option.id &&
          optionsIn(element).some(row => row.option === option && row.text === text)) key(control, 'Enter');
    }
    await sleep(80);
    const after = form.finderValue(element);
    blur(partsOf(element).control);
    // Typing alone isn't an answer: the page only keeps what was chosen.
    return { status: 'filled', ...(after && (text.includes(after) || after.includes(text)) ? { shows: after } : {}) };
  };

  form.searchFinder = async (/** @type {any} */ field, /** @type {string} */ query) => {
    const { element } = field;
    const original = partsOf(element).control.value;
    const options = await open(element);
    const found = query ? await search(element, query) : options;
    const { list, control } = partsOf(element) ?? {};
    if (!found.length) field.searchReason = foundNothing(element) ? 'no_match' :
      list?.getAttribute('aria-busy') === 'true' || (list && /^(searching|loading)/i.test(textOf(list))) ? 'loading' :
      !list || control?.getAttribute('aria-expanded') === 'false' ? 'list_not_open' : 'no_options';
    const texts = [...new Set(found.map(({ text }) => text))];
    await close(element, original);
    return texts;
  };
})();
