/**
 * Signing in, for the host. The host picks the login; this makes sure the password
 * only reaches the page it was picked for, then works out what the site made of it.
 */
import { employerOf } from '../shared/employers.js';
import { loginSite } from '../shared/login-site.js';
import { callPage, inTab } from '../shared/page.js';
import { FormError } from '../shared/peer.js';
import { requireTab, waitForLoad } from '../shared/tabs.js';

const LIMIT_MS = 20_000;
const pause = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {string | undefined} url @returns {string | null} */
function originOf(url) {
  if (!url || !URL.canParse(url)) return null;
  const { protocol, origin } = new URL(url);
  return protocol === 'https:' || protocol === 'http:' ? origin : null;
}

/** Where a frame is, according to Chrome rather than the page. @param {number} tab @param {number} frame */
const frameIn = (tab, frame) => chrome.webNavigation.getFrame({ tabId: tab, frameId: frame }).catch(() => null);

/** @typedef {{frame: number, document: string, id: string}} Spot */
/** @typedef {Spot & {origin: string | null, url: string, kind: 'create' | 'existing', asksPassword: boolean, employer?: string, rules: string, limit?: number, refused: boolean, filled: boolean, layer?: string, missing: {id: string, label: string}[]}} LoginForm */

/** What every frame shows. @param {number} tab */
async function look(tab) {
  const frames = await callPage(tab, 'lookForLogin');
  const { url } = await requireTab(tab);
  const employer = await employerOf(tab);
  /** @type {LoginForm[]} */
  const logins = [];
  for (const { frame, document, result } of frames) {
    if (!result.logins.length) continue;
    const place = await frameIn(tab, frame);
    if (place?.documentId !== document) continue;
    for (const login of result.logins) {
      const missing = login.missing.map((/** @type {any} */ field) => ({ ...field, id: `${frame}-${field.id}` }));
      logins.push({ ...login, missing, frame, document, url: place.url, origin: originOf(place.url), employer });
    }
  }
  return {
    origin: originOf(url),
    logins,
    choosing: frames.some(({ result }) => result.choosing),
    registrationMissing: frames.flatMap(({ frame, result }) => result.registrationMissing.map((/** @type {any} */ field) => ({ ...field, id: frame + '-' + field.id }))),
    registering: frames.some(({ result }) => result.registering),
    pastLogin: !frames.some(({ result }) => result.registering) && !logins.length && frames.some(({ result }) => result.pastLogin),
    codes: frames.flatMap(({ frame, document, result }) => result.codes.map((/** @type {any} */ code) => ({ ...code, frame, document }))),
    lines: frames.flatMap(({ result }) => /** @type {string[]} */ ([...result.complaints, ...result.lines])),
    complaints: frames.flatMap(({ result }) => /** @type {string[]} */ (result.complaints)),
  };
}

/** @typedef {Awaited<ReturnType<typeof look>>} Look */

/** @param {number} tab */
async function lookOnceSettled(tab) {
  await requireTab(tab);
  await waitForLoad(tab);
  await callPage(tab, 'settle');
  return look(tab);
}

// What sites say

const NOT = "(?:n['’]t|not|cannot|unable to)";
const words = (/** @type {string[]} */ ...patterns) => new RegExp(patterns.join('|'), 'i');
const WHO = '(?:password|credentials?|e-?mail|user ?name|log ?in|sign ?in|combination)';
const WRONG = `(?:incorrect|invalid|wrong|failed|${NOT} (?:valid|correct|match|recogni[sz]ed?))`;

