/**
 * Chooses dates in the calendars that open from a box nobody can type in. It goes by what a
 * calendar shows, a month's worth of numbers under the month's name, because no two sites build
 * one alike.
 */
(() => {
  const form = globalThis.__form;
  if (form.pickDate) return;
  const { clean, shown, nameOf, press, focus, key, sleep, until } = form;

  const MONTHS = 'january february march april may june july august september october november december'.split(' ');
  const NAME = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  /** Six years a month at a time is further than any start or graduation. */
  const MOST_MONTHS = 72;

  const monthOf = (/** @type {string} */ name) => MONTHS.findIndex((month) => month.startsWith(name.slice(0, 3).toLowerCase())) + 1;
  const pad = (/** @type {number | string} */ number) => String(number).padStart(2, '0');
  /** @param {number | string} year @param {number | string} month @param {number | string} [day] */
  const iso = (year, month, day) => {
    const text = `${year}-${pad(month)}-${pad(day ?? 1)}`;
    if (!new Date(`${text}T00:00:00Z`).toJSON()?.startsWith(text)) return undefined;
    return day === undefined ? text.slice(0, 7) : text;
  };

  /**
   * The date in some text, as YYYY-MM-DD, or YYYY-MM without a day. Undefined unless it holds
   * exactly one, so "between May 1 and May 5, 2027" isn't taken for either.
   * @param {string | null | undefined} text @returns {string | undefined}
   */
  form.readDate = (text) => {
    const words = clean(text).replace(/(\d)(?:st|nd|rd|th)\b/gi, '$1');
    if ((words.match(/\b\d{4}\b/g) ?? []).length !== 1) return undefined;
    if ((words.match(new RegExp(`\\b${NAME}\\b`, 'gi')) ?? []).length > 1) return undefined;
    let match = /(?:^|\s)(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?=$|[\sT])/.exec(words);
    if (match) return iso(match[1], match[2], match[3]);
    match = new RegExp(`\\b${NAME}\\.? (\\d{1,2}),? (\\d{4})\\b`, 'i').exec(words);
    if (match) return iso(match[3], monthOf(match[1]), match[2]);
    match = new RegExp(`\\b(\\d{1,2}) ${NAME}\\.?,? (\\d{4})\\b`, 'i').exec(words);
    if (match) return iso(match[3], monthOf(match[2]), match[1]);
    match = new RegExp(`\\b${NAME}\\.?,? (\\d{4})\\b`, 'i').exec(words);
    if (match) return iso(match[2], monthOf(match[1]));
    match = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/.exec(words);
    // The first number is the month, unless it can't be.
    if (match) return Number(match[1]) > 12 ? iso(match[3], match[2], match[1]) : iso(match[3], match[1], match[2]);
    return undefined;
  };

  const CALENDAR = /calendar|date-?picker|flatpickr/i;
  /** The part of the page around a box that is only about that box. @param {Element} input */
  const surroundings = (input) => {
    let node = input.parentElement;
    for (let up = 0; up < 3 && node?.parentElement && !node.parentElement.matches('form, main, body, fieldset') &&
      node.parentElement.querySelectorAll('input:not([type=hidden]), select, textarea').length < 2; up++) node = node.parentElement;
    return node;
  };
  /** The button beside a box that opens its calendar. @param {Element} input @returns {HTMLElement | undefined} */
  const opener = (input) =>
    /** @type {HTMLElement[]} */ ([...(surroundings(input)?.querySelectorAll('button, [role=button], a:not([href]), [class*=calendar i], [class*=icon i]') ?? [])])
      .find((part) => shown(part) && (CALENDAR.test(`${nameOf(part)} ${part.getAttribute('aria-label') ?? ''} ${part.title ?? ''}`) || /\b(?:choose|pick|select|open|change) (?:a |the )?date\b/i.test(part.getAttribute('aria-label') ?? '')));

  /** Whether a box that can't be typed in is there to show a date. @param {any} input */
  form.isDateBox = (input) => {
    if (!(input instanceof HTMLInputElement) || !input.readOnly || input.type !== 'text') return false;
    if (form.readDate(input.value) || CALENDAR.test(nameOf(input))) return true;
    // Empty, it has only its words to go by.
    if (/\bdate\b|\b(?:mm|dd)\b.*\byyyy\b/i.test(input.placeholder) || [...(input.labels ?? [])].some((label) => /\bdate\W*$/i.test(clean(label.textContent)))) return true;
    const near = surroundings(input);
    return Boolean(near && (CALENDAR.test(nameOf(near)) || opener(input)));
  };

  // Reading a calendar

  const leaves = (/** @type {ParentNode} */ within = document) => /** @type {HTMLElement[]} */ ([...within.querySelectorAll('td, button, span, div, a, li, abbr, time, p')]
    .filter((element) => !element.childElementCount && /^(?:0?[1-9]|[12]\d|3[01])$/.test(clean(element.textContent)) && shown(element)));

  /** Every day on the page. Finding them measures each one, so it's done once for each look at the calendar. @type {() => HTMLElement[]} */
  const allLeaves = form.onceWhileLooking(() => leaves());

  /** The element that takes the press, and says what the day is and whether it's off. @param {HTMLElement} leaf */
  const cellOf = (leaf) => /** @type {HTMLElement} */ (leaf.closest('button, [role=gridcell], [role=button], [role=option], td') ?? leaf);

  /** @typedef {{root: Element, days: HTMLElement[]}} Calendar one month on show */

  const CONTROLS = 'button, a, [role=button]';
  const MONTH_ONLY = new RegExp(`^${NAME}\\.?(?:,? (\\d{4}))?$`, 'i');
  /**
   * The month a button is named after. Tesla's calendar has no arrows: the months before and after
   * the one on show are the buttons that lead there. Without a year, only the month is known.
   * @param {Element} button @returns {{month: number, year?: string} | undefined}
   */
  const monthNamed = (button) => {
    for (const words of [clean(button.textContent), clean(button.getAttribute('aria-label')), clean(button.getAttribute('title'))]) {
      const match = MONTH_ONLY.exec(words.replace(/^(?:go to|show|view|(?:previous|next)(?: month)?[:,]?) /i, ''));
      if (match) return { month: monthOf(match[1]), year: match[2] };
    }
    return undefined;
  };

  /**
   * Whether a button only works a calendar: a day, or a month's name, beside a month's worth of days.
   * @param {Element} button
   */
  form.isCalendarButton = (button) => {
    if (!/^(?:0?[1-9]|[12]\d|3[01])$/.test(clean(button.textContent)) && !monthNamed(button)) return false;
    for (let node = button.parentElement, up = 0; node && up < 8 && !node.matches('body, main, form'); node = node.parentElement, up++) {
      if (new Set(leaves(node).map((day) => Number(clean(day.textContent)))).size >= 28) return true;
    }
    return false;
  };

  /** Every month on show, each in the smallest element that holds it. @param {ParentNode} [within] @returns {Calendar[]} */
  const calendars = (within = document) => {
    const days = allLeaves().filter((day) => within.contains(day));
    /** @type {Map<Element, HTMLElement[]>} */
    const found = new Map();
    for (const first of days) {
      if (Number(clean(first.textContent)) !== 1) continue;
      for (let node = first.parentElement, up = 0; node && up < 8 && !node.matches('body, main, form'); node = node.parentElement, up++) {
        const inside = days.filter((day) => node?.contains(day));
        if (new Set(inside.map((day) => Number(clean(day.textContent)))).size < 28) continue;
        found.set(node, inside);
        break;
      }
    }
    return [...found].map(([root, inside]) => ({ root, days: inside }));
  };

  /** What a day says it is in full, if it does. @param {HTMLElement} leaf */
  const fullDate = (leaf) => {
    const cell = cellOf(leaf);
    for (const part of new Set([leaf, cell, cell.closest('td, [role=gridcell]') ?? cell])) {
      for (const name of ['aria-label', 'title', 'data-date', 'data-day', 'data-value', 'datetime', 'data-iso']) {
        const date = form.readDate(part.getAttribute(name));
        if (date?.length === 10) return date;
      }
    }
    return undefined;
  };

  /** Everything around a month: its name, the arrows and any button that finishes. It never reaches a question. @param {Calendar} calendar @param {Element} input */
  const frameOf = ({ root }, input) => {
    let node = root;
    for (let up = 0; up < 5; up++) {
      const outer = node.parentElement;
      if (!outer || outer.contains(input) || outer.matches('body, main, form')) break;
      if ([...outer.querySelectorAll('input, textarea')].some((other) => !node.contains(other) && shown(other) && !/year|month/i.test(`${nameOf(other)} ${other.getAttribute('aria-label') ?? ''}`))) break;
      node = outer;
    }
    return node;
  };

  /** The list of months or years a calendar offers beside its name. @param {Element} frame @param {'month' | 'year'} which @returns {HTMLSelectElement | undefined} */
  const listIn = (frame, which) => [...frame.querySelectorAll('select')].find((select) => {
    const texts = [...select.options].map((option) => clean(option.textContent));
    return shown(select) && texts.length > 1 && texts.every((text) => (which === 'year' ? /^\d{4}$/ : new RegExp(`^${NAME}$`, 'i')).test(text));
  });
  /** @param {Element} frame @returns {HTMLInputElement | undefined} */
  const yearBox = (frame) => [...frame.querySelectorAll('input')].find((box) => /^\d{4}$/.test(box.value) && /year/i.test(`${nameOf(box)} ${box.getAttribute('aria-label') ?? ''}`));

  /** The month so many after another, or before it. @param {string | undefined} month YYYY-MM @param {number} by */
  const step = (month, by) => {
    const [year, number] = String(month).split('-').map(Number);
    const count = year * 12 + number - 1 + by;
    return `${Math.floor(count / 12)}-${pad((count % 12) + 1)}`;
  };

  /** What an element says, leaving out the buttons in it. @param {Element} element */
  const wordsIn = (element) => {
    if (!element.querySelector(CONTROLS)) return clean(element.textContent);
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let words = '';
    while (walker.nextNode()) if (walker.currentNode.parentElement?.closest(CONTROLS) === element.closest(CONTROLS)) words += ` ${walker.currentNode.textContent}`;
    return clean(words);
  };

  /** The month on show, as YYYY-MM. @param {Calendar} calendar @param {Element} frame */
  const monthShown = ({ root, days }, frame) => {
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const day of days) {
      const month = fullDate(day)?.slice(0, 7);
      if (month) counts.set(month, (counts.get(month) ?? 0) + 1);
    }
    // Days of the months on either side can be there too, but fewer of them.
    const [most] = [...counts].sort((a, b) => b[1] - a[1]);
    if (most?.[1] >= 28) return most[0];
    const chosen = (/** @type {HTMLSelectElement | undefined} */ list) => clean(list?.selectedOptions[0]?.textContent);
    const year = chosen(listIn(frame, 'year')) || yearBox(frame)?.value;
    const month = chosen(listIn(frame, 'month'));
    if (year && month) return form.readDate(`${month} ${year}`);
    // The nearest name to the days belongs to them, when two months are side by side.
    for (let node = /** @type {Element | null} */ (root); node; node = node === frame ? null : node.parentElement) {
      // Measuring an element is the slow part, so only the few that name a month are measured.
      const named = [...node.querySelectorAll('*')].filter((part) => !part.matches('select, option, table, [role=grid]'))
        .map((part) => ({ part, words: wordsIn(part) }))
        .map(({ part, words }) => ({ part, month: words.length < 40 ? form.readDate(words) : undefined }))
        .filter(({ part, month }) => month?.length === 7 && shown(part))
        .map(({ part, month }) => ({ month, isButton: Boolean(part.closest(CONTROLS)) }));
      // Words come before buttons, which can be named after the months they lead to.
      const written = [...new Set(named.filter(({ isButton }) => !isButton).map(({ month }) => month))];
      const pressable = [...new Set(named.filter(({ isButton }) => isButton).map(({ month }) => month))];
      const here = calendars(node);
      const place = here.findIndex((other) => other.root === root || other.root.contains(root) || root.contains(other.root));
      for (const months of [written, pressable]) if (here.length > 1 && place >= 0 && months.length === here.length) return months[place];
      if (written.length) return written[0];
      const [before, after] = [...pressable].sort();
      if (pressable.length === 2 && step(before, 2) === after) return step(before, 1);
      if (pressable.length) return pressable[0];
      const spelled = new RegExp(`\\b${NAME}\\b`, 'i').exec(clean(/** @type {HTMLElement} */ (node).innerText))?.[1];
      if (spelled && year) return form.readDate(`${spelled} ${year}`);
    }
    return undefined;
  };

  const isOff = (/** @type {Element} */ element) => element.matches(':disabled, [aria-disabled=true], [disabled]') || /(?:^|[\s_-])(?:disabled|unavailable)(?:$|[\s_-])/i.test(element.getAttribute('class') ?? '');
  const FORWARD = /\bnext\b|\bforward\b|^[›»>→]$|(?:chevron|arrow)[-_ ]?right/i;
  const BACK = /\bprev(?:ious)?\b|\bback(?:ward)?\b|^[‹«<←]$|(?:chevron|arrow)[-_ ]?left/i;

  /** The arrow to the next or previous month in one part of a calendar. @param {Element} frame @param {boolean} isForward @returns {HTMLElement | undefined} */
  const arrowIn = (frame, isForward) => {
    const parts = /** @type {HTMLElement[]} */ ([...frame.querySelectorAll('button, a, [role=button], [class*=next i], [class*=prev i], [class*=arrow i]')])
      .filter((part) => !/^\d+$/.test(clean(part.textContent)) && !part.matches('td, [role=gridcell], [role=gridcell] *') && !isOff(part) && shown(part))
      .map((part) => ({ part, words: [part.getAttribute('aria-label'), part.title, clean(part.textContent), nameOf(part).replace(/[_-]+/g, ' '), ...[...part.querySelectorAll('svg, i, span')].map((icon) => `${nameOf(icon)} ${icon.getAttribute('data-testid') ?? ''}`.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '))].filter(Boolean) }))
      .filter(({ words }) => words.some((word) => (isForward ? FORWARD : BACK).test(word ?? '')) && !words.some((word) => (isForward ? BACK : FORWARD).test(word ?? '')) && !words.some((word) => /\b(?:year|decade)s?\b/i.test(word ?? '') && !/\bmonth\b/i.test(word ?? '')));
    // Its own name first, since a wrapper can hold the arrow and share a word with it.
    return (parts.find(({ words }) => words.some((word) => /\bmonth\b/i.test(word ?? ''))) ?? parts.find(({ part }) => part.matches('button, a, [role=button]')) ?? parts[0])?.part;
  };

  /** The button named after the month closest to the one wanted, without going past it. @param {Element} frame @param {string} now @param {string} target @returns {HTMLElement | undefined} */
  const monthButton = (frame, now, target) => {
    const isForward = now < target;
    const next = step(now, isForward ? 1 : -1);
    return /** @type {HTMLElement[]} */ ([...frame.querySelectorAll(CONTROLS)]).flatMap((part) => {
      const named = monthNamed(part);
      if (!named || isOff(part) || !shown(part)) return [];
      // Without a year, it can only be the month beside this one.
      const month = named.year ? `${named.year}-${pad(named.month)}` : named.month === Number(next.slice(5)) ? next : undefined;
      return month && (isForward ? month > now && month <= target : month < now && month >= target) ? [{ part, month }] : [];
    }).sort((a, b) => (isForward ? b.month.localeCompare(a.month) : a.month.localeCompare(b.month)))[0]?.part;
  };

  /**
   * What to press to get closer to a month, closest to the days first: an application has a "Next"
   * of its own further out. @param {Calendar} calendar @param {Element} frame @param {string} now @param {string} target
   * @returns {HTMLElement[]}
   */
  const waysTo = ({ root }, frame, now, target) => {
    /** @type {Set<HTMLElement>} */
    const ways = new Set();
    for (let node = /** @type {Element | null} */ (root); node; node = node === frame ? null : node.parentElement) {
      for (const way of [arrowIn(node, now < target), monthButton(node, now, target)]) if (way) ways.add(way);
      if (ways.size) break;
    }
    return [...ways];
  };

  /** @param {HTMLSelectElement} list @param {(text: string) => boolean} test */
  const chooseIn = (list, test) => {
    const option = [...list.options].find((item) => !item.disabled && test(clean(item.textContent)));
    if (!option || option.selected) return Boolean(option);
    list.value = option.value;
    list.dispatchEvent(new Event('input', { bubbles: true }));
    list.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  /** The day to press, never one that belongs to the month before or after. @param {Calendar} calendar @param {string} date */
  const dayFor = ({ days }, date) => {
    const dated = days.map((day) => ({ day, date: fullDate(day) }));
    if (dated.filter((item) => item.date).length >= 28) return dated.find((item) => item.date === date)?.day;
    // A month starts at the first "1", whatever comes before it.
    const start = days.findIndex((day) => Number(clean(day.textContent)) === 1);
    const day = days[start + Number(date.slice(8)) - 1];
    return day && Number(clean(day.textContent)) === Number(date.slice(8)) ? day : undefined;
  };

  /** The box that opened each calendar. One that stays open looks like it was always there. @type {WeakMap<Element, Element>} */
  const openedFor = new WeakMap();

  /**
   * Chooses a date in the calendar that belongs to a box.
   * @param {any} input @param {string} date YYYY-MM-DD
   * @returns {Promise<{status: string, message?: string} | undefined>} nothing, if no calendar opened
   */
  form.pickDate = async (input, date) => {
    /** Closes whatever an earlier try left open, so it isn't taken for this box's. */
    if (calendars().some(({ root }) => openedFor.has(root) && openedFor.get(root) !== input)) {
      key(document.activeElement ?? document.body, 'Escape');
      await until(() => !calendars().length, 400);
    }
    const before = new Set(calendars().map(({ root }) => root));
    /** The month on show that this box opened, or the one kept beside it. */
    const find = () => {
      const all = calendars();
      const fresh = all.filter(({ root }) => !before.has(root));
      const near = surroundings(input);
      return fresh.length ? fresh : all.filter(({ root }) => near?.contains(root) || openedFor.get(root) === input || (all.length === 1 && CALENDAR.test(nameOf(root) + nameOf(root.parentElement ?? root))));
    };
    if (!find().length) {
      focus(input);
      press(input);
      if (!(await until(() => find().length, 800))) {
        const button = opener(input);
        if (button) press(button);
        if (!button || !(await until(() => find().length, 1500))) return undefined;
      }
    }

    for (const { root } of find()) openedFor.set(root, input);

    /** Lets the calendar go without choosing. @param {string} message */
    const giveUp = (message) => {
      if (find().length) key(/** @type {Element} */ (document.activeElement ?? input), 'Escape');
      return { status: 'rejected', message };
    };
    const target = date.slice(0, 7);
    /** Every month on show and what it's called. @returns {{calendar: Calendar, frame: Element, month: string | undefined}[]} */
    const now = () => form.looking(() => find().map((calendar) => {
      const frame = frameOf(calendar, input);
      return { calendar, frame, month: monthShown(calendar, frame) };
    }));
    const signature = (shownNow = now()) => shownNow.map(({ month }) => month).join();

    let hasLists = true;
    for (let moves = 0; ; moves++) {
      const shownNow = now();
      const [first] = shownNow;
      if (!first?.month) return first ? giveUp("Form can't tell which month the calendar shows. Ask the Applicant to choose the date.") : undefined;
      const here = shownNow.find(({ month }) => month === target);
      if (here) {
        const day = dayFor(here.calendar, date);
        if (!day || isOff(cellOf(day)) || isOff(day)) return giveUp(`The calendar doesn't offer ${date}.`);
        press(day);
        await sleep(120);
        // Some wait for "OK" before they keep it.
        const done = find().length ? [...here.frame.querySelectorAll('button, [role=button]')].find((button) => shown(button) && !isOff(button) && /^(?:ok|okay|done|apply|set|confirm|select)$/i.test(clean(button.textContent))) : undefined;
        if (done) {
          press(/** @type {HTMLElement} */ (done));
          await sleep(120);
        }
        if (find().length && !before.size) key(input, 'Escape');
        return { status: 'filled' };
      }
      if (moves >= MOST_MONTHS) return giveUp(`Form couldn't reach ${target} in the calendar.`);
      const was = signature(shownNow);
      const [years, months, box] = hasLists ? [listIn(first.frame, 'year'), listIn(first.frame, 'month'), yearBox(first.frame)] : [];
      const [year, month] = target.split('-');
      // The year first: going a month at a time is slow, and lists skip it.
      if (first.month.slice(0, 4) !== year && years) {
        if (!chooseIn(years, (text) => text === year)) return giveUp(`The calendar doesn't offer ${year}.`);
      } else if (first.month.slice(0, 4) !== year && box && !box.readOnly) {
        form.type(box, year);
        box.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (first.month.slice(0, 4) === year && months) {
        if (!chooseIn(months, (text) => monthOf(text) === Number(month))) return giveUp(`The calendar doesn't offer ${target}.`);
      } else {
        hasLists = false;
        let moved = false;
        for (const button of waysTo(first.calendar, first.frame, first.month, target)) {
          press(button);
          if ((moved = Boolean(await until(() => signature() !== was, 1200)))) break;
        }
        if (!moved) return giveUp(`The calendar doesn't go to ${target}.`);
        continue;
      }
      if (await until(() => signature() !== was, 1200)) continue;
      // A list that does nothing still leaves the arrows.
      hasLists = false;
    }
  };
})();
