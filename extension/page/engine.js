/**
 * The page engine's core. It runs in the Extension's isolated world, once per
 * frame, and the other scripts in this folder add to it:
 *
 * - `sections` add lists to what read() returns. Every item needs an `id` from idOf().
 * - `fillers` each handle some kinds of field. The first whose `matches` finds something wins,
 *   and `fill` is given what it found, so it needn't go over the page again. An optional `find`
 *   gets the same thing from an id, and may know it without going over the page at all.
 *   An optional `check` says what the page holds once everything has settled.
 * - `finders` go over the page again and call idOf() on what they find, so ids
 *   keep working after the page replaces an element.
 */
(() => {
  if (globalThis.__form) return;

  /** Waits without using the page's own timers, which Chrome slows in background tabs. */
  const sleep = (/** @type {number} */ ms) => chrome.runtime.sendMessage({ type: 'form.sleep', ms });

  /** Polls until `test` returns something truthy. */
  const until = async (/** @type {() => any} */ test, limitMs = 1000) => {
    const deadline = Date.now() + limitMs;
    for (;;) {
      const result = test();
      if (result || Date.now() >= deadline) return result;
      await sleep(30);
    }
  };

  // Chrome freezes busy background tabs when the battery is low, except ones holding a lock.
  void navigator.locks?.request(`form.awake.${crypto.randomUUID()}`, () => new Promise(() => {})).catch(() => {});

  /**
   * Chrome only starts a service worker that crashed or was stopped once something calls it, which can take
   * 30 seconds. This connection closes when the worker goes, and opening the next one starts it.
   */
  const stayConnected = () => {
    let isLeaving = false;
    /** @type {any} */
    let again;
    const connect = (wait = 0) => {
      const opened = Date.now();
      try {
        chrome.runtime.connect({ name: 'form.tab' }).onDisconnect.addListener(() => {
          void chrome.runtime.lastError; // Otherwise Chrome logs it as an error.
          if (isLeaving) return;
          const next = Date.now() - opened > 10_000 ? 0 : wait;
          // One that keeps going away is started less and less often.
          if (next) again = setTimeout(connect, next, Math.min(next * 2, 30_000));
          else connect(250);
        });
      } catch {
        // Form was updated or removed, and this page's copy of it can't reach the new one.
      }
    };
    // Chrome closes the connection of a page it keeps for the Back button, which has to stay quiet until it's back.
    addEventListener('pagehide', () => {
      isLeaving = true;
      clearTimeout(again);
    });
    addEventListener('pageshow', ({ persisted }) => {
      isLeaving = false;
      if (persisted) connect();
    });
    connect();
  };
  if (window === top) stayConnected();

  // Ids differ on every page, so one from an earlier page can't reach the wrong field.
  const page = Math.random().toString(36).slice(2, 5).padEnd(3, 'x');
  let nextId = 1;
  /** @type {Map<string, {element: Element | null, description: string, place: string}>} */
  const known = new Map();
  /** @type {WeakMap<Element, string>} */
  const ids = new WeakMap();

  /** Without an id or a name there's nothing to recognise a replacement by. */
  const describe = (/** @type {any} */ element) =>
    element.id || element.name ? [element.tagName, element.type, element.id, element.name].join(' ') : '';

  /** Labels can gain a counter or a note without becoming a different question. */
  const sameQuestion = (/** @type {string} */ a, /** @type {string} */ b) => {
    const [first, second] = [a, b].map((text) => text.replace(/\d+/g, '#'));
    return first === second || (first !== '' && second !== '' && (first.includes(second) || second.includes(first)));
  };

  /**
   * An element's id. `description` is what identifies it if the page replaces it, and
   * `place` tells apart elements with the same description.
   */
  const idOf = (/** @type {Element} */ element, description = describe(element), place = '') => {
    let id = ids.get(element);
    const old = id ? known.get(id) : undefined;
    if (!id || !old || !sameQuestion(old.description, description)) {
      if (old) old.element = null;
      const lost = [...known].find(
        ([, entry]) => description && !entry.element?.isConnected && entry.description === description && entry.place === place,
      );
      id = lost ? lost[0] : `${page}${nextId++}`;
    }
    ids.set(element, id);
    known.set(id, { element, description, place });
    return id;
  };

  /** When the page last changed, or Form last did something to it. */
  let stirred = Date.now();
  let changed = stirred;
  const stir = () => void (changed = stirred = Date.now());
  /** @param {MutationRecord[]} records */
  const note = (records) => {
    stirred = Date.now();
    if (globalThis.__form.countsAsChange?.(records, stirred) !== false) changed = stirred;
  };
  const watcher = new MutationObserver(note);
  watcher.observe(document, { childList: true, subtree: true, attributes: true });

  /** What has been found on the page since it was last able to change. @type {Map<() => any, any> | null} */
  let found = null;
  /** Whether the page has changed since this was last asked. */
  const hasChanged = () => {
    const records = watcher.takeRecords();
    if (!records.length) return false;
    note(records);
    return true;
  };
  /**
   * Runs `work`, which only looks at the page and never waits. Nothing can change meanwhile, so
   * going over the page once is enough. On a long form that's most of what filling it costs.
   * If Form does change something, what was found is dropped, and from then on it looks every time.
   * @template T @param {() => T} work @returns {T}
   */
  const looking = (work) => {
    if (found) return work();
    hasChanged();
    found = new Map();
    try {
      return work();
    } finally {
      found = null;
    }
  };
  /** Makes `find` run once inside looking(), and every time outside it. @template T @param {() => T} find @returns {() => T} */
  const onceWhileLooking = (find) => () => {
    if (found && hasChanged()) found = null;
    const kept = found;
    if (!kept) return find();
    if (kept.has(find)) return kept.get(find);
    const result = find();
    kept.set(find, result);
    return result;
  };

  /**
   * Everything Form does to a page goes through one of these, however it's called, and the page can
   * answer it at once. Form's scripts have their own copies of them, so the page's are left alone.
   * @type {[any, string[]][]}
   */
  const ACTIONS = [
    [EventTarget.prototype, ['dispatchEvent']],
    [HTMLElement.prototype, ['click', 'focus', 'blur']],
    [Element.prototype, ['scrollTop', 'scrollLeft', 'scrollTo', 'scrollBy', 'scrollIntoView']],
    [HTMLInputElement.prototype, ['value', 'checked', 'files', 'select']],
    [HTMLTextAreaElement.prototype, ['value', 'select']],
    [HTMLSelectElement.prototype, ['value', 'selectedIndex']],
    [HTMLOptionElement.prototype, ['selected']],
    [HTMLFormElement.prototype, ['submit', 'requestSubmit', 'reset']],
    [CharacterData.prototype, ['data']],
    [Document.prototype, ['execCommand']],
    [window, ['scrollTo', 'scrollBy']],
  ];
  for (const [owner, names] of ACTIONS) {
    for (const name of names) {
      const own = Object.getOwnPropertyDescriptor(owner, name);
      const part = own?.set ? 'set' : 'value';
      const act = own?.[part];
      if (!own || typeof act !== 'function') continue;
      Object.defineProperty(owner, name, { ...own, [part]: function (/** @type {any[]} */ ...args) {
        found = null;
        return act.apply(this, args);
      } });
    }
  }

  /** @type {(() => unknown)[]} */
  const finders = [];
  const refresh = () => finders.forEach((find) => find());

  /** The element behind an id, if it's still on the page. */
  const elementOf = (/** @type {string} */ id) => {
    if (!known.has(id)) return undefined;
    if (!known.get(id)?.element?.isConnected) refresh();
    const element = known.get(id)?.element;
    return element?.isConnected ? element : undefined;
  };

  /** Ids of everything on the page now. */
  const present = () => {
    refresh();
    return [...known].filter(([, entry]) => entry.element?.isConnected).map(([id]) => id);
  };

  /** @type {Record<string, (isQuick?: boolean) => object[] | Promise<object[]>>} */
  const sections = {};
  /** @typedef {{status: string, message?: string, options?: string[], optionsTotal?: number}} Outcome */
  /** @type {{matches: (element: Element) => any, find?: (id: string) => any, fill: (element: any, value: any, matched: any) => Promise<Outcome>, check?: (element: any, value: any, filled: Outcome) => Outcome}[]} */
  const fillers = [];

  /** `isQuick` doesn't wait again for dropdowns that stayed silent. */
  const read = async (isQuick = false) => {
    /** @type {Record<string, object[]>} */
    const result = {};
    const { fields, ...others } = sections;
    // Reading the fields opens dropdowns and waits. The others only look.
    result.fields = await fields(isQuick);
    /** @type {Record<string, object[] | Promise<object[]>>} */
    const seen = {};
    looking(() => {
      for (const [name, list] of Object.entries(others)) seen[name] = list();
    });
    for (const name in seen) result[name] = await seen[name];
    return result;
  };

  const fill = async (/** @type {string} */ id, /** @type {any} */ value) => {
    const { element, filler, matched } = looking(() => {
      for (const filler of fillers) {
        const matched = filler.find?.(id);
        if (matched) return { element: matched.element, filler, matched };
      }
      refresh();
      const element = elementOf(id);
      for (const filler of element ? fillers : []) {
        const matched = filler.matches(/** @type {Element} */ (element));
        if (matched) return { element, filler, matched };
      }
      return { element };
    });
    if (!element) return undefined;
    return filler
      ? filler.fill(element, value, matched)
      : { status: 'not_understood', message: "Form doesn't know how to fill this field. Ask the Applicant to fill it." };
  };

  /** What the page holds for a field that fill() reported as filled. */
  const check = (/** @type {string} */ id, /** @type {any} */ value, /** @type {Outcome} */ filled) => {
    refresh();
    const element = elementOf(id);
    if (!element) return { status: 'not_found', message: 'The page removed this field after it was filled.' };
    const filler = fillers.find((candidate) => candidate.matches(element));
    return filler?.check ? filler.check(element, value, filled) : filled;
  };

  /** Checks many at once. One that goes wrong says so by itself. @param {{id: string, value: any, filled: Outcome}[]} answers @returns {(Outcome | null)[]} */
  const checkAll = (answers) => looking(() => answers.map(({ id, value, filled }) => {
    try {
      return check(id, value, filled);
    } catch {
      return null;
    }
  }));

  /**
   * Waits until the page stops changing. It counts from now, because what Form has just done may
   * not show yet. `already` also counts the time before, for a page Form only wants to look at.
   * Only a plain reread may discount decorations. Keep every mutation for actions and their checks.
   * @param {number} quietMs @param {number} limitMs @param {boolean | 'reread'} already
   */
  const settle = async (quietMs = 300, limitMs = 8000, already = false) => {
    const start = Date.now();
    let inspect = already === 'reread';
    const left = () => {
      const now = Date.now();
      const wait = (already ? stirred : Math.max(start, stirred)) + quietMs - now;
      if (wait > 0 && inspect && now - changed >= quietMs) {
        // Inspect the page at most once per reread. If in doubt, wait for every change.
        inspect = false;
        if (globalThis.__form.stillMoving?.(quietMs) === 'decoration') return 0;
      }
      return wait;
    };
    // Asks again only when the page could first have been quiet for long enough.
    for (let wait = left(); wait > 0 && Date.now() - start < limitMs; wait = left()) await sleep(wait);
  };

  globalThis.__form = {
    sleep, until, idOf, elementOf, present, sections, fillers, finders, looking, onceWhileLooking, read, fill, check, checkAll, settle, stir,
  };
})();
