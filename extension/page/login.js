/**
 * Finds sign-in forms, sign-up forms and boxes for emailed codes, and works them.
 * A password's value is written here but never read into anything that leaves the page.
 */
(() => {
  const form = globalThis.__form;
  if (form.sections.login) return;
  const { clean, visible, shown, layerOver, isCovered, buttonIn, buttonsWithin, buttonText, idOf, elementOf, sleep } = form;

  const SIGN_UP = /\b(create|make|open|set up)\b.{0,20}\b(account|profile|login)\b|\bsign[- ]?up\b|\bregist(er|ration)\b|\bjoin\b/i;
  const SIGN_IN = /\b(sign|log)[- ]?in\b/i;
  /** Buttons that lead to somebody else's login. */
  const OTHER_WAY = /\b(google|apple|linkedin|facebook|microsoft|github|indeed|sso|single sign|passkey)\b/i;
  const VAGUE = /^(continue|next|submit|go|enter|proceed|verify|confirm)\b/i;
  const APPLYING = /\b(apply|application)\b/i;
  /** Headings on the steps of an application. */
  const STEP = /\b(my|your|personal|contact|basic|candidate|applicant) (information|info)\b|\b(my|personal|contact|candidate|applicant) details\b|\b(my|work|professional) experience\b|\b(application|screening|additional) questions\b|\bvoluntary disclosures?\b|\bself[- ]identif/i;
  /** Fields that sit beside a login or a list of jobs, and don't ask the Applicant anything. */
  const ASIDE = /\b(search|keywords?|filter|sort|language|locale)\b|^(all |any |select |by )*(departments?|locations?|teams?|offices?|categor(y|ies)|job types?|countr(y|ies))\b/i;
  const PAGE_CHROME = 'header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"], [role="search"]';
  const CODE = /\b(verification|security|confirmation|authentication|one[- ]?time|log[- ]?in|sign[- ]?in|access|e-?mailed|\d[- ]digit) ?(code|pin|passcode)\b|\bpasscode\b|\botp\b|\benter (the|your) code\b|^\W*code\W*$/i;
  const OTHER_CODE = /\b(zip|postal|country|area|promo|referral|discount|coupon|currency|invite)\b/i;
  /** Boxes a sign-up can't go ahead without, and ones it can. */
  const CONSENT = /\b(consent|agree|accept|acknowledge|terms|privacy|confirm (?:my |your )?account creation)\b/i;
  const MARKETING = /\b(optional|receive|contact(ed)?|updates|communications?|(other|further|more) (jobs|roles|positions|openings|opportunities)|marketing|newsletters?|promotion(s|al)?|offers|alerts?|talent (pool|community|network)|sms|text messages?|future (job openings|jobs|roles|positions|openings|opportunities))\b/i;
  /** Asks for the email that confirms a new account once more. A code isn't one. */
  const RESEND = /^(?!.*\bcodes?\b).*(?:\bre-?send\b|\bsend\b.{0,30}\bagain\b|\bsend (?:me )?(?:another|a new)\b)(?:.{0,40}\b(?:verification|activation|confirmation|account|link|e-?mail)\b|$)/i;
  const RESEND_CODE = /^(?:re-?send(?: (?:it|the|my|a|new|verification|security|one[- ]time))*(?: (?:code|passcode|otp))?|(?:send|get|request)(?: me)? (?:a )?(?:new|another)(?: one|(?: verification| security)? (?:code|passcode))?|send (?:it |(?:the )?code )?again)$/i;
  /** "Did not receive code? Resend code in 49 seconds." */
  const COUNTDOWN = /\b(?:re-?send|new code|send again)\b.{0,40}\b\d+(?::\d\d| ?s(?:ec(?:ond)?s?)?\b)/i;
  const FORGOT = /\bforg[oe]t(?:ten)?\b.{0,30}\bpassword\b|\breset (?:your |my )?password\b/i;
  const RESETTING = /\b(?:forg[oe]t(?:ten)?|reset|recover)\b.{0,40}\bpassword\b|\bpassword\b.{0,20}\b(?:reset|recovery)\b/i;
  const ASKS_RESET = /^(?:submit|send|continue|next|request|reset|recover|e-?mail|get|ok)\b/i;
  /** A page or a button for putting a new password on an account that's already there. */
  const NEW_PASSWORD = /\b(?:reset|change|update|set|choose|enter|create)(?: (?:a|my|your|the))?(?: new)? password\b|\bpassword reset\b/i;
  const RULE = /\bcharacters?\b|\b(upper|lower)[- ]?case\b|\bcapital\b|\bdigit|\bsymbol|\bspecial\b|\bpassword (must|should|needs)\b|\b(at least|at most) (one|\d)/i;
  const BUTTON = 'button, input[type="submit"], input[type="button"], [role="button"]';
  const LINK = `${BUTTON}, a, [role="link"], [role="tab"]`;

  const kindOf = (/** @type {string} */ text) => {
    if (/^new user$|^(?:don['’]t have an account\?\s*)?create one now\.?$|^don['’]t have an account yet\??$/i.test(text)) return 'create';
    const [up, into] = [SIGN_UP.test(text), SIGN_IN.test(text)];
    return up === into ? undefined : up ? 'create' : 'existing';
  };

  const wordsOn = (/** @type {any} */ element) =>
    clean(element.getAttribute('aria-label') || (element instanceof HTMLInputElement ? element.value : buttonText(element)));

  const labelOf = (/** @type {HTMLInputElement} */ input) =>
    clean([
      ...[...(input.labels ?? [])].map((label) => label.textContent),
      ...(input.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id ? document.getElementById(id)?.textContent : '')),
      input.getAttribute('aria-label'), input.placeholder,
    ].join(' '));

  /** Everything that says what a box is for, with codeNames and code_names split into words. */
  const aboutOf = (/** @type {HTMLInputElement} */ input) =>
    clean(`${labelOf(input)} ${`${input.name} ${input.id}`.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.-]+/g, ' ')}`);

  const inputs = (/** @type {ParentNode} */ within, /** @type {string[]} */ types) =>
    /** @type {HTMLInputElement[]} */ ([...within.querySelectorAll('input')].filter(
      (input) => types.includes(input.getAttribute('type')?.toLowerCase() ?? 'text') && visible(input),
    ));

  // Passwords

  /** Boxes that hold a password, even after the page's "show password" button turns one into plain text. */
  const secrets = new WeakSet();
  const isSecret = (/** @type {any} */ element) => {
    if (!(element instanceof HTMLInputElement)) return false;
    // Sites also put new-password on ordinary boxes to stop Chrome filling them in.
    const wasPassword = /\b(current|new)-password\b/.test(element.autocomplete) && /\b(password|passwd|pwd)\b/i.test(aboutOf(element));
    if (element.type === 'password' || wasPassword) secrets.add(element);
    return secrets.has(element);
  };
  const noticeSecrets = () => document.querySelectorAll('input').forEach(isSecret);

  // Codes

  /** Each code's boxes: one, or one for each character. @type {() => HTMLInputElement[][]} */
  const codeBoxes = form.onceWhileLooking(() => {
    const boxes = inputs(document, ['text', 'tel', 'number', 'password']);
    const singles = new Set(boxes.filter((box) => box.maxLength === 1 || /\b(digit|character)\b/i.test(labelOf(box))));
    const groups = new Map();
    for (const box of boxes) {
      if (singles.size < 4 || (!singles.has(box) && box.autocomplete !== 'one-time-code')) continue;
      for (let node = box.parentElement; node; node = node.parentElement) {
        if (!groups.has(node)) groups.set(node, []);
        groups.get(node).push(box);
      }
    }
    for (const [node, group] of [...groups].sort((a, b) => a[1].length - b[1].length)) {
      if (group.length < 4) continue;
      const near = node.closest('form, [role="dialog"], section') ?? node.parentElement ?? node;
      if (/\b(code|pin|otp|passcode)\b/i.test(clean(near.innerText) + group.map(aboutOf).join(' '))) return [group];
    }
    const codes = boxes
      .filter((box) => {
        if (box.disabled || box.closest('[hidden], [inert], [aria-hidden=true]') || !shown(box)) return false;
        // Some applications use one-time-code to turn off browser autofill on the phone input.
        if (/\b(?:phone|telephone|mobile) number\b/i.test(labelOf(box)) && !CODE.test(labelOf(box))) return false;
        if (box.autocomplete === 'one-time-code') return true;
        const about = aboutOf(box);
        // Some passcode pages render the prompt as a sibling, without a label association.
        const prompt = box.previousElementSibling;
        if (!labelOf(box) && !OTHER_CODE.test(about) && prompt && visible(prompt) &&
            /^(?:enter (?:your |the )?)?(?:passcode|verification code|one[- ]time code)\s*[:*]?$/i.test(clean(prompt.textContent))) return true;
        return !OTHER_CODE.test(about) && (CODE.test(labelOf(box)) || CODE.test(about));
      });
    if (!codes.length) codes.push(...labelledCodes());
    // No page asks for this many codes at once. Paradox gives each character a box, and nothing says so.
    return codes.length >= 4 && codes.length <= 10 ? [codes] : codes.map((box) => [box]);
  });

  /**
   * Boxes for a code that only the reading of the page's questions finds: ADP can keep one inside an
   * element of its own, or leave its dialog marked as hidden while it's still in front.
   * @returns {HTMLInputElement[]}
   */
  const labelledCodes = () => {
    const named = (/** @type {string} */ text) => CODE.test(text) && !OTHER_CODE.test(text);
    // Reading every question is slow, and few pages mention a code.
    if (!named(clean(document.body?.innerText).match(/[^.?!]{0,40}\b(?:code|pin|passcode|otp)\b/gi)?.find(named) ?? '') &&
        ![...document.querySelectorAll('[label], [aria-label]')].some((element) => named(`${element.getAttribute('label') ?? ''} ${element.getAttribute('aria-label') ?? ''}`))) return [];
    return form.scan().filter((/** @type {any} */ { kind, label }) => kind === 'text' && named(label)).map((/** @type {any} */ { element }) => form.boxOf(element))
      .filter((/** @type {any} */ box) => box instanceof HTMLInputElement && ['text', 'tel', 'number', 'password'].includes(box.type) && visible(box) && !box.disabled && !box.readOnly);
  };

  /** The element around a node, stepping out of a page's own kind of element. @param {Element} node @returns {Element | null} */
  const outer = (node) => {
    const root = node.getRootNode();
    return node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  };

  // Sign-in and sign-up forms

  const buttonsIn = (/** @type {Element} */ scope) =>
    /** @type {HTMLElement[]} */ (buttonsWithin(scope, BUTTON).filter((/** @type {any} */ button) => visible(button) && !OTHER_WAY.test(wordsOn(button))));

  /** The part of the page that holds a box and the button that goes with it. */
  const scopeOf = (/** @type {HTMLInputElement} */ input) => {
    let node = /** @type {Element} */ (input.form ?? outer(input) ?? input);
    const hasButton = () => buttonsIn(node).some((button) => kindOf(wordsOn(button)) || VAGUE.test(wordsOn(button)));
    for (let next = outer(node); !hasButton() && next && node !== document.body; next = outer(node)) node = next;
    return node;
  };

  const isSubmit = (/** @type {any} */ button) => (button.type ?? button.getAttribute('type')) === 'submit';

  /** Whether an unclear button such as "Continue" can only belong to a login, not to an application. */
  const isOnlyLogin = (/** @type {Element} */ scope, /** @type {Element[]} */ own) => {
    if (scope.querySelector('input[type="file"], textarea')) return false;
    const others = [...scope.querySelectorAll('input, select')].filter((other) => visible(other) && !own.includes(other) && !buttonsIn(scope).includes(/** @type {any} */ (other)));
    return others.length <= 4;
  };

  const isAfter = (/** @type {Element} */ element, /** @type {Element} */ other) =>
    Boolean(other.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);

  /** The questions on the page, besides passwords. Ticks are left out, since logins and cookie notices have them too. */
  const asked = () => {
    const seen = new Set();
    return /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll('input, select, textarea, [role="combobox"], button[aria-haspopup="listbox"]')]).filter((control) => {
      if (['hidden', 'submit', 'button', 'image', 'reset', 'checkbox', 'search'].includes(control.type) && !control.matches('button')) return false;
      if (control.closest(PAGE_CHROME) || isSecret(control) || !shown(control) || ASIDE.test(aboutOf(control))) return false;
      if (control.type !== 'radio') return true;
      return !seen.has(control.name) && seen.add(control.name);
    });
  };

  /** The heading a box comes under. A title or a heading further up may be left over from signing in. */
  const headingOver = (/** @type {Element} */ box) =>
    clean([...document.querySelectorAll('h1, h2, h3, h4, legend, [role="heading"]')].filter((heading) => visible(heading) && isAfter(box, heading)).at(-1)?.textContent);

  /** @typedef {{scope: Element, kind: 'create' | 'existing' | 'reset', emails: HTMLInputElement[], passwords: HTMLInputElement[]}} LoginForm */

  /** @type {() => LoginForm[]} */
  const logins = form.onceWhileLooking(() => {
    const codes = codeBoxes().flat();
    /** @type {Map<Element, HTMLInputElement[]>} */
    const scopes = new Map();
    for (const box of inputs(document, ['password', 'text'])) {
      if (!isSecret(box) || codes.includes(box) || !shown(box)) continue;
      const scope = scopeOf(box);
      scopes.set(scope, [...(scopes.get(scope) ?? []), box]);
    }
    const titles = [...document.querySelectorAll('h1, h2, h3, legend')].filter(visible).map((heading) => clean(heading.textContent));
    const headings = titles.join('. ');

    const emailsIn = (/** @type {Element} */ scope, /** @type {HTMLInputElement[]} */ passwords) => {
      const boxes = inputs(scope, ['text', 'email', 'tel', '']).filter((box) => !codes.includes(box) && !isSecret(box) && shown(box));
      const emails = boxes.filter((box) => box.type === 'email' || box.autocomplete === 'email' || /\be-?mail\b/i.test(aboutOf(box)));
      const names = boxes.filter((box) => box.autocomplete === 'username' || /\b(user ?name|log ?in|user ?id)\b/i.test(aboutOf(box)));
      if (emails.length) {
        const username = names.find((box) => /^user ?name[ .:*]*$/i.test(labelOf(box)) && !emails.includes(box));
        if (passwords.length === 2 && username && !username.value && !username.pattern && location.hostname.endsWith('.taleo.net')) return [...emails, username];
        return emails;
      }
      const before = boxes.filter((box) => passwords[0] && box.compareDocumentPosition(passwords[0]) & Node.DOCUMENT_POSITION_FOLLOWING);
      return names.length ? names : before.slice(-1);
    };

    /** @type {LoginForm[]} */
    const found = [];
    for (const [scope, passwords] of scopes) {
      // Three boxes means changing a password, not signing in.
      if (passwords.length > 2) continue;
      const buttons = buttonsIn(scope);
      const kinds = buttons.map((button) => kindOf(wordsOn(button)));
      const main = kinds[buttons.findIndex(isSubmit)];
      const isReset = passwords.length === 2 && !kinds.includes('create') && ![...titles, document.title].some((title) => kindOf(title) === 'create') &&
        ([...titles, document.title].some((title) => NEW_PASSWORD.test(title)) || buttons.some((button) => NEW_PASSWORD.test(wordsOn(button))));
      if (isReset) {
        const emails = emailsIn(scope, passwords).filter((box) => !box.value && !box.readOnly && !box.disabled && /\be-?mail\b/i.test(aboutOf(box)));
        found.push({ scope, kind: 'reset', emails, passwords });
        continue;
      }
      const kind =
        passwords.length === 2 ? 'create'
        : main ?? (kinds.includes('existing') ? 'existing' : kinds.includes('create') ? 'create' : undefined)
          ?? (passwords[0].autocomplete === 'new-password' ? 'create' : kindOf(headings) ?? 'existing');
      found.push({ scope, kind, emails: emailsIn(scope, passwords), passwords });
    }

    // Some sites ask for the email on its own first.
    if (!found.length && !codes.length && !resetBox()) {
      const place = `${headings}. ${document.title}. ${location.pathname.replace(/[/_]+/g, ' ')}`;
      const boxes = inputs(document, ['text', 'email', 'tel', '']);
      // "Sign in to apply" is a login. "Apply" is not, and nor is a page with other questions.
      const isApplying = titles.some((title) => APPLYING.test(title) && !kindOf(title)) || asked().some((control) => control !== boxes[0]);
      const adpEmail = /(?:^|\.)adp\.com$/i.test(location.hostname) && boxes.length === 1 &&
        /\b(?:email|e-mail)\b/i.test(aboutOf(boxes[0])) && !asked().some((control) => control !== boxes[0]) &&
        /\b(?:passcode|verification code|one.time code|sign in)\b/i.test(document.body.innerText);
      if (boxes.length === 1 && (!isApplying || adpEmail)) {
        const scope = scopeOf(boxes[0]);
        const [email] = emailsIn(scope, []);
        // A button above the box belongs to the page's header.
        const button = buttonsIn(scope).find((item) => isAfter(item, boxes[0]) && (kindOf(wordsOn(item)) || VAGUE.test(wordsOn(item))));
        const isLogin = button && (kindOf(wordsOn(button)) === 'existing' || ((SIGN_IN.test(place) || SIGN_UP.test(place)) && !STEP.test(headingOver(boxes[0]))));
        const isNewsletter = /\b(newsletter|alerts?|subscribe|notif)/i.test(/** @type {HTMLElement} */ (scope).innerText);
        if (email && (isLogin || (adpEmail && button && /^continue$/i.test(wordsOn(button)))) && !isNewsletter && isOnlyLogin(scope, [email])) {
          found.push({ scope, kind: kindOf(wordsOn(button)) ?? kindOf(headings) ?? 'existing', emails: [email], passwords: [] });
        }
      }
    }
    return found;
  });

  /** The box that asks where to send a password reset, on a page or in a dialog that asks for nothing else. */
  const resetBox = () => inputs(document, ['text', 'email', '']).find((box) => {
    if (!shown(box) || isSecret(box) || isCovered(box) || !(box.type === 'email' || /\b(?:e-?mail|user ?name|user ?id)\b/i.test(aboutOf(box)))) return false;
    const scope = resetScope(box);
    if (!scope || !isOnlyLogin(scope, [box]) || [...scope.querySelectorAll('input')].some((other) => isSecret(other) && visible(other))) return false;
    const dialog = box.closest('dialog, [role="dialog"], [role="alertdialog"]');
    const said = `${/** @type {HTMLElement} */ (dialog ?? scope).innerText} ${headingOver(box)} ${dialog ? '' : `${document.title} ${location.pathname.replace(/[/_-]+|(?<=[a-z])(?=[A-Z])/g, ' ')}`}`;
    return RESETTING.test(said);
  });
  const sendsReset = (/** @type {Element} */ scope) => buttonsIn(scope).find((button) => ASKS_RESET.test(wordsOn(button)) && !APPLYING.test(wordsOn(button)) && !kindOf(wordsOn(button)));
  /** The smallest part of the page with this box and a button that could send the reset. @param {HTMLInputElement} box */
  const resetScope = (box) => {
    let node = /** @type {Element | null} */ (box.form ?? box.parentElement);
    while (node && !sendsReset(node)) node = node === document.body ? null : node.parentElement;
    return node;
  };

  /** Buttons and links that help someone whose new account won't let them in. @param {'resend' | 'forgot'} which */
  const recoveryWay = (which) => {
    if (isPastLogin()) return undefined;
    return /** @type {HTMLElement | undefined} */ (buttonsWithin(document, LINK).find((/** @type {any} */ element) => {
      const words = wordsOn(element);
      return visible(element) && !isCovered(element) && words.length <= 60 && (which === 'resend' ? RESEND : FORGOT).test(words) && !APPLYING.test(words);
    }));
  };

  /** Whether the page is past any login and asking the Applicant things, whatever its title and header still say. */
  const continuingRegistration = () => (/\/AuthCode\/Register\/?$/i.test(location.pathname) || /\|\s*register$/i.test(document.title)) &&
    buttonsIn(document.body).some((button) => /^create (?:an? )?account$/i.test(wordsOn(button))) &&
    asked().length > 0;
  const registering = () => continuingRegistration() || [...document.querySelectorAll('h1,h2,[role=heading]')].some((node) =>
    shown(node) && /^(?:register|sign up|create (?:an? )?account)$/i.test(clean(node.textContent))) &&
    [...document.querySelectorAll('input[type=password],input[type=checkbox],[role=checkbox]')].some(shown);
  const isPastLogin = () => {
    if (registering()) return false;
    if (logins().length || codeBoxes().length) return false;
    const questions = asked();
    return questions.length > 1 || questions.some((control) => control.matches('textarea, input[type="file"]') || STEP.test(headingOver(control)));
  };

  /** The button for signing in by email, on a page that only offers ways to sign in. */
  const emailWay = () =>
    logins().length || codeBoxes().length || isPastLogin()
      ? undefined
      : /** @type {HTMLElement | undefined} */ ([...document.querySelectorAll(BUTTON)].find((button) => visible(button) && !isCovered(button) && /^(sign|log)[- ]?in (with|using) (your )?e-?mail\b/i.test(wordsOn(button))));

  const idFor = (/** @type {LoginForm} */ { scope }) => idOf(scope, 'login', String([...document.querySelectorAll('*')].indexOf(scope)));
  const codeId = (/** @type {HTMLInputElement[]} */ boxes) => idOf(outer(boxes[0]), 'emailed code');
  const loginOf = (/** @type {string} */ id) => {
    const scope = elementOf(id);
    return logins().find((login) => login.scope === scope);
  };

  /** The button that sends the form. Undefined if pressing it might send an application instead. */
  const buttonFor = (/** @type {LoginForm} */ { scope, kind, emails, passwords }) => {
    const buttons = buttonsIn(scope).sort((a, b) => Number(isSubmit(b)) - Number(isSubmit(a)));
    const onlyLogin = isOnlyLogin(scope, [...emails, ...passwords]);
    if (kind === 'reset') {
      const saves = onlyLogin ? buttons.find((button) => NEW_PASSWORD.test(wordsOn(button))) ?? buttons.find((button) => (VAGUE.test(wordsOn(button)) || /^(?:save|reset|change|update|ok|done)\b/i.test(wordsOn(button))) && !APPLYING.test(wordsOn(button))) : undefined;
      return saves && (layerOver(saves) ?? saves);
    }
    const button =
      buttons.find((button) => kindOf(wordsOn(button)) === kind && (onlyLogin || !APPLYING.test(wordsOn(button)))) ??
      buttons.find((button) => onlyLogin && VAGUE.test(wordsOn(button)) && !APPLYING.test(wordsOn(button)));
    return button && (layerOver(button) ?? button);
  };

  /** What the layer over this form's button says, if there is one. */
  const layerWords = (/** @type {LoginForm} */ login) => {
    const button = buttonFor(login);
    return button && layerOver(button) ? wordsOn(button) : undefined;
  };

  /** Workday's create-account gate can disable the button without an overlay. @param {LoginForm} login */
  const gatedAccount = (login) => login.kind === 'create' && (layerWords(login) !== undefined ||
    /(?:^|\.)myworkday(?:jobs|site)\.com$/i.test(location.hostname) ||
    Boolean(login.scope.querySelector('[data-automation-id="createAccountCheckbox"], [data-automation-id="createAccountCheckBox"]')));

  /** Required answers that aren't Form's to give, such as a name or agreeing to terms. */
  const missingFrom = (/** @type {LoginForm} */ login) => {
    const { scope, emails } = login;
    const fields = form.questions();
    const isEmpty = (/** @type {any} */ value) => !value || (Array.isArray(value) && !value.length);
    // Workday doesn't mark its consent box as required, and only complains after the press.
    const asksConsent = gatedAccount(login);
    const missing = fields.filter((/** @type {any} */ { id, type, label, required, value }) => {
      const element = elementOf(id);
      const isConsent = asksConsent && type === 'checkbox' && CONSENT.test(label) && !MARKETING.test(label);
      return (required || isConsent) && isEmpty(value) && element && scope.contains(element) && !emails.includes(element);
    });
    const known = fields.map((/** @type {any} */ { id }) => elementOf(id));
    for (const box of /** @type {NodeListOf<HTMLInputElement>} */ (scope.querySelectorAll('input[type="checkbox"]'))) {
      const seen = visible(box) || [...(box.labels ?? [])].some(visible);
      if (box.required && !box.checked && seen && !known.includes(box)) missing.push({ id: idOf(box), label: labelOf(box) });
    }
    return missing.map((/** @type {any} */ { id, label }) => ({ id, label }));
  };

  /** The site's rules for a new password, in its own words. */
  const rulesFor = (/** @type {LoginForm} */ { scope, passwords }) => {
    const described = passwords.flatMap((box) => (box.getAttribute('aria-describedby') ?? '').split(/\s+/)).map((id) => (id ? document.getElementById(id)?.textContent : ''));
    const around = /** @type {HTMLElement} */ (scope).innerText.split('\n').filter((line) => RULE.test(line));
    return [...new Set([...described, ...around].map(clean).filter(Boolean))].join('\n').slice(0, 600);
  };

  const COMPLAINT = '[role="alert"], [aria-live]:not([aria-live="off"]), [class*="error" i], [class*="invalid" i], [id*="error" i], [data-automation-id*="error" i]';

  /** What a page says and which logins it shows. */
  form.lookForLogin = () => {
    noticeSecrets();
    const complaints = [...document.querySelectorAll(COMPLAINT)]
      .filter((element) => visible(element) && !element.querySelector('input'))
      .map((element) => clean(element.textContent).slice(0, 300));
    const lines = (document.body?.innerText ?? '').split('\n').slice(0, 2000).map((line) => clean(line).slice(0, 300));
    const found = [];
    for (const login of logins()) {
      const { kind, passwords } = login;
      const limits = passwords.map((box) => box.maxLength).filter((limit) => limit > 0);
      found.push({
        id: idFor(login), kind, asksPassword: passwords.length > 0, rules: rulesFor(login),
        limit: limits.length ? Math.min(...limits) : undefined,
        refused: passwords.some((box) => box.getAttribute('aria-invalid') === 'true' || (box.value !== '' && !box.validity.valid)),
        policy: form.noticeOn(buttonFor(login), 'sign_in').text,
        missing: missingFrom(login),
        layer: layerWords(login),
        filled: passwords.length > 0 && passwords.every((box) => box.value !== ''),
      });
    }
    return {
      logins: found,
      registering: registering(),
      registrationMissing: continuingRegistration() ? form.questions()
        .filter((/** @type {any} */ field) => field.required && (!field.value || (Array.isArray(field.value) && !field.value.length)))
        .map((/** @type {any} */ { id, label }) => ({ id, label })) : [],
      recovery: { resend: Boolean(recoveryWay('resend')), forgot: Boolean(recoveryWay('forgot')), asksEmail: Boolean(resetBox()) },
      choosing: Boolean(emailWay()),
      pastLogin: isPastLogin(),
      codes: codeBoxes().map((boxes) => ({ id: codeId(boxes), boxes: boxes.length })),
      lines: [...new Set(lines.filter(Boolean))],
      complaints: [...new Set(complaints.filter(Boolean))],
    };
  };

  /** Presses whatever switches the page to signing up, or back to signing in. */
  form.showLogin = (/** @type {'create' | 'existing'} */ kind) => {
    // Leaving a page that's being filled in would lose the answers.
    if (isPastLogin() || (!logins().length && document.querySelector('input[type="file"], textarea'))) return false;
    const way = kind === 'existing' ? emailWay() : undefined;
    if (way) {
      way.click();
      return true;
    }
    const main = logins().map(buttonFor);
    const links = /** @type {HTMLElement[]} */ (buttonsWithin(document, LINK).filter((/** @type {any} */ element) => {
      const words = wordsOn(element);
      return visible(element) && words.length <= 60 && kindOf(words) === kind && !OTHER_WAY.test(words) && !main.includes(/** @type {any} */ (element)) && !isCovered(element);
    }));
    // The one nearest the form belongs to it. The one in the page's header may lead elsewhere.
    let near = /** @type {Element | null | undefined} */ (logins()[0]?.scope);
    while (near && !links.some((element) => near?.contains(element))) near = near.parentElement;
    const link = links.find((element) => near?.contains(element)) ?? links[0];
    if (link) (buttonIn(link) ?? link).click();
    return Boolean(link);
  };

  form.typeEmail = async (/** @type {string} */ id, /** @type {string} */ email) => {
    const login = loginOf(id);
    if (!login) return false;
    for (const box of login.emails) if (box.value !== email) form.setText(box, email);
    await sleep(100);
    return true;
  };

  /** `origin` is checked again here, by the document that's about to get the password. */
  form.typePassword = async (/** @type {string} */ id, /** @type {string} */ origin, /** @type {string} */ password) => {
    const login = self.origin === origin && location.origin === origin ? loginOf(id) : undefined;
    if (!login?.passwords.length) return 'gone';
    for (const box of login.passwords) {
      secrets.add(box);
      form.setText(box, password);
    }
    await sleep(100);
    return login.passwords.every((box) => box.value === password) ? 'typed' : 'refused';
  };

  const isOff = (/** @type {any} */ button) => [button, buttonIn(button)].some((part) => part?.matches(':disabled, [disabled], [aria-disabled="true"]'));

  /** `accepted` is a notice the Applicant has agreed to. Any other stops the press. */
  const pressWhenReady = async (/** @type {() => HTMLElement | undefined} */ find, accepted = '') => {
    for (let waited = 0; waited < 2000; waited += 100) {
      const button = find();
      if (!button) return 'no_button';
      const policy = form.noticeOn(button, 'sign_in').text;
      if (policy && policy !== accepted) return 'privacy';
      if (!isOff(button)) {
        (buttonIn(button) ?? button).click();
        return 'pressed';
      }
      await sleep(100);
    }
    return 'disabled';
  };

  form.pressLogin = (/** @type {string} */ id, accepted = '') =>
    pressWhenReady(() => {
      const login = loginOf(id);
      return login && buttonFor(login);
    }, accepted);

  /** @param {'resend' | 'forgot'} which */
  form.pressRecovery = (which) => pressWhenReady(() => recoveryWay(which));

  /** Asks for a password reset email. `origin` is checked again here, like a password's. @param {string} origin @param {string} email */
  form.sendReset = async (origin, email) => {
    const box = location.origin === origin ? resetBox() : undefined;
    if (!box) return 'gone';
    form.setText(box, email);
    await sleep(100);
    return pressWhenReady(() => {
      const now = resetBox();
      const button = now && now.value === email ? sendsReset(/** @type {Element} */ (resetScope(now))) : undefined;
      return button && (layerOver(button) ?? button);
    });
  };

  const codeOf = (/** @type {string} */ id) => codeBoxes().find((boxes) => codeId(boxes) === id);

  form.typeCode = async (/** @type {string} */ id, /** @type {string} */ typed) => {
    let boxes = codeOf(id);
    if (!boxes) return { status: 'gone' };
    const bare = typed.replace(/[\s-]+/g, '');
    const [first] = boxes;
    const count = boxes.length;
    const isSplit = count > 1;
    const code = isSplit || first.maxLength === bare.length || /^[\d\s-]+$/.test(typed) ? bare : typed.trim();
    const room = isSplit ? count : first.maxLength;
    if (isSplit ? code.length !== room : room > 0 && code.length > room) return { status: 'wrong_length', room };

    const held = () => codeOf(id)?.map((box) => box.value).join('');
    /** The page moves on by itself once some codes are complete. */
    const isDone = () => held() === undefined || held() === code;

    // Pasting comes first, because some boxes take nothing else.
    first.focus();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', code);
    first.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, composed: true, clipboardData }));
    await sleep(150);

    if (!isDone()) {
      for (let index = 0; index < count; index++) {
        // The page may have redrawn the boxes after the last character.
        boxes = codeOf(id);
        const box = boxes?.[index];
        if (!box) break;
        const text = isSplit ? code[index] : code;
        if (box.value === text) continue;
        form.setText(box, text);
        await sleep(40);
      }
      await sleep(150);
    }
    if (isDone()) await leaveCode(id);
    return { status: isDone() ? 'typed' : 'refused' };
  };

  /**
   * Leaves a code's box the way a person does on the way to "Verify". ADP turns the button on while
   * the code is typed, but only takes the code itself once its box is left, and ignores the press until then.
   * @param {string} id @param {boolean} [again] whether to put the code in once more, for a page that missed it
   */
  const leaveCode = async (id, again = false) => {
    const boxes = codeOf(id);
    if (boxes?.length !== 1 || !boxes[0].value) return;
    const [box] = boxes;
    const code = box.value;
    if (again) {
      form.focus(box);
      form.type(box, '');
      await sleep(80);
      form.type(box, code);
      await sleep(80);
    } else form.focus(box);
    form.blur(codeOf(id)?.[0] ?? box);
    // Chrome lets a page in a background tab run its timers only once a second.
    await sleep(1200);
  };

  form.codeBoxes = codeBoxes;

  /** `beforeSending` is false once the application may have been submitted: then a button beside the code could send it. */
  form.pressCode = async (/** @type {string} */ id, beforeSending = false, again = false) => {
    if (again) await leaveCode(id, true);
    return pressWhenReady(() => {
      const boxes = codeOf(id);
      if (!boxes) return undefined;
      const scope = scopeOf(boxes[0]);
      // A code among the application's own questions still has its own "Verify".
      const verify = () => beforeSending ? buttonsIn(document.body).find((button) => form.verifiesCode(button)) : undefined;
      if (!isOnlyLogin(scope, boxes)) return verify();
      return buttonsIn(scope).find((button) => /^(verify|confirm|continue|next|submit|activate|validate|(sign|log) ?in)\b/i.test(wordsOn(button)) && !APPLYING.test(wordsOn(button))) ?? verify();
    });
  };

  /** Presses the button that sends a new code, or says that the page isn't offering it yet. */
  form.resendCode = () => {
    if (!codeBoxes().length) return 'no_code';
    const button = /** @type {HTMLElement | undefined} */ (buttonsWithin(document, LINK).find((/** @type {any} */ element) => visible(element) && RESEND_CODE.test(wordsOn(element))));
    if (button && !isOff(button)) {
      (buttonIn(button) ?? button).click();
      return 'pressed';
    }
    return button || COUNTDOWN.test(clean(document.body.innerText)) ? 'waiting' : 'no_button';
  };

  /** Before "Verify" is pressed by itself, the code beside it has to be taken by the page first. */
  form.settleCodes = async () => {
    for (const boxes of codeBoxes()) await leaveCode(codeId(boxes));
  };

  // What the Bot sees

  form.sections.login = () => {
    noticeSecrets();
    const way = emailWay();
    return [
      ...(way ? [{ id: idOf(way), kind: 'existing' }] : []),
      ...logins().map((login) => ({ id: idFor(login), kind: login.kind, email: login.emails[0]?.value || undefined })),
      ...codeBoxes().map((boxes) => ({ id: codeId(boxes), kind: 'code', boxes: boxes.length })),
    ];
  };

  /** Codes the page still wants. With a box for each character, they aren't among the questions. */
  form.emptyCodes = () => codeBoxes().filter((boxes) => boxes.some((box) => !box.value)).map(codeId);

  const { questions } = form;
  form.questions = () => form.looking(() => {
    noticeSecrets();
    const split = codeBoxes().filter((boxes) => boxes.length > 1).flat();
    const gated = logins().filter(gatedAccount);
    return questions().filter((/** @type {any} */ { id }) => {
      const element = elementOf(id);
      return !isSecret(element) && !split.includes(/** @type {any} */ (element));
    }).map((/** @type {any} */ field) => {
      if (field.type === 'checkbox' && CONSENT.test(field.label) && !MARKETING.test(field.label)
          && gated.some(({ scope }) => scope.contains(elementOf(field.id)))) return { ...field, required: true, accountConsent: true };
      return field;
    });
  });

  const fill = form.fill;
  form.fill = (/** @type {string} */ id, /** @type {any} */ value) => {
    noticeSecrets();
    return isSecret(elementOf(id)) ? { status: 'not_understood', message: 'This is a password box. Use sign_in instead.' } : fill(id, value);
  };
})();