const LOCKED = words('too many (?:failed |unsuccessful )?(?:attempts|tries|log ?ins|sign ?ins)', '\\baccount\\b.{0,30}\\b(?:locked|suspended|disabled)', '\\b(?:locked|blocked)\\b.{0,30}\\baccount');
const EXISTS = words('already (?:exists?|registered|in use|taken|associated|been (?:used|taken|registered))', 'already have an account (?:with|for|under|using)', '(?:e-?mail|user ?name)\\b.{0,40} (?:is|been) taken', '\\baccount\\b.{0,40}\\bexists\\b');
/** "Your account might be locked" is a guess the site adds to every wrong password. */
const MAYBE = /\b(might|may|could)\b.{0,20}\b(locked|suspended|disabled|blocked)/i;
const NO_ACCOUNT = words(`\\bno (?:account|user)\\b`, `${NOT} (?:find|have|locate)\\b.{0,30}\\b(?:account|user)`, `\\b(?:account|user|e-?mail)\\b.{0,30}(?:not found|n['’]t exist|not exist)`);
const REFUSED = words(`${WRONG}.{0,60}\\b${WHO}`, `\\b${WHO}\\b.{0,60}${WRONG}`);
const RULES = words("password\\b.{0,80}\\b(?:must|should|needs?|at least|at most|contain|include|too|characters|requirements?|cannot|can['’]t|not (?:meet|allowed|strong))", '(?:at least|at most|minimum|maximum|no more than|between)\\b.{0,20}\\bcharacters');
/** SAP says only that the password is invalid, beside rules that were there all along. */
const NOT_TAKEN = words('\\b(?:invalid|unacceptable) password\\b', '\\bpassword (?:is )?(?:invalid|not valid|not accepted)', '\\bvalid input\\b.{0,80}\\bpassword');
const EMAILED = words('\\b(?:check|open)\\b.{0,20}\\b(?:e-?mail|inbox)', '\\b(?:verify|confirm|activate)\\b.{0,20}\\b(?:e-?mail|account)', '\\b(?:verification|confirmation|activation) (?:link|e-?mail)', "\\bsent\\b.{0,40}\\b(?:link|e-?mail)");
/** "Check your email and password" is about a wrong password. */
const BOTH = /\b(e-?mail|user ?name)( address)?\s*(and|or|&|\/|and\/or)\s*(your )?password/i;
const isEmailed = (/** @type {string} */ line) => EMAILED.test(line) && !BOTH.test(line);
const BROKEN = words('something went wrong', 'server error', 'unexpected error', 'an error (?:has )?occurred', 'try again later', 'temporarily unavailable', 'page (?:was )?not found', 'access denied');
const BAD_CODE = words(`\\b(?:code|pin|passcode)\\b.{0,60}(?:${WRONG}|expired)`, `(?:${WRONG}|expired).{0,60}\\b(?:code|pin|passcode)\\b`);

/** What the site may be saying about a login. Once the application shows, its questions and advice aren't about that. @param {Look} now */
const about = (now) => (now.pastLogin ? now.complaints : now.lines);

/**
 * Works out what the site made of a login. Undefined means it hasn't answered yet.
 * @param {Look} before @param {Look} now @param {LoginForm} login
 */
function judge(before, now, login) {
  const fresh = about(now).filter((line) => !before.lines.includes(line));
  const says = (/** @type {RegExp} */ pattern) => fresh.some((line) => pattern.test(line));
  const same = now.logins.find((other) => other.kind === login.kind);

  if (fresh.some((line) => LOCKED.test(line) && !MAYBE.test(line))) return 'locked';
  if (now.codes.length && !before.codes.length) return 'code_needed';
  if (login.kind === 'create') {
    if (says(EXISTS)) return 'account_exists';
    if (same?.asksPassword && (says(RULES) || says(NOT_TAKEN) || (same.refused && !login.refused))) return 'password_rejected';
  } else {
    if (fresh.some(isEmailed)) return 'email_link';
    if (says(NO_ACCOUNT)) return 'no_account';
    if (says(REFUSED) || fresh.some((line) => EMAILED.test(line) && BOTH.test(line))) return 'wrong_password';
  }
  if (says(BROKEN)) return 'unclear';
  if (fresh.some(isEmailed) && !same) return 'email_link';
  if (same) return !login.asksPassword && same.asksPassword ? 'password_next' : undefined;
  if (now.logins.length || now.choosing) return login.kind === 'create' ? 'sign_in_next' : undefined;
  if (now.registering) return 'unclear';
  return now.lines.length ? 'signed_in' : undefined;
}

/**
 * Watches the page until `decide` recognises it. An answer that something is over
 * has to hold once the page has settled, since pages empty out while they change.
 * @param {number} tab @param {(now: Look) => string | undefined} decide
 */
async function watch(tab, decide) {
  const deadline = Date.now() + LIMIT_MS;
  while (Date.now() < deadline) {
    await pause(250);
    try {
      const result = decide(await look(tab));
      if (!result) continue;
      const now = await lookOnceSettled(tab);
      const settled = decide(now);
      if (settled === 'signed_in') {
        // Workday shows the application for a moment before it asks a new account to sign in.
        await pause(2500);
        if (decide(await lookOnceSettled(tab)) !== settled) continue;
      }
      if (settled) return { result: settled, now };
    } catch (/** @type {any} */ error) {
      if (error.code === 'tab_gone') throw error;
      // The page is on its way to another address.
    }
  }
  return { result: undefined, now: await lookOnceSettled(tab) };
}

