/**
 * Reads and presses the buttons on a page, and says whether it holds an
 * Application Form or a confirmation.
 *
 * A frame can't see the others, so some kinds here are provisional: 'apply' and
 * 'finish' mean submit only beside an Application Form. `settleKinds` in
 * extension/shared/submission.js decides those once every frame has answered.
 */
(() => {
  const form = globalThis.__form;
  if (form.sections.buttons) return;
  const { sleep, clean, visible, inChat, isCovered, choiceIn, buttonIn, buttonsWithin, buttonText, referenced, idOf, elementOf } = form;

  const BUTTONS = 'button, input[type=submit], input[type=button], input[type=image], input[type=reset], a[href], a[onclick], [role=button], [onclick][class*=btn i], [onclick][class*=button i], div[onclick], span[onclick], div[tabindex="0"], span[tabindex="0"]';
  const PAGE_CHROME = 'nav, footer, [role=navigation], [role=contentinfo], [role=search], [id*=cookie i], [class*=cookie i], [id*=onetrust i]';
  const WIDGET = '[aria-haspopup], [aria-expanded], [aria-pressed], [role=combobox] *, [role=listbox] *, [role=radiogroup] *, [role=grid] *';
  const MAX_LABEL = 80;

  /** Asks for a new emailed code, when it's beside the box for one. */
  const RESENDS = /^(?:re-?send(?: it)?|send (?:it )?again|(?:send|get|request)(?: me)? (?:a )?(?:new|another)(?: one| code)?)$/i;
  const SUBMITS = /\bsubmit(s|ting)?\b|\bsend (in )?(my |your |the |this )?application\b/i;
  /** Things that sound like submitting or moving on, but aren't. */
  const HARMLESS = /\bhelp$|\bskip to (the )?(main|content|navigation)\b|\b(next|previous) (month|year|week|day|slide|image|photo)\b|\b(share|copy|print|save) (this |the )?(job|link|page)\b|\bjob alerts?\b|\b(later|draft)\b|\b(re)?send\b.*\b(code|link)\b|\bresend\b.*\b(verification|activation|confirmation)\b/i;
  /** Leads to the application, though it also says "apply" or "application". */
  const STARTS = /^(start|begin) (the |your |an? )?(apply process|application process|applying|application)$/i;
  /** Asks the site something, such as "Why am I being asked to complete this form?" */
  const ASKS_WHY = /^(why|what|how|who|when|where)\b.*\?$/i;
  /** Says outright that the application is still to come. */
  const LEADS_ON = /^(continue|proceed|go) to (the |your |my )?application$/i;
  /** Shows an agreement, such as "Read and accept the data privacy statement". */
  const OPENS_TERMS = /^(please )?(read|view|see)\b.{0,40}\b(privacy|terms|agreement|policy)\b/i;
  /** These may fill in the form or send it, and there's no telling which. */
  const UNCLEAR = /\bapply\b.*\b(with|using|via)\b|\b(retry|try again|resend(?!.*\b(verification|activation|confirmation|code|link)\b))\b/i;

  /** Closest to submitting first, so a button that could mean two things is taken for the riskier one. @type {[string, RegExp][]} */
  const KINDS = [
    ['finish', /\b(finish|finali[sz]e|complete|confirm|done|send|i agree)\b/i],
    ['apply', /\bapply(ing)?\b/i],
    ['start', /\bget started\b|\b(start|begin|continue|resume|go to)\b.*\bapplication\b/i],
    ['sign_in', /\b(sign|log)[ -]?(in|on|up)\b|\b(create|register)( an?| your| my| new)* account\b|^register\b/i],
    ['next', /\b(next|continue|proceed|review|skip)\b/i],
    ['back', /^\W*(go )?back\b|\bprevious\b|^\W*prev\b/i],
    ['add', /\badd\b|\banother\b/i],
    ['other', /^\W*(attach|upload|browse|choose|select|enter manually|remove|delete|edit|clear|reset|close|cancel|dismiss|show|hide|view|open|expand|collapse|menu|search|help|privacy|terms|language|share|copy|print|locate|save|preview|download|replace)\b|\b(dropbox|google drive|onedrive)\b/i],
  ];
  const RISK = ['submit', 'finish', 'apply', 'start', 'sign_in', 'next', 'back', 'add', 'unknown', 'other'];

  /** @param {string} name */
  const kindOf = (name) => {
    if (/^(?:skip to (?:the )?(?:main content|primary content|footer|menu|navigation|job (?:description|details)|conversation widget)|(?:next|previous) (?:slide|carousel item)|continue to job list|internal apply|apply as an internal candidate)$/i.test(name)) return 'other';
    if (/^submit feedback\W*$/i.test(name) || ASKS_WHY.test(name)) return 'other';
    if (/^(?:(?:view|see|browse|show) )?all (?:open |current )?(?:jobs|positions|openings|roles)$|^do you (?:already |currently )?work (?:at|for|here)\b.{0,60}\?$/i.test(name)) return 'other';
    if (/^apply manually$/i.test(name)) return 'start';
    if (/^¡?aplica ahora[!.]?$/i.test(name)) return 'apply';
    if (/^enviar (?:mi )?(?:candidatura|solicitud)$/i.test(name)) return 'submit';
    if (/^(?:don['’]t have an account\?\s*)?create one now\.?$/i.test(name)) return 'sign_in';
    if (SUBMITS.test(name)) return 'submit';
    if (/\bjoin (?:our |the )?talent community\b|^(?:next|previous) similar jobs$|^add to cart$|^archive of previous .*privacy notices?$|^terms and conditions\b.*privacy notice/i.test(name)) return 'other';
    if (/^forgot (?:your )?(?:username or )?password\??$/i.test(name)) return 'sign_in';
    if (/^create (?:a |your |my )?profile$/i.test(name)) return 'sign_in';
    if (/^new user$|^don['’]t have an account yet\??$/i.test(name)) return 'sign_in';
    if (/^continue with (?:google|linkedin|apple|facebook)$/i.test(name)) return 'sign_in';
    if (/^without resume$/i.test(name) && /\/ApplicationMethods\/?$/i.test(location.pathname)) return 'start';
    if (/^from device$/i.test(name)) return 'other';
    if (/^i['’]m interested[!.]?$/i.test(name) && (location.hostname === 'jobs.smartrecruiters.com' || /(?:^|\.)zohorecruit\.(?:com|eu|in)$/i.test(location.hostname) || [...document.querySelectorAll('script[type="application/ld+json"]')].some((script) => script.textContent?.includes('"JobPosting"')))) return 'apply';
    if (STARTS.test(name)) return 'start';
    if (name.length > MAX_LABEL || UNCLEAR.test(name)) return 'unknown';
    if (HARMLESS.test(name) || /^[▾▼⌄▴▲⌃]$/.test(name)) return 'other';
    return KINDS.find(([, words]) => words.test(name))?.[0] ?? 'unknown';
  };

  /** Everything a person or a screen reader could take the button to mean. @param {Element} element */
  const namesOf = (element) => {
    const input = element instanceof HTMLInputElement ? element.value || element.alt : '';
    const seen = buttonText(element);
    const image = element.querySelector('img[alt], svg title');
    return [seen, clean(input), referenced(element, 'aria-labelledby'), clean(element.getAttribute('aria-label')), clean(buttonIn(element)?.getAttribute('aria-label')), clean(element.getAttribute('title')), ...['data-tooltip', 'data-original-title', 'data-bs-original-title'].map((name) => clean(element.getAttribute(name))), clean(image?.getAttribute('alt') ?? image?.textContent)].filter(Boolean);
  };

  const ownerForm = (/** @type {Element} */ element) =>
    /** @type {HTMLFormElement | null} */ (/** @type {any} */ (element).form ?? element.closest('form'));

  /** Whether pressing it sends its <form>, whatever it says. @param {Element} element */
  const sendsForm = (element) =>
    buttonIn(element) ? Boolean(ownerForm(element)) && [element, buttonIn(element)].some((part) => [...part.attributes].some(({ name, value }) => /type$/.test(name) && value === 'submit'))
    : Boolean(ownerForm(element)) && /** @type {any} */ (element).form !== undefined && ['submit', 'image'].includes(/** @type {any} */ (element).type);

  const goesToPage = (/** @type {Element} */ element) =>
    element instanceof HTMLAnchorElement && /^https?:$/.test(element.protocol) && !(element.getAttribute('href') ?? '#').startsWith('#');

  // Whether this is an Application Form

  const IGNORED_INPUTS = ['hidden', 'submit', 'button', 'image', 'reset', 'password', 'search'];
  const SEARCHES = /\b(search|keywords?|filter|sort)\b/i;
  const JOB_FILTER = /^(all |any |select |by )*(departments?|locations?|teams?|offices?|categor(y|ies)|job types?|language|work ?type|employment type|countr(y|ies))\b/i;

  const nameOf = (/** @type {Element} */ control) =>
    clean([control.getAttribute('aria-label'), control.getAttribute('placeholder'), control.getAttribute('name'), control.id, ...[.../** @type {any} */ (control).labels ?? []].map((label) => label.textContent)].join(' '));

  /** A Cornerstone or UKG Ready job page, whose own boxes aren't an application. The application has a file, a long answer or a password to give. */
  const isPosting = () => (
    (/(^|\.)csod\.com$/i.test(location.hostname) && /\/requisition\/\d+\/?$/i.test(location.pathname)) ||
    (/(^|\.)saashr\.com$/i.test(location.hostname) && /\.careers$/i.test(location.pathname) && new URLSearchParams(location.search).has('ShowJob'))) &&
    !document.querySelector('input[type=file], textarea, input[type=password]');

  /** The controls that ask the Applicant something. @type {() => Element[]} */
  const questions = form.onceWhileLooking(() => {
    if (isPosting()) return [];
    const controls = [...document.querySelectorAll('input, select, textarea, [role=combobox]:not(input), [contenteditable=true]')].filter((control) => {
      const type = control instanceof HTMLInputElement ? control.type : '';
      if (IGNORED_INPUTS.includes(type) || control.closest(PAGE_CHROME) || inChat(control) || form.isJobSearch(control) || form.isLeftover(control)) return false;
      if (type === 'file' && !visible(control) && !control.closest('form') && !control.matches('[required],[aria-required=true]') &&
          [...document.querySelectorAll('button,a')].some((action) => /^¡?aplica ahora!?$/i.test(clean(action.textContent)))) return false;
      if (type !== 'file' && !visible(control) && !['radio', 'checkbox'].includes(type)) return false;
      if (['radio', 'checkbox'].includes(type) && !visible(control.parentElement ?? control)) return false;
      return !SEARCHES.test(nameOf(control).replace(/[_-]/g, ' '));
    });
    return controls.filter((control) => {
      const own = ownerForm(control);
      const beside = own ? controls.filter((other) => ownerForm(other) === own) : controls;
      const long = beside.some((other) => other.matches('textarea, input[type=file]'));
      // An email address asked for only to begin with isn't the application yet.
      if (beside.length === 1 && /\bto (start|begin)\b.*\bappl(y|ying|ication)\b/i.test(nameOf(control))) return false;
      // Signing in and signing up for emails aren't applying.
      if (own?.querySelector('input[type=password]') && beside.length <= 3 && !long) return false;
      const isEmail = beside.length === 1 && (/** @type {any} */ (control).type === 'email' || /\be-?mail\b/i.test(nameOf(control)));
      if (isEmail && /\b(subscribe|newsletter|alerts?|notify|sign up|stay in touch|join)\b/i.test(`${own?.textContent ?? ''} ${nameOf(control).replace(/[_-]/g, ' ')} ${[...(/** @type {any} */ (control).labels ?? [])].map((label) => label.textContent).join(' ')}`)) return false;
      return !(control.matches('select, [role=combobox]') && JOB_FILTER.test(nameOf(control)));
    });
  });

  // Some job pages render Apply only after their content enters the viewport.
  form.revealPosting = async () => {
    if (scrollY || !/\/jobs?\//i.test(location.pathname) || /\/apply(?:\/|$)/i.test(location.pathname) ||
        document.querySelector('dialog[open], [role=dialog], input[type=password]') || questions().length) return;
    const distance = Math.min(innerHeight, document.documentElement.scrollHeight - innerHeight);
    if (distance <= 0) return;
    scrollTo({ top: distance, behavior: 'instant' });
    await form.sleep(180);
    if (scrollY === distance) scrollTo({ top: 0, behavior: 'instant' });
  };

  /** @type {() => string} */
  const seenText = form.onceWhileLooking(() => (document.body?.innerText ?? '').slice(0, 40_000));

  const REVIEWING = /\breview\b.*\b(application|answers|details|information|submit)\b/i;
  /** @type {() => boolean} */
  const isReview = form.onceWhileLooking(() => [...document.querySelectorAll('h1, h2, h3, legend')].some((heading) => visible(heading) && REVIEWING.test(clean(heading.textContent))));

  /** Whether the page says there's nothing after this step. @type {() => boolean} */
  const isLastStep = form.onceWhileLooking(() => {
    const steps = [...seenText().matchAll(/(\bcurrent\s+)?\b(?:step|page|section|part)\s+(\d+)\s*(?:of|\/)\s*(\d+)/gi)];
    // A page can list every step, and mark the one it's on.
    const current = steps.filter(([, mark]) => mark);
    // Without that mark there's no telling, so a last step anywhere on the page counts.
    if ((current.length ? current : steps).some(([, , now, total]) => now === total)) return true;
    for (const current of document.querySelectorAll('[aria-current=step]')) {
      const item = current.closest('li') ?? current;
      const steps = [...(item.parentElement?.children ?? [])].filter((other) => other.tagName === item.tagName);
      if (steps.length > 1 && steps.at(-1) === item) return true;
    }
    return [...document.querySelectorAll('progress, [role=progressbar]')].some((bar) => {
      const now = Number(bar.getAttribute('value') ?? bar.getAttribute('aria-valuenow') ?? NaN);
      return visible(bar) && !bar.closest('[class*=upload i], [class*=file i]') && now > 0 && now >= Number(bar.getAttribute('max') ?? bar.getAttribute('aria-valuemax') ?? 100);
    });
  });

  const ENDING = /\b(confirmation|confirmed|complete|completed|done|finished|submitted|success|thank(s| you))\b/i;

  /**
   * Whether the page itself says another step follows this one. Saying nothing isn't enough:
   * a last page can look like any other.
   * @type {() => boolean}
   */
  const hasMoreSteps = form.onceWhileLooking(() => {
    if (isLastStep()) return false;
    if (/\/sites\/[^/]+\/job\/[^/]+\/apply\/email\/?$/i.test(location.pathname) &&
        document.querySelector('input[type=email],input[autocomplete=email]') &&
        !document.querySelector('input[type=file],textarea,[data-automation-id=submitApplication]') &&
        !isReview()) return true;
    // "Page 1 of 2" could be about a document, so it only counts when it's marked as the current one.
    const counted = [...seenText().matchAll(/(\bcurrent\s+)?\b(step|page|section|part)\s+(\d+)\s*(?:of|\/)\s*(\d+)/gi)]
      .filter(([, mark, word]) => mark || !/page/i.test(word));
    const marked = counted.filter(([, mark]) => mark);
    const steps = marked.length ? marked : counted;
    if (steps.length && steps.every(([, , , now, total]) => Number(now) < Number(total))) return true;
    return [...document.querySelectorAll('[aria-current=step]')].some((current) => {
      const item = current.closest('li') ?? current;
      const all = [...(item.parentElement?.children ?? [])].filter((other) => other.tagName === item.tagName);
      // The confirmation after sending is often listed as a step too, but nothing is left to fill in there.
      while (all.length && ENDING.test(clean(all.at(-1)?.textContent))) all.pop();
      return visible(item) && all.includes(item) && all.at(-1) !== item;
    });
  });

  /** Whether a button that says "Continue" may really be the last one. @param {Element} element */
  const mayBeFinal = (element) => {
    const { id, name, formAction } = /** @type {any} */ (element);
    const marks = [id, name, ...Object.values(/** @type {HTMLElement} */ (element).dataset ?? {})].join(' ');
    const own = ownerForm(element);
    const action = sendsForm(element) ? (element.hasAttribute('formaction') ? formAction : own?.getAttribute('action')) : '';
    const promise = /\bby (clicking|pressing|selecting|continuing)\b.{0,80}\b(submit|apply)/i;
    return (
      /submit[-_ ]?app|final/i.test(marks) ||
      /\/submit\/?$/i.test(String(action ?? '').split(/[?#]/)[0]) ||
      promise.test(clean((own ?? element.parentElement)?.innerText)) ||
      isReview() ||
      isLastStep()
    );
  };

  /** Whether "Send" here sends the Applicant a code, in a part of the page that asks for nothing but where to. @param {Element} element */
  const sendsCode = (element) => {
    let node = element.parentElement;
    for (let up = 0; up < 5 && node && !node.matches('main, body'); up++, node = node.parentElement) {
      const asksMore = [...node.querySelectorAll('input, select, textarea, [contenteditable=true]')].some((control) => visible(control) && !control.matches('[type=radio], [type=checkbox], [type=hidden]'));
      if (asksMore) return false;
      const isChoosing = [...node.querySelectorAll('*')].some((part) => part.matches('[type=radio], [role=radio]') || choiceIn(part));
      if (!isChoosing) continue;
      const words = clean(/** @type {HTMLElement} */ (node).innerText);
      if (/\b(receive|get|send|deliver)\b.{0,40}\b(verification|security|confirmation|one[- ]time|access) (code|passcode)\b/i.test(words)) return words.length < 500;
    }
    return false;
  };

  /** A plain "Confirm" is left out, since it can also confirm an application. */
  const CODE_LABEL = /\b(?:verification|security|confirmation|one[- ]time) (?:code|passcode)\b|^passcode$/i;
  const VERIFIES = /^(?:verify|validate)$|^(?:verify|validate|confirm)(?: (?:the|my|your))?(?: (?:verification|security|e-?mailed))? (?:code|e-?mail(?: address)?|identity|account|passcode)$/i;

  /**
   * Whether "Verify" here checks an emailed code and sends nothing else. The button has to belong to
   * the code's box: nothing else is asked for beside the two, or the page has another button that goes on.
   * `noteApplication` still leaves it to submit_application when the code came after a submit.
   * @param {Element} element @param {string[]} [names]
   */
  const verifiesCode = (element, names = namesOf(element)) => {
    if (!names.length || !names.every((name) => VERIFIES.test(name)) || mayBeFinal(element)) return false;
    // ADP can keep a box inside an element of its own, where only scan() finds it.
    const fields = /** @type {any[]} */ (form.scan());
    const codes = /** @type {Element[]} */ ([...new Set([...form.codeBoxes().flat(), ...fields.filter(({ kind, label }) => kind === 'text' && CODE_LABEL.test(label)).map((field) => field.element)])]);
    if (!codes.length) return false;
    const asksFor = (/** @type {Element} */ control) => visible(control) && !codes.includes(control) && !control.matches('[type=hidden], [type=checkbox], [type=submit], [type=button], [type=image], [type=reset]');
    const controls = (/** @type {Element} */ within) => [...within.querySelectorAll('input, select, textarea, [contenteditable=true]'), ...fields.map((field) => field.element).filter((item) => within.contains(item))].filter(asksFor);
    let shared = element.parentElement;
    while (shared && !codes.some((code) => shared?.contains(code))) shared = shared.parentElement;
    if (!shared) return false;
    const own = ownerForm(element);
    const sendsMore = sendsForm(element) && own && controls(own).length > 0;
    if (!controls(shared).length && !sendsMore) return true;
    // Without a box of their own, the code and its button are next to each other, and "Continue" is somewhere else.
    const last = codes.filter((code) => code.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1);
    const isBeside = last && !controls(shared).some((control) => (last.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING) && (control.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
    return Boolean(isBeside) && /** @type {Element[]} */ (buttonsWithin(document, BUTTONS)).some((other) => other !== element && visible(other) && !other.closest(PAGE_CHROME) &&
      namesOf(other).some((name) => ['next', 'submit'].includes(kindOf(name))));
  };
  form.verifiesCode = verifiesCode;

  /**
   * Whether "Accept" only closes a site's terms while an account is being made. There's no
   * application to send yet, because the page still asks for a password.
   * @param {Element} element @param {string[]} names
   */
  const acceptsTerms = (element, names) =>
    names.length > 0 && names.every((name) => /^(i )?(accept|agree)$/i.test(name)) && !sendsForm(element) &&
    Boolean(element.closest('dialog, [role=dialog], [role=alertdialog], [class*=dialog i], [class*=modal i]')) &&
    [...document.querySelectorAll('input[type=password]')].some(visible);

  /**
   * Whether a section has nothing in it but its title, a sentence of help and "Add". Anything else,
   * such as a school's name, may be a record that's already there.
   * @param {HTMLElement} section @param {string} heading
   */
  const isEmptySection = (section, heading) => {
    const lines = section.innerText.split(/\n+/).map(clean).filter((line) => line && line.replace(/\s*(?:[*✱]|\(required\)|\(optional\))$/i, '') !== heading && !/^(?:[+＋]\s*)?add(?: work experience| education| another)?$/i.test(line));
    return lines.every((line) => /^no (?:work experience|education|items|entries|records) (?:added|available|to display|yet)[.!]?$/i.test(line) ||
      (line.length < 240 && line.split(' ').length > 3 && /[.!:]$/.test(line) && /^(?:please|add|tell|list|include|enter|provide|describe|start with|click|use)\b/i.test(line)));
  };

  /** Where the job is, from what the page tells search engines. Only a job that's nowhere but in the US counts. */
  const jobCountry = () => {
    /** @type {string[]} */
    const countries = [];
    const walk = (/** @type {any} */ node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      if ([node['@type']].flat().includes('JobPosting')) {
        for (const place of [node.jobLocation].flat()) {
          const country = place?.address?.addressCountry;
          countries.push(clean(typeof country === 'object' ? country?.name : country) || 'unknown');
        }
      } else walk(node['@graph']);
    };
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try { walk(JSON.parse(script.textContent ?? '')); } catch { /* Some sites write it wrong. */ }
    }
    return countries.length && countries.every((name) => /^(?:us|usa|u\.s\.(?:a\.)?|united states(?: of america)?)$/i.test(name)) ? 'US' : undefined;
  };

  /** @param {Element} element */
  const describe = (element) => {
    const names = namesOf(element);
    const kinds = names.map(kindOf);
    const section = element.closest('section, fieldset, [role=group], [data-automation-id^="formSection"], [data-automation-id="workExperienceSection"], [data-automation-id="educationSection"]');
    const heading = clean(section?.querySelector('h2,h3,h4,legend,[role=heading],[data-automation-id="sectionTitle"]')?.textContent)
      .replace(/\s*(?:[*✱]|\(required\))$/i, '');
    const addLabel = /^(?:add|add work experience|add education)$/i.test(names[0]) && heading &&
      (names[0].toLowerCase() === 'add' || names[0].toLowerCase() === 'add ' + heading.toLowerCase()) ? 'Add ' + heading : '';
    let kind = RISK.find((candidate) => kinds.includes(candidate)) ?? 'unknown';
    // A site's header can invite a résumé on every page, whatever is being filled in.
    if (kind === 'finish' && !sendsForm(element) && (goesToPage(element) || element.closest('header, [role=banner]')) &&
        names.every((name) => /^send us your (r[eé]sum[eé]|cv)$/i.test(name))) kind = 'other';
    if (kind === 'unknown' && names.length && element.matches(WIDGET) && !sendsForm(element)) kind = 'other';
    if ((kind === 'next' || kind === 'start') && mayBeFinal(element)) kind = 'unknown';
    // "Please confirm your status: Select One" is a question, whatever its label sounds like.
    const opensList = element.matches('[aria-haspopup=listbox]') && !sendsForm(element) && kind !== 'submit';
    if (opensList) kind = 'other';
    const isCode = kind === 'finish' && names.every((name) => /^send$/i.test(name)) && sendsCode(element);
    if (isCode) kind = 'other';
    if (acceptsTerms(element, names) || (kind === 'unknown' && names.length && !sendsForm(element) && names.every((name) => OPENS_TERMS.test(name)))) kind = 'other';
    const dialog = element.closest('dialog, [role=dialog], [role=alertdialog], [class*=modal i]');
    const dialogText = dialog ? clean(/** @type {HTMLElement} */ (dialog).innerText) : '';
    const cookieArea = /\bcookies?\b/i.test(dialogText) || element.closest('[id*=cookie i], [class*=cookie i], [id*=onetrust i]');
    const cookie = cookieArea && /^(?:cookie consent|i (?:agree|decline)|(?:accept|decline|reject)(?: all)?(?: non-essential)?(?: cookies)?|cookies? settings)$/i.test(names[0]) && !sendsForm(element);
    if (cookie) kind = 'other';
    const closeDialog = dialog && !sendsForm(element) && (element.matches('[data-dismiss=modal], [data-bs-dismiss=modal], .close, [class*="modal-close"]') || names.some((name) => /^(close|dismiss)( dialog| modal)?$/i.test(name)));
    if (closeDialog && !['submit', 'finish', 'apply'].includes(kind)) kind = 'other';
    const methodChoice = /^without resume$/i.test(names[0]) &&
      (/\/ApplicationMethods\/?$/i.test(location.pathname) || /\bselect your resume\b/i.test(seenText())) &&
      !sendsForm(element) && !document.querySelector('input:not([type=hidden]):not([type=file]):not([type=button]), textarea, select') &&
      /from device|select your resume/i.test(document.body.innerText);
    // UKG Ready asks how to begin on a page of its own.
    const waysIn = names.length > 0 && names.every((name) => /^(?:type it in myself|use my r[eé]sum[eé])$/i.test(name)) &&
      !sendsForm(element) && questions().every((item) => item.matches('input[type=file]') && !visible(item)) && !isReview() && !isLastStep();
    if ((methodChoice && !isReview() && !isLastStep()) || waysIn) kind = 'start';
    const contactWay = names.length && names.every((name) => /^(?:continue with (?:e-?mail|phone)|use e-?mail instead)$/i.test(name)) &&
      !sendsForm(element) && !isReview() && !isLastStep() && !questions().length;
    if (contactWay) kind = 'start';
    const policyLink = element instanceof HTMLAnchorElement && /^(?:[*✱]\s*)?(?:terms of use|terms (?:and|&) conditions|(?:.* )?privacy (?:notice|policy|statement))\b/i.test(names[0]);
    if (policyLink && !sendsForm(element)) kind = 'other';
    const mandatoryPolicy = policyLink && (element.getAttribute('aria-required') === 'true' ||
      /^(?:[*✱]|required\b)|[*✱]$/i.test(names[0]) || Boolean(element.closest('.requiredFieldWrapper')));
    let policy = /^read and accept (?:the )?data privacy statement\.?$/i.test(names[0]) ? names[0] : '';
    if (dialog && kind === 'next' && /^continue$/i.test(names[0]) && /\bsign in with\b/i.test(dialogText) &&
        dialog.querySelector('input[type=email]') && !dialog.querySelector('textarea, input[type=file], input[type=checkbox], select') &&
        !sendsForm(element)) kind = 'sign_in';
    if (!cookie && /^(?:i )?(?:(?:agree|accept|consent|acknowledge)(?: (?:and|&) (?:continue|proceed))?|disagree|decline)$/i.test(names[0])) {
      policy = dialogText;
      if (!dialog) {
        const scope = element.closest('main, [role=main]') ?? document.body;
        const heading = [...scope.querySelectorAll('h1,h2,h3,[role=heading]')].find((node) =>
          visible(node) && /^(?:data )?privacy (?:agreement|statement|notice|policy)(?: (?:and|&) .{1,40})?$/i.test(clean(node.textContent)));
        const notice = [...scope.querySelectorAll('p,legend,strong')].some((node) =>
          visible(node) && /\bprivacy (?:notice|agreement|statement|policy)\b/i.test(clean(node.textContent)));
        if (heading || (notice && /^i (accept|decline)$/i.test(names[0]))) policy = clean(/** @type {HTMLElement} */ (scope).innerText);
      }
    }
    // "Agree" on a privacy notice only closes it, as long as the page says more steps follow.
    if (kind === 'unknown' && dialog && names.every((name) => /^agree$/i.test(name)) && !sendsForm(element) &&
        /\bprivacy (?:notice|policy|statement|agreement)\b/i.test(dialogText) && hasMoreSteps()) kind = 'other';
    const notice = !cookie && !policyLink && ['apply', 'finish', 'submit', 'next', 'sign_in', 'start'].includes(kind) ? form.noticeOn(element, kind) : undefined;
    const implied = notice?.text;
    if (implied) policy = implied;
    const verifies = verifiesCode(element, names);
    if (verifies) kind = 'sign_in';
    // Naming a month or a day, it only works the calendar around it, whatever type the page gave it.
    const calendar = form.isCalendarButton(element);
    if (calendar) kind = 'other';
    if (kind === 'unknown' && !sendsForm(element) && names.length && names.every((name) => RESENDS.test(name)) && form.codeBoxes().length) kind = 'other';
    const doubtful = !isCode && !calendar && sendsForm(element) && kind === 'other' && !/\b(save|cancel|reset|close)\b/i.test(names.join(' '));
    return {
      id: idOf(element),
      cookie: Boolean(cookie),
      // Autofill can expand a single empty section, never a submit control or an existing record.
      ...(/^Add (?:Work Experience|Education)$/i.test(addLabel) && element.matches('button[type=button], [role=button], button:not([type])') && !sendsForm(element) &&
        section && !section.querySelector('input:not([type=hidden]), textarea, select, [role=combobox], [data-automation-id^=delete], [aria-label^=Edit]') &&
        isEmptySection(/** @type {HTMLElement} */ (section), heading) && { emptySection: true }),
      policyLink,
      ...(mandatoryPolicy && { required: true }),
      closeDialog,
      ...((implied || /\bprivacy (?:consent )?(policy|notice|statement|agreement)\b/i.test(policy)) && { privacy: true, ...(implied && { implicitConsent: true, ...(notice?.onSubmit && { onSubmit: true }) }), description: policy.length > 4000 ? policy.slice(0, 3999) + '…' : policy }),
      label: (addLabel || (closeDialog && (!names.length || /^[×x]$/i.test(names[0])) ? 'Close dialog' : names[0]) || '').slice(0, MAX_LABEL) || 'Button with no name',
      kind: doubtful ? 'unknown' : kind,
      disabled: [element, buttonIn(element)].some((part) => part?.matches(':disabled, [disabled], [aria-disabled=true]')) || undefined,
      ...(verifies && { verifies }),
      ...(calendar && { calendar }),
      sends: sendsForm(element),
      link: goesToPage(element),
      opens: element.matches('[aria-haspopup]:not([aria-haspopup=false]), [data-toggle=dropdown], [data-bs-toggle=dropdown], [role=menuitem]') || undefined,
      unproven: (kind === 'next' || kind === 'start') && !methodChoice && !waysIn && !contactWay && !goesToPage(element) && !names.every((name) => LEADS_ON.test(name)) && !hasMoreSteps(),
    };
  };

  /** Yes and No are answers to a question, unless a dialog is asking. @param {Element} element @param {string} label */
  const isAnswer = (element, label) => /^(yes|no)$/i.test(label) && !element.closest('dialog, [role=dialog], [role=alertdialog]');

  form.sections.buttons = () =>
    /** @type {Element[]} */ (buttonsWithin(document, BUTTONS))
      .filter((element) => visible(element) && !inChat(element) && !form.isJobSearch(element) && !isCovered(element) && !element.parentElement?.closest('button, a[href], [role=button]') && !element.matches('[role=option], [role=combobox], [role=radio], [role=checkbox], [role=switch]'))
      .filter((element) => !element.matches('div,span') || element.matches('[role=button],[class*=btn i],[class*=button i]') ||
        /^(?:next(?: step)?|continue|submit(?: application)?|continue with (?:e-?mail|phone)|use e-?mail instead|type it in myself|use my r[eé]sum[eé])$/i.test(clean(element.textContent)))
      .map((element) => ({ element, item: describe(element) }))
      .filter(({ element, item: { kind, label, sends, cookie, privacy, policyLink, closeDialog } }) => {
        // The calendar beside a date only offers another way to fill that date.
        if (isAnswer(element, label) || element.matches('[data-automation-id="dateIcon"]')) return false;
        // It only shows a note, and the tab stops answering until a person closes that.
        if (element.matches('a[href^="javascript:alert(" i]')) return false;
        if (element instanceof HTMLAnchorElement && /^privacy requests?$/i.test(label)) return false;
        if (element instanceof HTMLAnchorElement && goesToPage(element) && element.origin === location.origin &&
            element.matches('a.jobTitle-link, #searchresults a, .searchResults a') && /^\/(?:[^/]+\/)?job\/[^/]+/i.test(element.pathname)) return true;
        if (cookie || privacy || policyLink || closeDialog) return true;
        if (kind === 'sign_in' && /^(?:register|create an account|create (?:a |your |my )?profile|new user)$/i.test(label)) return true;
        if (!sends && (element.matches('[aria-haspopup=listbox]') || /^the field will alphabetically return the first/i.test(label))) return false;
        const unclear = kind === 'other' || kind === 'unknown';
        if (element.closest(PAGE_CHROME)) return !unclear && kind !== 'sign_in' && kind !== 'add' && kind !== 'back';
        const isLink = element instanceof HTMLAnchorElement && !element.matches('[role=button], [class*=btn i], [class*=button i]');
        return sends || !unclear || !isLink;
      })
      .map(({ item }) => item);

  // What the page shows

  const SENT = [
    /^success[!:.\s]+thank(?:s| you) for your interest in [^?!]{1,140}[!.]?$/i,
    /\bthank(s| you)\b[^.!?\n]{0,30}\bfor (applying|submitting|(completing )?(your|the) (job )?(application|submission))\b/i,
    /\b(application|submission|résumé|resume)\b[^.!?\n]{0,50}\b(has been|have been|was|were|is|been)\b[^.!?\n]{0,25}\b(submitted|received|sent|complete|completed)\b/i,
    /\b(successfully (submitted|applied|sent)|(submitted|applied|sent) successfully)\b/i,
    /\bapplication (submitted|received|sent|complete|completed|successful)\b/i,
    /\bwe('ve|’ve| have)? (got|received) your (job )?(application|submission)\b/i,
    /\bwe have all (of )?(the|your) information we need\b/i,
    // A question about "the position you've applied for" is not a receipt.
    /^(?:congratulations[!,]?\s+)?you('ve|’ve| have) (now |just )?(successfully )?applied\b/i,
  ];
  const NOT_YET = /\b(not|never|once|after|when|if|until|unless|before|will|cannot|can't|can’t|couldn't|couldn’t|unable|failed|already|partial(?:ly)?|almost|nearly|to be|being|draft|error)\b|\d ?%/i;

  /** Sentences saying the Application was accepted. */
  const confirmations = (text = seenText()) =>
    text.replace(/\bsuccess[!.:]?\s+(?=thank(?:s| you) for your interest in )/gi, 'Success ')
      .split(/\n+|(?<=[.!?])\s+/)
      .map(clean)
      .filter((line) => {
        const match = SENT.map((words) => words.exec(line)).find(Boolean);
        return match && !line.endsWith('?') && !NOT_YET.test(line.slice(0, match.index + match[0].length));
      });

  /** The same, in a message shown over the page. A résumé being received isn't the Application being received. */
  const inDialogs = () =>
    [...document.querySelectorAll('[role=dialog], [role=alertdialog], dialog[open]')]
      .filter(visible)
      .flatMap((dialog) => confirmations(/** @type {HTMLElement} */ (dialog).innerText))
      .filter((line) => /\bappl(y|ying|ied|ication)\b/i.test(line));

  const shownErrors = () =>
    [...document.querySelectorAll('[role=alert], [role=status], [class*=error i], [class*=invalid i], [id*=error i]')]
      .filter((element) => visible(element) && !element.querySelector('input, select, textarea, button'))
      .map((element) => clean(/** @type {HTMLElement} */ (element).innerText))
      .filter((message) => message && message.length < 300);

  const REFUSALS = [
    /(\b(is|was|are|were|has|have) not|n['’]t)( been)? (answered|completed?|filled|selected|provided|entered)\b/i,
    /\bunanswered (required )?(question|field)s?\b/i,
    /\b(question|field|answer|section)s?\b.{0,40}\b(is|are) (required|missing|blank|empty|incomplete)\b/i,
  ];

  /** Lines saying an answer is still missing, however the page marks them up. The site can't have taken the Application then. */
  const refusals = () =>
    [...new Set(seenText().split(/\n+/).map(clean).filter((line) => line.length < 300 && REFUSALS.some((words) => words.test(line))))];

  /** Which step of the Application this is, if the page says so just once. */
  const stepNow = () => {
    const steps = [...seenText().matchAll(/\bstep\s+(\d+)\s*(?:of|\/)\s*(\d+)/gi)].map(([, now]) => Number(now));
    return new Set(steps).size === 1 ? steps[0] : undefined;
  };

  /** Every question or upload read() found, whichever script found it. */
  const items = () => [...form.questions(), ...form.sections.uploads()];

  /** Whether there are questions inside an element that holds a whole form, where questions() doesn't look. */
  const asksInside = () =>
    form.scan().some((/** @type {any} */ { element }) => {
      const root = element.getRootNode();
      return root instanceof ShadowRoot && !root.host.closest(PAGE_CHROME) && !SEARCHES.test(root.host.localName.replace(/-/g, ' '));
    });

  const loadedAt = performance.timeOrigin;

  /** One entry per frame, taken out again before the Bot sees the form. */
  form.sections.application = () => [
    {
      id: 'frame',
      pageHeading: clean([...document.querySelectorAll('h1,[role=heading][aria-level="1"]')].find(visible)?.textContent).slice(0, 180),
      applicationHeading: [...document.querySelectorAll('h1,h2,[role=heading]')].filter(visible)
        .map((heading) => clean(heading.textContent)).find((name) =>
          /^(?:my information|my experience|application questions|voluntary disclosures|self identify)$/i.test(name)),
      jobCountry: jobCountry(),
      isApplication: questions().length > 0 || isReview() || asksInside(),
      confirmations: confirmations(),
      dialogs: inDialogs(),
      refusals: refusals(),
      step: stepNow(),
      address: location.href,
      resumeReview: [...document.querySelectorAll('[role=dialog], [role=alertdialog], dialog[open], .modal')].filter(visible)
        .map((node) => clean(/** @type {HTMLElement} */ (node).innerText)).find((text) => /review the res[uú]m[eé] information that was extracted/i.test(text))?.slice(0, 500),
      problem: seenText().split(/\n+/).map(clean).find((line) =>
        /^(?:(?:this|the) (?:job|position|posting|job posting) (?:is no longer available|has (?:closed|expired|been filled))|the page you are looking for (?:doesn['’]t|does not) exist|(?:error )?403(?:\s*[:–-]?\s*forbidden)?|access denied|(?:error )?503(?:\s*[:–-]?\s*service unavailable)?|service unavailable|we(?:['’]re| are) currently experiencing technical difficulties)[.!]?$/i.test(line)),
      isBroken: !clean(seenText()) || /\b(error|went wrong|not found|expired|unavailable|sorry|denied)\b/i.test(`${document.title} ${clean(document.querySelector('h1')?.textContent)}`),
    },
  ];

  /** The dialog in front of the page, with its buttons, since it can keep the ones behind it from working. */
  const openDialog = () => {
    const dialog = [...document.querySelectorAll('[role=dialog], [role=alertdialog], dialog[open]')].filter(visible).at(-1);
    if (!dialog) return undefined;
    const heading = dialog.querySelector('h1, h2, h3, h4, [role=heading]');
    return {
      title: (clean(heading?.textContent) || clean(dialog.getAttribute('aria-label'))).slice(0, 200),
      buttons: [...dialog.querySelectorAll('button, a, input, [role=button]')].map((element) => idOf(element)),
    };
  };

  /** What can change after a press. */
  form.look = () => {
    const found = items();
    const application = form.sections.application()[0];
    const failure = seenText().match(/^(?:something went wrong|an unexpected error (?:has )?occurred|submission failed)[.!]?(?: please try again(?: later)?[.!]?)?$/im)?.[0];
    return {
      ...application,
      loadedAt,
      questions: found.map((item) => `${item.id} ${item.label}`),
      errors: found.filter((item) => item.error).map((item) => `${item.label}: ${item.error}`),
      messages: [...new Set([...application.refusals, ...shownErrors(), ...(failure ? [failure] : [])])],
      blank: found.filter(isBlankAnswer).map((item) => item.id),
      empty: found.filter(isMissing).map((item) => item.id),
      wantsCode: found.filter((item) => /\b(verification|security|confirmation|one[- ]time)\b.*\bcode\b/i.test(item.label ?? '') && !item.value).map((item) => item.id).concat(form.emptyCodes?.() ?? []),
      sending: isSending(),
      refused: refusal.isCertain,
      menu: [...document.querySelectorAll('[role=menuitem]')].filter(visible).map((option) => clean(/** @type {HTMLElement} */ (option).innerText)),
      busy: [...document.querySelectorAll('[aria-busy=true], [class*=spinner i], [class*=loading i]')].some(visible),
      dialog: openDialog(),
      headings: [...document.querySelectorAll('h1, h2, h3, [role=dialog], dialog[open]')].filter(visible).map((heading) => clean(heading.textContent).slice(0, 200)),
    };
  };

  // Before submitting

  const isBlank = (/** @type {any} */ value) => value === null || value === '' || (Array.isArray(value) && !value.length);

  const isBlankAnswer = (/** @type {any} */ item) => item.value === false || isBlank(item.value);

  /** An undefined value means Form couldn't tell, which isn't the same as empty. @param {any} item */
  function isMissing(item) {
    if (!item.required) return false;
    if (item.type === 'checkbox' && item.value === false) return true;
    return isBlank('file' in item ? item.file : item.value);
  }

  /** What would stop this button from submitting. @param {string} id */
  form.problems = (id) => {
    const button = elementOf(id);
    const own = button && ownerForm(button);
    const belongs = (/** @type {Element | undefined} */ element) => !own || !element || !ownerForm(element) || ownerForm(element) === own;
    const found = items();
    /** @type {{id?: string, label: string, message: string}[]} */
    const problems = found
      .filter((item) => isMissing(item) && belongs(elementOf(item.id)))
      .map(({ id: item, label }) => ({ id: item, label, message: 'This is required and still empty.' }));
    // Chrome refuses to send a form that breaks its own rules, and only shows a bubble.
    if (own && button && sendsForm(button) && !own.noValidate && !(/** @type {any} */ (button).formNoValidate)) {
      for (const control of /** @type {any} */ (own.elements)) {
        if (!control.willValidate || control.validity.valid) continue;
        const alike = [...(/** @type {any} */ (own.elements))].filter((other) => control.name && other.name === control.name);
        // Greenhouse marks every box in a group as required, but takes any one of them. Boxes that only share a name are separate.
        if (control.type === 'checkbox' && control.name.endsWith('[]') && alike.length > 1 && alike.some((other) => other.checked)) continue;
        const item = found.find(({ id: other }) => {
          const element = /** @type {any} */ (elementOf(other));
          return element && (element === control || element.contains(control) || (['radio', 'checkbox'].includes(control.type) && control.name && element.name === control.name));
        });
        if (item && problems.some((problem) => problem.id === item.id)) continue;
        problems.push({ id: item?.id, label: item?.label ?? nameOf(control), message: control.validationMessage });
      }
    }
    return problems;
  };

  /** Where a Workday job's Apply button leads once "Apply Manually" is chosen in its popup. */
  form.applyAddress = (/** @type {string} */ id) => {
    const clicked = elementOf(id);
    if (clicked && /^apply now$/i.test(clean(clicked.textContent)) &&
        /\/CandidateExperience\/|\/sites\/[^/]+\/job\/[^/]+\/?$/i.test(location.pathname) &&
        /\/job\/[^/]+\/?$/i.test(location.pathname) && !questions().length &&
        ![...document.querySelectorAll('dialog[open], [role=dialog], [aria-modal=true]')].some(visible)) {
      return location.origin + location.pathname.replace(/\/$/, '') + '/apply/email';
    }
    // PageUp sometimes cancels the anchor's navigation without opening its popup.
    if (clicked instanceof HTMLAnchorElement && /^apply now$/i.test(clean(clicked.textContent)) &&
        location.hostname.endsWith('.pageuppeople.com') && clicked.hostname.endsWith('.pageuppeople.com') &&
        clicked.protocol === 'https:' && /^\/apply\/\d+\/gateway\/default\.aspx$/i.test(clicked.pathname) &&
        new URL(clicked.href).searchParams.get('c') === 'apply') return clicked.href;
    const link = document.querySelector('a[data-automation-id="adventureButton"][href]');
    if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin || !/\/job\/.+\/apply$/.test(link.pathname)) return null;
    return `${link.origin}${link.pathname}/applyManually`;
  };

  /** How likely a button is to be the one that submits. @param {string} id */
  form.rank = (id) => {
    const element = elementOf(id);
    if (!element) return -1;
    const { kind, sends, link } = describe(element);
    const own = ownerForm(element);
    const asked = questions();
    const beside = own && (!asked.length || asked.some((control) => own.contains(control)));
    const maybeFinal = ['unknown', 'next', 'start'].includes(kind) && namesOf(element).some((name) => /\b(next|continue|proceed|review)\b/i.test(name));
    return (kind === 'submit' ? 4 : kind === 'finish' || maybeFinal ? 2 : 0) + (sends ? 2 : 0) + (beside ? 1 : 0) - (link ? 8 : 0);
  };

  // Pressing

  /** What the page may not do at the moment. Filling and small presses must never submit. */
  const held = { until: 0, mayMove: false };
  const isHeld = () => Date.now() < held.until;

  addEventListener('submit', (event) => {
    if (!isHeld()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  // form.submit() sends no submit event, but it does start a navigation.
  /** @type {any} */ (globalThis).navigation?.addEventListener('navigate', (/** @type {any} */ event) => {
    if (!isHeld() || !event.cancelable || event.hashChange || event.destination.sameDocument) return;
    if (!held.mayMove || event.formData) event.preventDefault();
  });

  /**
   * Runs something while the page can't send a form, and for a moment after.
   * @template T @param {() => Promise<T> | T} run @param {boolean} [mayMove] whether the page may still go elsewhere @returns {Promise<T>}
   */
  const withoutSubmitting = async (run, mayMove = false) => {
    Object.assign(held, { until: Infinity, mayMove });
    try {
      return await run();
    } finally {
      held.until = Date.now() + 300;
      form.stir();
    }
  };

  const click = (/** @type {HTMLElement} */ outer) => {
    outer.scrollIntoView({ block: 'center' });
    const element = /** @type {HTMLElement} */ (buttonIn(outer) ?? outer);
    const options = { bubbles: true, cancelable: true, composed: true, button: 0 };
    element.dispatchEvent(new PointerEvent('pointerdown', { ...options, pointerId: 1, isPrimary: true }));
    element.dispatchEvent(new MouseEvent('mousedown', options));
    element.focus();
    element.dispatchEvent(new PointerEvent('pointerup', { ...options, pointerId: 1, isPrimary: true }));
    element.dispatchEvent(new MouseEvent('mouseup', options));
    // Chrome blocks new tabs that no person asked for, so the link opens in this one.
    if (element instanceof HTMLAnchorElement && element.target && element.target !== '_self') element.target = '_self';
    element.click();
  };

  /**
   * How long a page has to stay still after Chrome refused to send its form. It may have asked a server
   * for something as well, which nothing shows until the reply comes, so this outlasts a slow reply.
   */
  const STILL_MS = 3000;
  /** Whether Chrome's own check stopped the last press, and the page has done nothing since. */
  let refusal = { isCertain: false };

  /**
   * Presses Next, and notes in `refusal` if Chrome then refuses to send the form because of a missing or
   * wrong answer. It only shows a bubble, which isn't part of the page, so nothing else says so.
   * Anything out of the ordinary leaves it unnoted, and Form waits for the next page as usual.
   * @param {HTMLElement} outer
   */
  const clickNext = (outer) => {
    const own = ownerForm(outer);
    const isChecked = () => Boolean(own?.isConnected && !own.noValidate && !(/** @type {any} */ (outer).formNoValidate) && own.matches(':invalid'));
    if (!sendsForm(outer) || !isChecked()) return click(outer);

    const now = refusal;
    let isStill = true;
    /** @type {Event | undefined} */
    let clicked;
    /** @type {Event[]} */
    const refused = [];
    const noteMore = () => void (isStill = false);
    const whileClicking = new AbortController();
    const after = new AbortController();
    addEventListener('click', (event) => {
      if (event.target === outer) clicked ??= event;
    }, { capture: true, signal: whileClicking.signal });
    addEventListener('invalid', (/** @type {any} */ event) => {
      if (event.target.form !== own) return;
      // Chrome checks the form once the click has been to every listener. Any earlier, the page is asking.
      if (event.isTrusted && clicked?.eventPhase === Event.NONE) refused.push(event);
      else noteMore();
    }, { capture: true, signal: whileClicking.signal });
    addEventListener('submit', noteMore, { capture: true, signal: after.signal });
    /** @type {any} */ (globalThis).navigation?.addEventListener('navigate', noteMore, { signal: after.signal });
    const changes = new MutationObserver(noteMore);
    changes.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
    // Pictures and beacons are how sites count clicks. No page waits for them.
    const isReply = (/** @type {any} */ entry) => !['img', 'beacon'].includes(entry.initiatorType);
    const replies = new PerformanceObserver((list) => {
      if (list.getEntries().some(isReply)) noteMore();
    });
    replies.observe({ type: 'resource' });
    const stop = () => {
      after.abort();
      changes.disconnect();
      replies.disconnect();
    };

    click(outer);
    whileClicking.abort();
    // A page that cancels the bubble shows an error of its own instead. A question nobody can see isn't one to answer.
    if (!refused.some(({ target }) => visible(/** @type {Element} */ (target))) || refused.some((event) => event.defaultPrevented)) return stop();
    void sleep(STILL_MS).catch(noteMore).then(() => {
      if (changes.takeRecords().length || replies.takeRecords().some(isReply)) noteMore();
      now.isCertain = isStill && isChecked();
      stop();
    });
  };

  /** The button Form last pressed, which can show that the page is still sending. @type {HTMLElement | undefined} */
  let pressed;
  const isSending = () =>
    Boolean(pressed?.isConnected && (pressed.matches(':disabled, [aria-disabled=true], [aria-busy=true]') || /\b(sending|submitting|processing|loading|saving|please wait)\b/i.test(pressed.innerText)));

  // Next can remove the questions before a late draft replaces their answers.
  // Only trust an explicit saving message in the button's own form.
  const savingDraft = (/** @type {HTMLElement} */ button) => {
    const owner = button.closest('form, [role=form]');
    return owner && [...owner.querySelectorAll('[role=status], [aria-live=polite], [aria-live=assertive]')].some((node) =>
      node instanceof HTMLElement && visible(node) && /^saving( (your )?(draft|application|progress|changes|answers))?[.…]*$/i.test(clean(node.innerText)));
  };

  // A late draft can clear the previous step after Next has removed its controls.
  // Keep neither the answers nor a strong reference to the old form.
  /** @typedef {HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement} Control */
  /** @type {Map<string, {label: string, controls: WeakRef<Control>[]}>} */
  const previous = new Map();
  /** @param {Control} control */
  const answered = (control) => control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type)
    ? control.checked : control.value !== '';

  /** @param {string[]} filled @param {boolean} next */
  function checkAnswers(filled, next) {
    const noted = new Set(filled);
    const questions = form.questions();
    const emptied = questions.filter((/** @type {any} */ item) => noted.has(item.id) && isBlankAnswer(item));
    if (emptied.length) return emptied.map((/** @type {any} */ item) => item.label);

    if (!next && !previous.size) return;

    // A replacement on the current step takes precedence over an old, detached box.
    const current = new Set(questions.map((/** @type {any} */ item) => item.id));
    for (const id of current) previous.delete(id);
    const earlier = [];
    for (const [id, { label, controls }] of previous) {
      if (!noted.has(id)) previous.delete(id);
      else if (controls.some((ref) => {
        const node = ref.deref();
        return node && !node.isConnected && !answered(node);
      })) earlier.push(label);
    }
    if (earlier.length) return { earlier };

    if (next) {
      // Share the scan that questions() just used, including its exclusions for login fields.
      for (const { id, label, controls } of form.scan()) {
        if (!noted.has(id) || !current.has(id)) continue;
        const held = [];
        for (const node of controls) {
          if ((node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement) && answered(node)) {
            held.push(new WeakRef(node));
          }
        }
        if (held.length) previous.set(id, { label, controls: held });
      }
    }
  }

  /**
   * Presses a button, as long as it's still what the command read.
   * @param {string} id @param {{label: string, kind: string, maySend: boolean, accepted?: string, filled?: string[]}} expected
   * `accepted` is the notice beside the button, once the Applicant has agreed to it
   */
  form.press = async (id, { label, kind, maySend, accepted, filled }) => {
    const element = /** @type {HTMLElement | undefined} */ (elementOf(id));
    if (!element || !visible(element) || isCovered(element)) return 'changed';
    const now = describe(element);
    const isSame = now.kind === kind || kind === 'submit' || kind === 'unknown' || (kind === 'start' && now.kind === 'apply') || (kind === 'other' && now.kind === 'unknown');
    if (now.implicitConsent && !(now.onSubmit && kind === 'start') && now.description !== accepted) return 'changed';
    if (now.label !== label || !isSame) return 'changed';
    if (now.disabled) return 'disabled';
    if (now.verifies) await form.settleCodes();
    // The worker may have waited for storage since it last looked. Don't yield between this check and the first pointer event.
    if (filled?.length) {
      if (savingDraft(element)) return 'saving';
      const problem = form.looking(() => checkAnswers(filled, kind === 'next'));
      if (problem) return problem;
    }
    pressed = element;
    refusal = { isCertain: false };
    if (maySend) {
      held.until = 0;
      if (kind === 'next') clickNext(element);
      else click(element);
      form.stir();
    } else await withoutSubmitting(() => click(element), true);
    return 'pressed';
  };

  // Filling must never submit: an Enter key or a page that sends itself would skip Auto-submit.
  const { fill, attachFile } = form;
  form.fill = async (/** @type {string} */ id, /** @type {any} */ value) => {
    const element = elementOf(id);
    if (element && (element.matches(BUTTONS) || buttonIn(element))) {
      const isField = form.questions().some((/** @type {any} */ field) => field.id === id);
      if (!isField || ['submit', 'apply', 'finish'].includes(describe(element).kind)) {
        return { status: 'not_understood', message: "That's a button, not a question. Use press_button or submit_application." };
      }
    }
    return withoutSubmitting(() => fill(id, value));
  };
  const search = form.search;
  form.search = (/** @type {any[]} */ ...args) => withoutSubmitting(() => search(...args));
  form.attachFile = (/** @type {any[]} */ ...args) => withoutSubmitting(() => attachFile(...args));
})();
