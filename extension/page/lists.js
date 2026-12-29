/** Custom dropdowns and searchable lists: opening them, reading their options and picking one. */
(() => {
  const form = globalThis.__form;
  if (form.lookInside) return;
  const { clean, shown, nameOf, textOf, targets, sleep, until, focus, blur, key, press, type } = form;

  /**
   * What each list turned out to be, by field id. `searches` maps an option to the
   * search that found it, and `inside` maps an option to the groups it was seen in, each as
   * the names to choose on the way there. `total` is how many options there are if `options`
   * isn't all of them, `read` is how a searchable list was last read, and `isDeaf` is one
   * that didn't answer a search.
   * @type {Map<string, {options?: string[], multi: boolean, search: boolean, total?: number, read?: any, isDeaf?: boolean, searches: Map<string, string>, inside: Map<string, string[][]>}>}
   */
  const learned = new Map();
  const about = (/** @type {any} */ field) => {
    let known = learned.get(field.id);
    if (!known) learned.set(field.id, (known = { multi: false, search: false, searches: new Map(), inside: new Map() }));
    return known;
  };

  /**
   * What makes two answers the same: letters, digits and symbols that change the
   * meaning ("C" and "C++", "1-2" and "12", "< 5" and "> 5"). Case, spacing and
   * other punctuation don't count.
   */
  const essence = (/** @type {string} */ text) =>
    clean(text)
      .toLowerCase()
      .replace(/(\d),(?=\d{3}(\D|$))/g, '$1')
      .replace(/[^\p{L}\p{M}\p{N}+#<>=≤≥%$€£&]+/gu, (/** @type {string} */ gap, /** @type {number} */ at, /** @type {string} */ all) => {
        if (!/\d/.test(all[at - 1] ?? '') || !/\d/.test(all[at + gap.length] ?? '')) return '';
        return gap === '.' ? '.' : ' ';
      });

  const same = (/** @type {string} */ a, /** @type {string} */ b) =>
    clean(a).toLowerCase() === clean(b).toLowerCase() || (essence(a) !== '' && essence(a) === essence(b));

  /** The one option that says what's wanted. @template {{text: string}} T @param {T[]} options @param {string} wanted */
  const match = (options, wanted) => {
    const exact = options.filter(({ text }) => clean(text).toLowerCase() === clean(wanted).toLowerCase());
    const found = exact.length ? exact : options.filter(({ text }) => same(text, wanted));
    return { option: found.length === 1 ? found[0] : undefined, several: found.length > 1 };
  };

  /**
   * Workday's searchable lists: a plain-looking box that searches on Enter, with the answers
   * so far beside it in a list of their own.
   */
  const isPrompt = (/** @type {any} */ element) => element.dataset?.uxiWidgetType === 'selectinput';
  const CHOSEN = '[data-automation-id="selectedItemList"]';
  const listboxes = (/** @type {ParentNode} */ root = document) =>
    [...root.querySelectorAll('[role="listbox"], [data-automation-id="activeListContainer"]')].filter((list) => shown(list) && !list.matches(CHOSEN));
  /** What a searchable list shows in place of options when a search finds nothing. */
  const NOTHING = /^no (items?|results?|match(es)?|options?)\b.{0,30}$/i;

  const isBox = (/** @type {any} */ element) => element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
  const canType = (/** @type {any} */ element) => isBox(element) && !element.readOnly;

  /** A plain box that suggests answers. It has nothing to show until something is typed. */
  const isPlain = (/** @type {any} */ element) =>
    isBox(element) && !isPrompt(element) && element.getAttribute('role') !== 'combobox' && !element.hasAttribute('aria-autocomplete') && !element.parentElement?.closest('[role="combobox"]');

  /** @type {WeakMap<object, any>} */
  const boxes = new WeakMap();
  /** The widest element around a list's box that holds no other question. */
  const surroundings = (/** @type {any} */ field) => {
    if (boxes.get(field)?.isConnected) return boxes.get(field);
    const others = form.scan().filter((/** @type {any} */ other) => other.id !== field.id).flatMap((/** @type {any} */ other) => other.controls);
    let box = field.element.parentElement;
    while (box.parentElement && !box.parentElement.matches('form, main, body') && !others.some((/** @type {any} */ other) => box.parentElement.contains(other))) {
      box = box.parentElement;
    }
    boxes.set(field, box);
    return box;
  };

  const LISTS = '[class*="dropdown" i], [class*="autocomplete" i], [class*="suggest" i], [class*="typeahead" i], [class*="results" i], [class*="options" i], .pac-container';
  const NOTICE = /(^|[-_\s])(no|empty|loading)[-_]|loading/i;

  /**
   * `lists` are the elements that hold the options, when the page says which those are.
   * @typedef {{options: {element: any, text: string, on: boolean}[], multi: boolean, loading: boolean, lists: Element[]}} OpenList
   */

  /**
   * The open list belonging to a field.
   * @param {any} field @param {Element[]} [already] lists that were open before this one
   * @returns {OpenList | undefined}
   */
  const openList = (field, already = []) => {
    const box = surroundings(field);
    const linked = [...targets(field.element, 'aria-controls'), ...targets(field.element, 'aria-owns')].filter((list) => shown(list) && !list.matches(CHOSEN));
    // A portal may still be closing while the next dropdown opens. Never pool
    // options from different controls, even when both portals are visible.
    const candidates = listboxes().filter((list) => !list.id || ![...document.querySelectorAll('[aria-controls], [aria-owns]')].some((owner) =>
      owner !== field.element && !box.contains(owner) && !owner.contains(field.element) &&
      [owner.getAttribute('aria-controls'), owner.getAttribute('aria-owns')].join(' ').split(/\s+/).includes(list.id)));
    const local = candidates.filter((list) => box.contains(list));
    const nearby = local.length ? local : candidates.filter((list) => !already.includes(list));
    const found = linked.length ? linked : nearby.length === 1 ? nearby : [];
    let loading = [...box.querySelectorAll('[class*="loading" i], [aria-busy="true"]')].some(shown);
    /** @type {any[]} */
    let options = [];
    let multi = false;
    if (found.length) {
      options = [...new Set(found.flatMap((list) => [...list.querySelectorAll('[role="option"]')]))].filter((option) => shown(option) || option.textContent);
      multi = found.some((list) => list.getAttribute('aria-multiselectable') === 'true' || list.querySelector('[aria-multiselectable="true"]'));
      const pending = (/** @type {Element} */ option) => /^(?:searching|loading)(?:…|\.{3})?$/i.test(clean(option.textContent));
      loading ||= options.some(pending);
      loading ||= found.some((list) => list.getAttribute('aria-busy') === 'true' || (!options.length && /^\W*(loading|searching)/i.test(clean(list.textContent))));
      if (!options.length) options = found.flatMap((list) => [...list.querySelectorAll('li')]).filter(shown);
      options = options.filter((option) => !pending(option));
    } else {
      // Older lists don't say what they are, so look for a newly shown box of short lines.
      const candidates = [...box.querySelectorAll(LISTS), ...document.querySelectorAll('.pac-container, .ui-autocomplete')].filter(
        (list) => clean(list.textContent) && shown(list) && !list.contains(field.element) && !NOTICE.test(nameOf(list)),
      );
      if (!candidates.length) return undefined;
      // Each option may be named like a list too: those have no parts, or a twin beside them.
      const lists = candidates.filter((list) => list.children.length && ![...(list.parentElement?.children ?? [])].some((twin) => twin !== list && twin.className === list.className));
      const innermost = lists.filter((list) => !lists.some((other) => other !== list && list.contains(other)));
      options = innermost
        .flatMap((list) => (list.children.length === 1 && list.children[0].matches('ul, ol') ? [...list.children[0].children] : [...list.children]))
        .filter((option) => shown(option) && !NOTICE.test(nameOf(option)));
    }
    return {
      loading,
      multi,
      lists: found,
      options: options
        .filter((option) => option.getAttribute('aria-disabled') !== 'true')
        .map((option) => ({
          element: option,
          text: (textOf(option) || clean(option.getAttribute('aria-label'))).replace(/^([A-Z]{2})(?=[A-Z][a-z].*\+\d+$)/, '$1 '),
          on: option.getAttribute('aria-selected') === 'true' || option.getAttribute('aria-checked') === 'true',
        }))
        .filter((option) => option.text),
    };
  };

  const openLists = () => listboxes();

  /** Closes a list the way a person would: with Escape, or by pressing somewhere else. @param {any} element @param {() => any} isOpen */
  const dismiss = async (element, isOpen) => {
    if (!isOpen()) return;
    key(element, 'Escape');
    if (await until(() => !isOpen(), 100)) return;
    press(document.body);
    await until(() => !isOpen(), 100);
  };

  /** Opens a list and waits for its first options. */
  const open = async (/** @type {any} */ field) => {
    const { element } = field;
    // One left open would be mistaken for another question's.
    if (isPrompt(element)) await dismiss(element, () => openLists().length);
    const already = openLists();
    const look = () => openList(field, already);
    focus(element);
    await sleep(0);
    if (isPlain(element)) return { list: look(), look };
    if (!look()) press(element);
    let list = await until(look, 300);
    if (!list) {
      key(element, 'ArrowDown');
      list = await until(look, isPrompt(element) ? 2000 : 300);
    }
    if (list && !list.options.length) list = await until(() => { const now = look(); return now && !now.loading && now.options.length && now; }, list.loading ? 5000 : isPrompt(element) ? 2000 : 300) || look();
    return { list, look };
  };

  /** Closes a list without choosing, putting back any text that was in the box. */
  const close = async (/** @type {any} */ field, /** @type {string} */ original) => {
    const { element } = field;
    const typed = isBox(element) ? element.value : '';
    blur(element);
    await sleep(30);
    if (typed !== original && isBox(element) && element.value === typed) {
      type(element, original);
      blur(element);
      await sleep(30);
    }
    if (isPrompt(element)) await dismiss(element, () => openLists().length);
    else if (element.getAttribute('aria-expanded') !== 'true' && openList(field)?.lists.length) await dismiss(element, () => openList(field)?.lists.length);
    if (element.getAttribute('aria-expanded') !== 'true') return;
    if (!isBox(element)) {
      press(element);
      await sleep(30);
    }
    if (element.getAttribute('aria-expanded') === 'true') key(element, 'Escape');
    await sleep(30);
  };

  /** The search box inside an open list, for a list whose own button can't be typed in. @param {any} field @param {OpenList | undefined} list */
  const filterBox = (field, list) => {
    for (const element of list?.lists ?? []) {
      let node = element.parentElement;
      for (let up = 0; up < 3 && node && node !== document.body && !node.contains(field.element); up++, node = node.parentElement) {
        const box = [...node.querySelectorAll('input:not([type]), input[type="text"], input[type="search"]')].find((input) => shown(input) && canType(input));
        if (box) return box;
      }
    }
    return undefined;
  };

  /** Scrolls a list that loads as it goes, until it has what's wanted or stops growing. @param {() => OpenList | undefined} look @param {(options: OpenList['options']) => any} isEnough */
  const loadMore = async (look, isEnough) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const list = look();
      const last = list?.options.at(-1)?.element;
      if (!list || !last || isEnough(list.options)) break;
      const count = list.options.length;
      let node = last.parentElement;
      while (node && node !== document.body && node.scrollHeight <= node.clientHeight + 1) node = node.parentElement;
      if (!node || node === document.body) break;
      node.scrollTop = node.scrollHeight;
      node.dispatchEvent(new Event('scroll'));
      if (!(await until(() => (look()?.options.length ?? 0) > count, look()?.loading ? 5000 : 1200))) break;
    }
    return look();
  };

  /**
   * Types a search and waits for the results to stop changing.
   * @param {any} field @param {() => ReturnType<typeof openList>} look @param {string} query
   * @param {string} [wanted] stop early once this option is there
   * @param {any} [box] where to type, if that isn't the field itself
   */
  const search = async (field, look, query, wanted, box = field.element) => {
    type(box, query);
    const start = Date.now();
    let [last, changed, waited] = ['', start, false];
    for (;;) {
      await sleep(60);
      const list = look();
      const now = Date.now();
      const state = JSON.stringify([list?.loading, list?.options.map(({ text }) => text)]);
      if (state !== last) [last, changed] = [state, now];
      const quiet = now - changed;
      if (list?.loading) waited = true;
      else if (wanted && quiet >= 200 && list && match(list.options, wanted).option) return list;
      // Most sites wait for a pause in typing before they start to search.
      else if (now - start >= 900 && quiet >= 300 && (list?.options.length || waited || now - start >= 2500)) return list;
      if (now - start >= 12_000) return list;
    }
  };

  const texts = (/** @type {{options: {text: string}[]} | undefined} */ list) => [...new Set((list?.options ?? []).map(({ text }) => text))];

  const rowsOf = (/** @type {OpenList | undefined} */ list) => JSON.stringify((list?.options ?? []).map(({ text }) => text));
  /** Whether a row is an answer by itself, and not a group with more inside. */
  const isLeaf = (/** @type {Element} */ row) => {
    const LEAF = 'input[type="radio"], input[type="checkbox"], [data-automation-id="promptLeafNode"]';
    return row.matches(LEAF) || Boolean(row.querySelector(LEAF));
  };

  /** The part of an open list that scrolls. @param {() => OpenList | undefined} look */
  const scroller = (look) =>
    /** @type {any} */ (look()?.lists.flatMap((list) => [list, ...(list.parentElement ? [list.parentElement] : []), ...list.querySelectorAll('*')])
      .find((node) => node.scrollHeight > node.clientHeight + 1 && node.clientHeight > 0 && /auto|scroll/.test(getComputedStyle(node).overflowY)));
  const scrollTo = async (/** @type {any} */ node, /** @type {number} */ top) => {
    node.scrollTop = top;
    // Chrome sends no scroll events in a background tab.
    node.dispatchEvent(new Event('scroll'));
    await sleep(50);
  };

  /**
   * Reads a searchable list. A long one only has the rows in view on the page, so this
   * scrolls through it. With `wanted`, `found` has the rows that say that, and the list is
   * left where the first can be pressed.
   *
   * With `enough`, it stops once it has more options than that. It never does while looking
   * for an answer among groups, because a search doesn't find those.
   * `cut` says that it stopped there, and `total` is how many options there are when it
   * didn't reach the end, as far as the page says.
   * @param {() => OpenList | undefined} look @param {string} [wanted] @param {number} [enough]
   */
  const readAll = async (look, wanted, enough = Infinity) => {
    /** @type {Map<string, {text: string, top: number}>} */
    const rows = new Map();
    const seen = new Set();
    const first = { rows: rowsOf(look()), height: scroller(look)?.scrollHeight };
    let [size, flat, cut, isWhole] = [0, true, false, false];
    const start = Date.now();
    for (;;) {
      const node = scroller(look);
      const edge = node ? node.getBoundingClientRect().top - node.scrollTop : 0;
      for (const { element, text } of look()?.options ?? []) {
        const at = Math.round(element.getBoundingClientRect().top - edge);
        const place = element.getAttribute('aria-posinset') ?? String(at);
        if (NOTHING.test(text)) continue;
        rows.set(`${place} ${text}`, { text, top: node?.scrollTop ?? 0 });
        seen.add(text);
        size = Math.max(size, Number(element.getAttribute('aria-setsize')) || 0);
        flat &&= isLeaf(element);
      }
      isWhole = !node;
      cut = Boolean(node) && seen.size > enough && (wanted === undefined || flat);
      if (!node || cut || Date.now() - start > 6000) break;
      const before = node.scrollTop;
      await scrollTo(node, before + Math.max(20, node.clientHeight * 0.8));
      if (node.scrollTop <= before) {
        isWhole = true;
        break;
      }
    }
    // The page can say that it has more, which it may not have loaded yet.
    isWhole &&= size <= rows.size;
    const all = [...rows.values()];
    const { option, several } = wanted === undefined ? { option: undefined, several: false } : match(all, wanted);
    const node = scroller(look);
    const last = { rows: rowsOf(look()), top: node?.scrollTop ?? 0 };
    if (node) await scrollTo(node, option?.top ?? 0);
    const options = [...seen];
    return {
      options, option: option && match(look()?.options ?? [], option.text).option, several, cut, isWhole, first, last,
      total: isWhole ? undefined : Math.max(size, options.length),
    };
  };

  /**
   * Reads as much of a searchable list as the Bot is shown. One that's as long as last time,
   * with the same rows where reading it began and ended, hasn't changed, so it isn't read again.
   * @param {() => OpenList | undefined} look @param {Awaited<ReturnType<typeof readAll>>} [known] what was read last time
   */
  const readStart = async (look, known) => {
    const node = known && scroller(look);
    if (node && node.scrollHeight === known.first.height && rowsOf(look()) === known.first.rows) {
      await scrollTo(node, known.last.top);
      const isSame = rowsOf(look()) === known.last.rows;
      await scrollTo(node, 0);
      if (isSame) return known;
    }
    return readAll(look, undefined, form.SHOWN_OPTIONS);
  };

  /** Finds out what's in each dropdown that hasn't been opened yet. */
  form.lookInside = async (/** @type {any[]} */ fields) => {
    for (const { id, kind, element } of fields) {
      if (kind !== 'list') continue;
      const known = learned.get(id);
      if (known?.options || known?.search || element.disabled) continue;
      const field = form.fieldOf(element);
      if (!field) continue;
      const info = about(field);
      if (isPlain(element)) {
        info.search = true;
        continue;
      }
      const original = isBox(element) ? element.value : '';
      const { list, look } = await open(field);
      info.multi = Boolean(list?.multi);
      info.search = canType(element) ? !list?.options.length : (list?.options.length ?? 0) >= 50 && Boolean(filterBox(field, list));
      if (isPrompt(element)) info.read = await readStart(look, info.read);
      Object.assign(info, isPrompt(element) ? { options: info.read.options, total: info.read.total } : { options: texts(list) });
      if (list?.loading && !info.options?.length) Object.assign(info, { options: undefined, search: false });
      await close(field, original);
    }
  };

  /** Answers can change what the unanswered dropdowns offer, so look in those again next time. */
  form.forgetOptions = () => {
    for (const field of form.scan()) {
      if (field.kind === 'list' && !form.listValue(field).length) Object.assign(about(field), { options: undefined, search: false });
    }
  };

  form.listInfo = about;

  /** Oracle's button for clearing a list, "Remove value for the Country field", names the question and not an answer. */
  const CLEARS = /^(remove|delete) (the )?(value|selection|answer)s?\b.*\bfield\b/i;

  /** The answers already in a list that takes several, with the button that removes each. */
  const chips = (/** @type {any} */ field) => isPrompt(field.element)
    ? [...surroundings(field).querySelectorAll(`${CHOSEN} [data-automation-id="selectedItem"]`)].map((item) => ({
        button: item.querySelector('[data-automation-id="DELETE_charm"]') ?? item,
        text: textOf(item.querySelector('[data-automation-id="promptOption"]') ?? item),
      }))
    : [...surroundings(field).querySelectorAll('[aria-label^="remove" i], [aria-label^="delete" i]')]
      .filter((button) => shown(button) && !/^(?:remove|delete) (?:the )?(?:current |last )?selection$/i.test(clean(button.getAttribute('aria-label'))) && !CLEARS.test(clean(button.getAttribute('aria-label'))))
      .map((button) => ({ button, text: textOf(button.parentElement) || clean(button.getAttribute('aria-label').replace(/^(remove|delete)\s*/i, '')) }));

  form.isMultiList = (/** @type {any} */ field) =>
    isPrompt(field.element) || about(field).multi || /is-?multi|multiple/i.test([...surroundings(field).querySelectorAll('*')].map(nameOf).join(' ')) || chips(field).length > 0;

  /** The answer a list shows. */
  form.listValue = (/** @type {any} */ field) => {
    const { element } = field;
    if (form.isMultiList(field)) return chips(field).map(({ text }) => text);
    if (isBox(element)) {
      if (element.value) return element.value;
      const chosen = [...surroundings(field).querySelectorAll('[class*="single-value" i], [class*="singleValue" i], [class*="selection-item" i], [class*="selected-value" i], [class*="selectedValue" i]')].find(shown);
      return chosen ? textOf(chosen) : '';
    }
    const empty = element.hasAttribute('data-placeholder') || element.querySelector('[class*="placeholder" i], [data-placeholder]');
    const text = textOf(element);
    return empty || /^(select|choose|pick|please (select|choose))\b|^[-–—.…\s]*$/i.test(text) ? '' : text;
  };

  /** Opens a list and finds an option, searching for it if it isn't there straight away. */
  const locate = async (/** @type {any} */ field, /** @type {string} */ wanted) => {
    const { list: first, look } = await open(field);
    let list = first;
    let result = match(list?.options ?? [], wanted);
    let sawList = Boolean(first);
    const box = canType(field.element) ? field.element : filterBox(field, first);
    if (!result.option && box) {
      const earlier = about(field).searches.get(wanted.toLowerCase());
      for (const query of new Set(earlier === undefined ? [wanted] : [earlier, wanted])) {
        list = await search(field, look, query, wanted, box);
        sawList ||= Boolean(list);
        result = match(list?.options ?? [], wanted);
        if (result.option) break;
      }
    }
    if (!result.option && !box && first?.options.length) {
      list = await loadMore(look, (options) => match(options, wanted).option);
      result = match(list?.options ?? [], wanted);
    }
    return { ...result, sawList, offered: texts(first?.options.length ? first : list) };
  };

  const pick = async (/** @type {any} */ option) => {
    press(option.element);
    await sleep(80);
  };

  const noMatch = (/** @type {string} */ wanted, /** @type {{several: boolean, offered: string[], total?: number}} */ { several, offered, total }) => ({
    status: 'no_match',
    message: several
      ? `More than one option says "${wanted}". Ask the Applicant to choose on the page.`
      : offered.length
        ? `No option says "${wanted}". Choose one of the options exactly as written, or search for another.`
        : `Nothing was found for "${wanted}". Use search_options with a shorter search.`,
    ...form.listed(offered, total),
  });

  const has = (/** @type {any} */ field, /** @type {string} */ answer) => chips(field).some(({ text }) => same(text, answer));
  const chosenTexts = (/** @type {any} */ field) => chips(field).map(({ text }) => text);

  /**
   * Waits for a searchable list to answer a search or a press. It either chooses something
   * by itself, shows other options, or says there are none. Until then the old options often
   * stay, so those are never taken for the answer.
   * @param {any} field @param {() => OpenList | undefined} look @param {() => void} act
   * @param {string} [query] a search whose results can be the options already there
   * @param {{limitMs?: number, saw?: (options: OpenList['options']) => void}} [more] how long to wait, and who to show the options to meanwhile
   * @returns {Promise<'chosen' | 'changed' | 'same'>}
   */
  const react = async (field, look, act, query, { limitMs = 8000, saw } = {}) => {
    const old = { rows: rowsOf(look()), chosen: JSON.stringify(chosenTexts(field)) };
    act();
    const start = Date.now();
    let [last, since] = ['', start];
    for (;;) {
      await sleep(60);
      const list = look();
      saw?.(list?.options ?? []);
      if (JSON.stringify(chosenTexts(field)) !== old.chosen) return 'chosen';
      const now = Date.now();
      const rows = rowsOf(list);
      if (rows !== last) [last, since] = [rows, now];
      const quiet = now - since;
      const options = (list?.options ?? []).filter(({ text }) => !NOTHING.test(text));
      if (!list?.loading) {
        const none = !options.length && list?.lists.some((node) => NOTHING.test(clean(node.textContent)));
        if (none && quiet >= 1000) return 'changed';
        if (options.length && rows !== old.rows && quiet >= 300) return 'changed';
        if (query && options.length && quiet >= 900 && options.every(({ text }) => text.toLowerCase().includes(query.toLowerCase()))) return 'changed';
      }
      if (now - start >= limitMs) return 'same';
    }
  };

  /** Presses an option. @param {any} field @param {() => OpenList | undefined} look @param {{element: any}} option */
  const pressRow = (field, look, { element }) =>
    // The row's own parts may be what listens, so press the innermost, as a mouse would.
    react(field, look, () => press(element.querySelector('[data-automation-id="promptOption"]') ?? element));

  const searchFor = (/** @type {any} */ field, /** @type {() => OpenList | undefined} */ look, /** @type {string} */ query, /** @type {Parameters<typeof react>[4]} */ more = {}) =>
    react(field, look, () => {
      type(field.element, query);
      key(field.element, 'Enter');
    }, query, more);

  /** Notes which group some options are in. @param {any} field @param {string[]} options @param {string[]} path */
  const remember = (field, options, path) => {
    const { inside } = about(field);
    for (const option of options) {
      const known = inside.get(option.toLowerCase()) ?? [];
      if (!known.some((other) => other.join('\n') === path.join('\n'))) inside.set(option.toLowerCase(), [...known, path]);
    }
  };

  /**
   * Chooses an option from an open searchable list. If it turns out to be a group, this
   * goes in, and chooses the option inside with the same name if there is one.
   * @param {any} field @param {() => OpenList | undefined} look @param {any} option @param {string[]} path the groups already gone into
   * @returns {Promise<{inside?: string[]}>} the options in the group, if it was one
   */
  const choose = async (field, look, option, path) => {
    const { text } = option;
    if ((await pressRow(field, look, option)) !== 'changed') return {};
    const group = await readAll(look, text);
    remember(field, group.options, [...path, text]);
    if (group.option) await pressRow(field, look, group.option);
    return { inside: group.options };
  };

  /**
   * Finds an answer in a long list by searching, if that proves it's the only one that says
   * this. Options with the same words are found by the same search, so its results have all
   * of them. The search is typed in the other case: finding the answer then shows that a
   * difference in case hides nothing.
   * @param {any} field @param {() => OpenList | undefined} look @param {string} wanted
   * @returns {Promise<Partial<Awaited<ReturnType<typeof readAll>>> & {several: boolean} | undefined>} nothing if it proves nothing. Without an option, the page has chosen it
   */
  const searchProof = async (field, look, wanted) => {
    const before = chosenTexts(field);
    const text = about(field).searches.get(wanted.toLowerCase()) ?? wanted;
    const query = text === text.toLowerCase() ? text.toUpperCase() : text.toLowerCase();
    const says = (/** @type {string} */ option) => clean(option).toLowerCase() === clean(wanted).toLowerCase();
    const isProof = (/** @type {string} */ option) => says(option) && (query.toLowerCase() === query.toUpperCase() || !option.includes(query));
    let several = false;
    const result = await searchFor(field, look, query, { limitMs: 4000, saw: (options) => { several ||= options.filter((option) => says(option.text)).length > 1; } });
    if (several) return { several };
    if (result === 'chosen') {
      const added = chosenTexts(field).filter((answer) => !before.includes(answer));
      if (added.length === 1 && isProof(added[0])) return { several };
    } else if (result === 'changed') {
      const found = await readAll(look, wanted);
      if (found.several && found.options.some(says)) return found;
      if (found.option && found.isWhole && isProof(found.option.text)) return found;
    } else about(field).isDeaf = true;
    await removeOthers(field, before);
    return undefined;
  };

  /**
   * Finds an answer in a searchable list and chooses it, leaving the list open.
   * @param {any} field @param {string} wanted
   * @returns {Promise<{several: boolean, offered: string[], total?: number, inside?: string[]}>} what there was to choose from
   */
  const choosePrompt = async (field, wanted) => {
    let { look } = await open(field);
    const paths = about(field).inside.get(wanted.toLowerCase()) ?? [];
    const canSearch = canType(field.element) && !about(field).isDeaf && !paths.length;
    let top = await readAll(look, wanted, canSearch ? form.SHOWN_OPTIONS : undefined);
    if (top.cut && !top.several) {
      const start = top;
      const proof = await searchProof(field, look, wanted);
      if (proof) {
        const outcome = { several: proof.several, offered: [...new Set([...(proof.options ?? []), ...start.options])], total: start.total };
        return proof.option && !proof.several ? { ...outcome, ...(await choose(field, look, proof.option, [])) } : outcome;
      }
      // Read all of it, once it shows everything again and not what the search found.
      await close(field, '');
      ({ look } = await open(field));
      if (!(await until(() => rowsOf(look()) === start.first.rows, 2000))) return { several: false, offered: start.options, total: start.total };
      top = await readAll(look, wanted);
    }
    const outcome = { several: top.several, offered: top.options, total: top.total };
    if (top.several) return outcome;
    const elsewhere = paths.filter(([first]) => !same(first, wanted));
    if (elsewhere.length + (top.option ? 1 : 0) > 1) return { ...outcome, several: true };
    if (top.option) return { ...outcome, ...(await choose(field, look, top.option, [])) };

    if (elsewhere.length) {
      for (const [index, name] of elsewhere[0].entries()) {
        const { option } = await readAll(look, name);
        if (!option || (await pressRow(field, look, option)) !== 'changed') return outcome;
        if (index < elsewhere[0].length - 1) continue;
        const group = await readAll(look, wanted);
        if (group.option) return { ...outcome, ...(await choose(field, look, group.option, elsewhere[0])) };
      }
      return outcome;
    }

    const earlier = about(field).searches.get(wanted.toLowerCase());
    for (const query of new Set(earlier === undefined ? [wanted] : [earlier, wanted])) {
      const result = await searchFor(field, look, query);
      if (result === 'chosen') return outcome;
      if (result === 'same') continue;
      const found = await readAll(look, wanted);
      outcome.offered = [...new Set([...found.options, ...top.options])];
      if (found.several) return { ...outcome, several: true };
      if (found.option) return { ...outcome, ...(await choose(field, look, found.option, [])) };
    }
    return outcome;
  };

  const removeChip = async (/** @type {any} */ field, /** @type {any} */ chip) => {
    const count = chips(field).length;
    press(chip.button);
    return until(() => chips(field).length < count);
  };

  /** Removes answers that aren't wanted. @param {any} field @param {string[]} wanted */
  const removeOthers = async (field, wanted) => {
    for (;;) {
      const extra = chips(field).find(({ text }) => !wanted.some((answer) => same(text, answer)));
      if (!extra || !(await removeChip(field, extra))) return;
    }
  };

  /** Puts a searchable list back as it was. @param {any} field @param {string[]} before */
  const restore = async (field, before) => {
    await removeOthers(field, before);
    for (const answer of before) {
      if (has(field, answer)) continue;
      await choosePrompt(field, answer);
      await close(field, '');
    }
    await removeOthers(field, before);
  };

  /**
   * Puts a searchable list back, then keeps watching: a page can choose a result by itself
   * a moment after its search was closed, and nobody asked for that answer.
   * @param {any} field @param {string[]} before @param {number} quietMs
   */
  const settle = async (field, before, quietMs) => {
    const isBack = () => {
      const now = chosenTexts(field);
      return now.length === before.length && before.every((answer) => has(field, answer));
    };
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!isBack()) await restore(field, before);
      if (!(await until(() => !isBack(), quietMs))) return;
    }
    await removeOthers(field, before);
  };

  /** Workday chooses as it searches, so this tries each answer and takes them all back if one isn't there. @param {any} field @param {string[]} wanted */
  const fillPrompt = async (field, wanted) => {
    const before = chosenTexts(field);
    for (const answer of wanted) {
      if (has(field, answer)) continue;
      const { several, offered, total, inside } = await choosePrompt(field, answer);
      await close(field, '');
      // The page can choose one of several by itself, and that might be the wrong one.
      if (!several && has(field, answer)) continue;
      await settle(field, before, 1500);
      if (inside?.length) return { status: 'no_match', message: `"${answer}" is a group. Choose one of the options inside it, exactly as written.`, ...form.listed(inside) };
      return noMatch(answer, { several, offered, total });
    }
    await removeOthers(field, wanted);
    await close(field, '');
    return { status: 'filled' };
  };

  /**
   * What a searchable list offers: what's in a group, the results of a search, or the first
   * options again if nothing was found.
   * @param {any} field @param {string} query @returns {Promise<{options: string[], total?: number}>}
   */
  const searchPrompt = async (field, query) => {
    const before = chosenTexts(field);
    let { look } = await open(field);
    let top = await readAll(look, query, canType(field.element) ? form.SHOWN_OPTIONS : undefined);
    // A search that has said nothing yet can still answer later than one that has.
    let quietMs = 0;
    /** @type {{options: string[], total?: number} | undefined} */
    let found;
    const bySearch = async () => {
      const result = await searchFor(field, look, query);
      quietMs = result === 'same' ? 3000 : 1500;
      const results = result === 'changed' ? await readAll(look, undefined, form.SHOWN_OPTIONS)
        : { options: result === 'chosen' ? chosenTexts(field).filter((text) => !before.includes(text))
          // Choosing the answer that's already there changes nothing.
          : before.filter((text) => text.toLowerCase().includes(query.toLowerCase())) };
      for (const option of results.options) about(field).searches.set(option.toLowerCase(), query);
      if (results.options.length) found = results;
    };
    const hasSearched = Boolean(query && top.cut && !top.option);
    if (hasSearched) {
      await bySearch();
      if (!found) {
        // The search may not know an option that's further down.
        const start = top;
        await close(field, '');
        ({ look } = await open(field));
        top = await readAll(look, query);
        if (!top.option) top = start;
      }
    }
    if (!found && top.option) {
      // Only an option with nothing inside has a button of its own, or this name.
      found = { options: [top.option.text] };
      const result = isLeaf(top.option.element) ? undefined : await pressRow(field, look, top.option);
      if (result) quietMs = result === 'same' ? 3000 : 500;
      if (result === 'changed') {
        found = await readAll(look);
        remember(field, found.options, [top.option.text]);
      }
    } else if (!found && query && !hasSearched) await bySearch();
    await close(field, '');
    await settle(field, before, quietMs);
    return found ?? top;
  };

  /** @param {any} field @param {string[]} wanted */
  form.fillList = async (field, wanted) => {
    const { element } = field;
    if (isPrompt(element)) return fillPrompt(field, wanted);
    const original = isBox(element) ? element.value : '';
    const current = () => form.fieldOf(element) ?? field;

    if (!form.isMultiList(field)) {
      if (!wanted.length) {
        const clear = surroundings(field).querySelector('[aria-label*="clear" i], [class*="clear-indicator" i], [class*="clearIndicator" i]')
          ?? [...surroundings(field).querySelectorAll('[aria-label]')].find((button) => shown(button) && CLEARS.test(clean(button.getAttribute('aria-label'))));
        if (clear) press(clear);
        else if (canType(element)) {
          focus(element);
          if (original) type(element, '');
          else key(element, 'Backspace');
        }
        await sleep(50);
        blur(element);
        return { status: 'filled' };
      }
      const before = form.listValue(field);
      if (same(before, wanted[0])) return { status: 'filled' };
      const found = await locate(field, wanted[0]);
      if (!found.option) {
        // Some boxes only look like lists. They keep whatever is typed.
        if (!found.sawList && canType(element) && isPlain(element)) {
          form.setText(element, wanted[0]);
          return { status: 'filled' };
        }
        await close(field, original);
        return found.sawList || canType(element)
          ? noMatch(wanted[0], found)
          : { status: 'not_understood', message: "Form couldn't open this list. Ask the Applicant to choose on the page." };
      }
      await pick(found.option);
      await close(current(), isBox(element) ? element.value : '');
      const after = form.listValue(current());
      // Some lists show a short form of the choice, such as "+1" for "United States +1".
      const short = after && (after !== before || found.option.text.includes(after)) ? { shows: after } : {};
      return { status: 'filled', ...short };
    }

    // Find everything first, so an answer that doesn't exist changes nothing.
    for (const answer of wanted) {
      if (chips(field).some(({ text }) => same(text, answer))) continue;
      const found = await locate(field, answer);
      await close(field, original);
      if (!found.option) return noMatch(answer, { ...found, offered: [...new Set([...chips(field).map(({ text }) => text), ...found.offered])] });
    }
    await removeOthers(field, wanted);
    for (const answer of wanted) {
      if (chips(field).some(({ text }) => same(text, answer))) continue;
      const found = await locate(field, answer);
      if (found.option) await pick(found.option);
      await close(field, original);
    }
    blur(element);
    return { status: 'filled' };
  };

  /** What a list offers for a search. @param {any} field @param {string} query @returns {Promise<{options: string[], total?: number}>} */
  form.searchList = async (field, query) => {
    const { element } = field;
    if (isPrompt(element)) return searchPrompt(field, query);
    const original = isBox(element) ? element.value : '';
    const { list: first, look } = await open(field);
    let options = texts(first);
    const box = canType(element) ? element : filterBox(field, first);
    if (query && box) {
      options = texts(await search(field, look, query, undefined, box)).filter((option) => !NOTHING.test(option));
      for (const option of options) about(field).searches.set(option.toLowerCase(), query);
    } else if (query) {
      options = texts(await loadMore(look, () => false)).filter((option) => option.toLowerCase().includes(query.toLowerCase()));
    }
    await close(field, original);
    return { options };
  };

  Object.assign(form, { same, match });
})();