/** What the site says about a login that was already sent. @param {Look} now @param {LoginForm} login */
const verdictOn = (now, login) => judge({ ...now, lines: [], codes: [] }, { ...now, lines: now.complaints, codes: [] }, login);

/** The kind of login a tab has filled in and waiting for a person's press. @param {number} tab */
export async function waitingLogin(tab) {
  return (await look(tab)).logins.find((login) => login.layer && login.filled)?.kind ?? null;
}

/**
 * Whether the Applicant has pressed the button of a filled-in login. `signedIn` needs
 * the application itself to show, and stay. `created` means a sign-up gave way to a sign-in.
 * @param {number} tab @param {string | null} kind
 */
export async function loginProgress(tab, kind) {
  let now = await lookOnceSettled(tab);
  if (!now.logins.length && !now.choosing && !now.codes.length) {
    // Workday shows the application for a moment before it asks a new account to sign in.
    await pause(2500);
    now = await lookOnceSettled(tab);
  }
  if (!now.lines.length) return { done: false, signedIn: false, created: false };
  const same = now.logins.find((login) => login.kind === kind);
  if (same?.filled) return { done: Boolean(verdictOn(now, same)), signedIn: false, created: false };
  const has = (/** @type {RegExp} */ pattern) => about(now).some((line) => pattern.test(line));
  const stuck = now.choosing || now.codes.length || about(now).some(isEmailed) || has(BROKEN) || has(LOCKED);
  const created = kind === 'create' && !same && (now.choosing || now.logins.some((login) => login.kind === 'existing')) && !has(EXISTS) && !has(BROKEN);
  return { done: true, signedIn: now.pastLogin && !stuck, created };
}

/** The site's own words about a sign-in. Once it's over, the new text is just the next page. @param {string | undefined} result @param {Look} now @param {string[]} fresh */
const said = (result, now, fresh) =>
  [...new Set([...now.complaints, ...(['signed_in', 'accepted'].includes(result ?? '') ? [] : fresh)])].slice(0, 5);

const changed = () =>
  new FormError('page_changed', 'The page changed before Form could sign in, so no password was entered. Read the form again.');

const unusable = () =>
  new FormError('page_error', "Form couldn't use this sign-in form. Ask the Applicant to sign in themselves in this tab.");

