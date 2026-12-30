/**
 * Finds CAPTCHAs and bot checks that need the Applicant. Form only looks at
 * them: it never clicks, answers or avoids one.
 */
(() => {
  const form = globalThis.__form;
  if (form.checks) return;

  /** How long a check gets to pass by itself before it counts as needing a person. */
  const PASSES_ITSELF_MS = 6000;

  const PROVIDERS = [
    {
      name: 'reCAPTCHA',
      address: /\/recaptcha\/(api2|enterprise)\/(anchor|bframe)\b/,
      challenge: /\/bframe\b/,
      response: '[name="g-recaptcha-response"]',
    },
    {
      name: 'hCaptcha',
      address: /\/captcha\/v1\/.*\/hcaptcha\.html|^https:\/\/(?:[\w-]+\.)*hcaptcha\.com\//i,
      challenge: /[#&]frame=challenge\b/,
      response: '[name="h-captcha-response"]',
    },
    {
      name: 'Cloudflare Turnstile',
      address: /\/cdn-cgi\/challenge-platform\/.*\/turnstile\//,
      response: '[name="cf-turnstile-response"], [id^="cf-chl-widget"][id$="_response"]',
      passesItself: true,
    },
    {
      // SmartRecruiters' slider. It keeps its answer in a cookie, and its frame goes away once it's solved.
      name: 'DataDome',
      address: /^https:\/\/([^/]+\.)?captcha-delivery\.com\/captcha\//,
    },
  ];

  // The page a CAPTCHA draws itself in has buttons and boxes of its own. The Bot never gets to use them.
  if (window !== window.top && PROVIDERS.some(({ address }) => address.test(location.href))) {
    form.checks = async () => [];
    form.checkPassed = async () => true;
    form.checkPlace = async () => null;
    form.typeCheck = () => false;
    form.read = () => ({});
    form.look = () => null;
    return;
  }

  /** The document and every shadow root in it. Turnstile hides its frame in a closed one. @returns {(Document | ShadowRoot)[]} */
  const roots = (/** @type {Document | ShadowRoot} */ root = document) => [
    root,
    ...[...root.querySelectorAll('*')].flatMap((element) => {
      const shadow = element instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(element) : null;
      return shadow ? roots(/** @type {ShadowRoot} */ (shadow)) : [];
    }),
  ];

  /** @param {Element} element @returns {Element | null} */
  const parentOf = (element) => {
    const root = element.getRootNode();
    return element.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  };

  /** Whether a person could see this. Unused challenges wait off-screen, transparent or with no size. */
  const shown = (/** @type {Element} */ element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 20 || box.height < 20 || box.right + scrollX <= 0 || box.bottom + scrollY <= 0) return false;
    if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    for (let parent = parentOf(element); parent; parent = parentOf(parent)) {
      const { width, height } = parent.getBoundingClientRect();
      if ((width === 0 || height === 0) && getComputedStyle(parent).overflow === 'hidden') return false;
    }
    return true;
  };

  /** The hidden field where a widget puts its answer. @param {Element} frame @param {string} selector */
  const responseFor = (frame, selector) => {
    for (let parent = parentOf(frame); parent; parent = parentOf(parent)) {
      const field = /** @type {HTMLInputElement | null} */ (parent.querySelector(selector));
      if (field) return field;
    }
    return null;
  };

  const botCheckPage = () => {
    if (window !== window.top) return null;
    if (document.querySelector('script[src*="/cdn-cgi/challenge-platform/"][src*="/orchestrate/"], #challenge-form, #challenge-stage')) {
      return 'Cloudflare';
    }
    const text = form.clean(document.body?.innerText);
    const asks =
      /\b(verify|verifying|confirm|prove|check|checking)\b.{0,20}\byou(’|'| a)re (a )?(human|not a (ro)?bot)\b|\bare you (a )?(human|robot)\b|\bpress (&|and) hold\b/i;
    const isForm = [...document.querySelectorAll('input, textarea, select')].some(form.visible);
    return text.length < 800 && !isForm && asks.test(text) ? 'Human check' : null;
  };

  /** @type {WeakMap<Element, {id: string, since: number, neededPerson: boolean}>} */
  const seen = new WeakMap();
  let nextId = 1;
  const remember = (/** @type {Element} */ frame) => {
    let memory = seen.get(frame);
    if (!memory) seen.set(frame, (memory = { id: `check-${nextId++}`, since: Date.now(), neededPerson: false }));
    return memory;
  };

  /** The frame of each answer field whose check has already needed a person, so looking at it never waits. @type {WeakMap<Element, Element>} */
  const neededPerson = new WeakMap();

  /** What a person has to look at to pass each check. The whole page, for one that has nothing else on it. @type {Map<string, Element | null>} */
  const places = new Map();

  /**
   * Text CAPTCHAs come last, because finding them means going over every question on the page.
   * With `untilUnsolved`, that's left out once another check is known to need a person.
   * @param {boolean} [untilUnsolved]
   * @returns {{checks: {id: string, kind: 'captcha' | 'bot_check', name: string, solved: boolean}[], mayPass: boolean}}
   */
  const look = (untilUnsolved = false) => {
    const page = botCheckPage();
    if (page) {
      places.set('check-page', null);
      return {
        checks: [{ id: 'check-page', kind: 'bot_check', name: page, solved: false }],
        mayPass: performance.now() < PASSES_ITSELF_MS,
      };
    }

    const frames = roots().flatMap((root) => [...root.querySelectorAll('iframe')]).filter(shown);
    let mayPass = false;
    const checks = PROVIDERS.flatMap(({ name, address, challenge, response, passesItself }) => {
      const ours = frames.filter((frame) => address.test(frame.src) ||
        name === 'hCaptcha' && /\bhcaptcha\b/i.test(frame.title));
      const challenges = ours.filter((frame) => challenge?.test(frame.src));
      const widgets = ours.filter(
        (frame) => !challenges.includes(frame) && !/[?&#]size=invisible\b/.test(frame.src) && !frame.closest('.grecaptcha-badge'),
      );
      const found = widgets.flatMap((frame) => {
        const memory = remember(frame);
        const field = response ? responseFor(frame, response) : null;
        const solved = Boolean(field?.value);
        if (passesItself && !memory.neededPerson) {
          if (solved || !field) return [];
          if (Date.now() - memory.since < PASSES_ITSELF_MS) {
            mayPass = true;
            return [];
          }
        }
        memory.neededPerson = true;
        if (field) neededPerson.set(field, frame);
        places.set(memory.id, challenges[0] ?? frame);
        return [{ id: memory.id, kind: /** @type {const} */ ('captcha'), name, solved }];
      });
      // A widget and the challenge it opened are one check.
      return found.length
        ? found
        : challenges.slice(0, 1).map((frame) => {
          places.set(remember(frame).id, frame);
          return { id: remember(frame).id, kind: /** @type {const} */ ('captcha'), name, solved: false };
        });
    });
    if (!checks.length && (document.body?.innerText ?? '').split('\n').some((line) =>
      /^\s*(?:please )?confirm (?:that )?you are not a robot\s*(?:\(required\)|[*])\s*[.!]?\s*$/i.test(line))) {
      checks.push({ id: 'check-robot', kind: 'captcha', name: 'Confirm you are not a robot', solved: false });
    }
    if (untilUnsolved && checks.some(({ solved }) => !solved)) return { checks, mayPass };
    for (const box of form.captchaBoxes()) {
      places.set(remember(box).id, box);
      checks.push({ id: remember(box).id, kind: 'captcha', name: 'Text CAPTCHA', solved: Boolean(box.value) });
    }
    return { checks, mayPass };
  };

  /** The checks on show, once any that pass by themselves have had time to. @param {boolean} [untilUnsolved] */
  const checksOnShow = async (untilUnsolved) => {
    for (;;) {
      const { checks, mayPass } = look(untilUnsolved);
      if (!mayPass) return checks;
      await form.sleep(200);
    }
  };
  form.checks = () => checksOnShow();

  /** Whether looking could wait for a check to pass by itself. It says yes if it isn't sure. */
  const couldWait = () => performance.now() < PASSES_ITSELF_MS ||
    PROVIDERS.some(({ passesItself, response }) => passesItself && response &&
      /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll(response)]).some((field) => !field.value && !neededPerson.get(field)?.isConnected));

  /**
   * Whether a check seen earlier has been dealt with. A challenge someone closed
   * without solving is gone from view, but leaves its answer empty.
   *
   * Form asks this every second while the Applicant is solving the check, so it reads the
   * answer first. With none, the check can't have passed, whatever else is on the page. Only
   * when there is one, or nowhere for one, does it have to look at the rest of the page.
   */
  form.checkPassed = async (/** @type {string} */ name) => {
    const selector = PROVIDERS.find((provider) => provider.name === name)?.response;
    const isUnanswered = () => {
      const answers = selector ? /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll(selector)]) : [];
      return answers.length > 0 && !answers.some((field) => field.value);
    };
    if (isUnanswered() && !couldWait()) return false;
    if ((await checksOnShow(true)).some(({ solved }) => !solved)) return false;
    return !isUnanswered();
  };

  /** A Text CAPTCHA's box together with its picture, but never another question. @param {Element} box */
  const withPicture = (box) => {
    let best = box;
    for (let parent = parentOf(box), up = 0; parent && up < 6; parent = parentOf(parent), up++) {
      if ([...parent.querySelectorAll('input, select, textarea')].some((other) => other !== box && form.visible(other))) break;
      if (parent.getBoundingClientRect().height > 420) break;
      best = parent;
      if (parent.querySelector('img, canvas, svg')) break;
    }
    return best;
  };

  /** Tells the frames inside this one where they are, since they can't see that themselves. */
  let isTelling = false;
  const tellFrames = () => {
    if (isTelling) return;
    isTelling = true;
    addEventListener('message', async ({ data, source }) => {
      if (typeof data?.formAsksPlace !== 'string') return;
      const frame = roots().flatMap((root) => [...root.querySelectorAll('iframe')]).find(({ contentWindow }) => contentWindow === source);
      const mine = frame && (await myPlace());
      if (!frame || !mine) return;
      const { x, y } = frame.getBoundingClientRect();
      /** @type {Window} */ (source).postMessage({ formPlace: data.formAsksPlace, x: mine.x + x + frame.clientLeft, y: mine.y + y + frame.clientTop }, '*');
    });
  };

  /** Where this frame starts in the tab. @returns {Promise<{x: number, y: number} | null>} */
  const myPlace = async () => {
    if (window === window.top) return { x: 0, y: 0 };
    const id = String(Math.random());
    /** @type {{x: number, y: number} | null} */
    let place = null;
    const hear = (/** @type {MessageEvent} */ { data, source }) => {
      if (source === window.parent && data?.formPlace === id && Number.isFinite(data.x) && Number.isFinite(data.y)) place = { x: data.x, y: data.y };
    };
    addEventListener('message', hear);
    for (let tries = 0; tries < 20 && !place; tries++) {
      // The page around this one may not be listening yet.
      window.parent.postMessage({ formAsksPlace: id }, '*');
      await form.sleep(50);
    }
    removeEventListener('message', hear);
    return place;
  };

  /**
   * Where in the tab the check is that needs a person, so it can be shown to the Applicant on another
   * device. Only that part of the page is ever shown there.
   */
  form.checkPlace = async () => {
    tellFrames();
    const check = look(true).checks.find(({ solved }) => !solved);
    if (!check || !places.has(check.id)) return null;
    const page = { top: window === window.top, viewWidth: innerWidth, viewHeight: innerHeight, pageX: scrollX, pageY: scrollY };
    const element = places.get(check.id);
    if (!element) return { check: check.id, name: check.name, text: false, x: 0, y: 0, width: innerWidth, height: innerHeight, ...page };
    const text = check.name === 'Text CAPTCHA';
    const shownPart = text ? withPicture(element) : element;
    const inView = () => {
      const box = shownPart.getBoundingClientRect();
      return box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth;
    };
    if (!inView()) shownPart.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const place = await myPlace();
    if (!place) return null;
    const { x, y, width, height } = shownPart.getBoundingClientRect();
    return { check: remember(element).id, name: check.name, text, x: place.x + x, y: place.y + y, width, height, ...page, pageX: scrollX, pageY: scrollY };
  };

  /** Puts the keyboard in a Text CAPTCHA's box, for what the Applicant typed on another device. */
  form.typeCheck = () => {
    const box = /** @type {HTMLInputElement | undefined} */ (form.captchaBoxes()[0]);
    if (!box) return false;
    box.focus();
    box.select();
    return document.activeElement === box;
  };

  const { read } = form;
  form.read = async (/** @type {boolean} */ isQuick) => ({ ...(await read(isQuick)), checks: await form.checks() });
})();