/** @type {import('./index.js').Commands} */
export const loginCommands = {
  'internal.login.look': ({ tab }) => inTab(tab, () => lookOnceSettled(tab)),

  'internal.login.show': ({ tab, kind }) =>
    inTab(tab, async () => {
      const before = await look(tab);
      if (kind === 'create' && before.choosing && !before.logins.length) {
        // Workday hides Create Account behind the email sign-in choice.
        const opened = await callPage(tab, 'showLogin', ['existing'], 0);
        if (opened[0]?.result) {
          const deadline = Date.now() + 5000;
          let now;
          do {
            await pause(250);
            now = await lookOnceSettled(tab);
          } while (!now.logins.length && !now.codes.length && !now.pastLogin && Date.now() < deadline);
          if (now.origin !== before.origin || now.logins.some((login) => login.kind === kind) || !now.logins.length) return now;
        }
      }
      const frames = await callPage(tab, 'showLogin', [kind], 0);
      if (frames[0]?.result) await pause(300);
      return lookOnceSettled(tab);
    }),

  /** Loads the page afresh, for a site that didn't respond to a press, and waits for it to show something Form knows. */
  'internal.login.reload': ({ tab }) =>
    inTab(tab, async () => {
      await requireTab(tab);
      await chrome.tabs.reload(tab);
      await pause(500);
      const deadline = Date.now() + LIMIT_MS;
      let now = await lookOnceSettled(tab);
      while (!now.logins.length && !now.choosing && !now.codes.length && !now.pastLogin && Date.now() < deadline) {
        await pause(500);
        now = await lookOnceSettled(tab);
      }
      return now;
    }),

  /** `accepted` is the notice beside the button, once the Applicant has agreed to it. `origin` is the site the password belongs to. The page has to be there all the way through. */
  'internal.login.submit': ({ tab, login, origin, email, password, accepted }) =>
    inTab(tab, async () => {
      /** Calls the document the login was found in, as long as it's still there. @param {string} name @param {any[]} args */
      const send = async (name, ...args) => {
        const page = await frameIn(tab, 0);
        const frame = await frameIn(tab, login.frame);
        const site = loginSite(login.url, login.employer);
        const isThere = site && page?.url && (!site.includes('/recruiting/') || loginSite(page.url) === site) && originOf(page?.url) === origin && originOf(frame?.url) === origin && frame?.documentId === login.document &&
          frame?.url && loginSite(frame.url, await employerOf(tab)) === site;
        if (!origin || !isThere) throw changed();
        const reply = await callPage(tab, name, [login.id, ...args], login.document).catch((error) => {
          // The error could quote what was sent.
          throw error.code === 'page_unavailable' ? changed() : unusable();
        });
        return reply[0]?.result;
      };

      await requireTab(tab);
      const untouched = await look(tab);
      const standing = untouched.logins.find((other) => other.id === login.id && other.document === login.document);
      // The Applicant may have pressed the button, and the site already answered.
      const verdict = standing?.layer && standing.filled ? verdictOn(untouched, standing) : undefined;
      if (verdict && ['account_exists', 'wrong_password', 'locked'].includes(verdict)) return { result: verdict, pressed: 'pressed', rules: standing?.rules ?? '', said: untouched.complaints.slice(0, 5), missing: [] };
      if (!(await send('typeEmail', email))) throw changed();
      if (login.asksPassword) {
        const typed = await send('typePassword', origin, password);
        if (typed === 'gone') throw changed();
        if (typed !== 'typed') throw unusable();
      }
      const before = await look(tab);
      // Sending the form can take its document away before it answers.
      const pressed = await send('pressLogin', accepted ?? '').catch((error) => {
        if (error.code === 'page_changed') return 'pressed';
        throw error;
      });

      const { result, now } =
        pressed === 'pressed' ? await watch(tab, (seen) => judge(before, seen, login)) : { result: undefined, now: await look(tab) };
      const current = now.logins.find((other) => other.kind === login.kind);
      const fresh = now.lines.filter((line) => !untouched.lines.includes(line));
      return {
        // A complaint can appear while typing, or say the same thing as last time.
        result: pressed === 'privacy' ? 'privacy' : now.registrationMissing.length && !current ? 'registration' : result ?? judge(untouched, now, login) ?? judge({ ...untouched, lines: [] }, { ...now, lines: now.complaints }, login) ?? (current?.layer && current.filled && !now.complaints.length ? 'press_needed' : 'unclear'),
        pressed,
        button: current?.layer,
        rules: [...new Set([...fresh.filter((line) => RULES.test(line)), ...(current?.rules.split('\n') ?? [])])].filter(Boolean).join('\n').slice(0, 600),
        said: said(result, now, fresh),
        missing: current?.missing ?? now.registrationMissing,
      };
    }),

  'internal.login.code': ({ tab, code }) =>
    inTab(tab, async () => {
      const before = await lookOnceSettled(tab);
      const [box] = before.codes;
      if (!box) return { result: 'no_code_box', said: [] };
      const typed = (await callPage(tab, 'typeCode', [box.id, code], box.document).catch(() => []))[0]?.result ?? { status: 'typed' };
      if (typed.status === 'wrong_length') return { result: 'wrong_length', room: typed.room, said: [] };

      const pressed = (await callPage(tab, 'pressCode', [box.id], box.document).catch(() => []))[0]?.result ?? 'pressed';
      const started = Date.now();
      const { result, now } = await watch(tab, (seen) => {
        const fresh = seen.lines.filter((line) => !before.lines.includes(line));
        if (fresh.some((line) => BAD_CODE.test(line))) return 'code_rejected';
        if (!seen.codes.length) {
          if (fresh.some((line) => BROKEN.test(line))) return 'unclear';
          return seen.logins.length ? 'sign_in_next' : seen.lines.length ? 'accepted' : undefined;
        }
        // Nothing here to press: the code goes in with the rest of the page.
        return pressed !== 'pressed' && Date.now() - started > 1500 ? 'entered' : undefined;
      });
      const fresh = now.lines.filter((line) => !before.lines.includes(line));
      const refused = typed.status === 'refused' && (result === undefined || result === 'entered');
      return { result: refused ? 'refused' : (result ?? 'unclear'), said: said(refused ? undefined : result, now, fresh) };
    }),
};
