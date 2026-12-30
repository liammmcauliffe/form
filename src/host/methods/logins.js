/** Creates accounts and signs in. The host chooses the password; the Bot only hears how it went. */
import { loginSite } from '../../../extension/shared/login-site.js';
import { listFacts } from '../../store/facts.js';
import {
  findLogin, listLogins, loginPassword, removeLogin, saveLogin, saveSharedPassword, setLoginStatus, sharedPassword,
} from '../../store/logins.js';
import { randomPassword, readRules } from '../../store/passwords.js';
import { readSettings } from '../../store/settings.js';
import { storeName } from '../../store/platform-vault.js';
import { codeResult } from '../code-requests.js';
import { applicantOnly } from '../applicant-only.js';
import { keepFromBot } from '../for-bot.js';
import { isOlderExtension } from '../older-extension.js';

/** @typedef {import('../../store/logins.js').Login} Login */
/** @typedef {{status: string, message: string, [detail: string]: any}} Answer */

const SIGN_IN_THEMSELVES = 'Ask the Applicant to sign in themselves in this tab';

/** The last code each tab's site refused, and when. The email it came in is no use any more. @type {Map<number, {code: string, at: number}>} */
export const refusedCodes = new Map();
export const bareCode = (/** @type {string} */ code) => code.replace(/[\s-]+/g, '');

/**
 * How often each tab's site has failed over a code since it last took one. Sites lock an address
 * after too many codes, for 15 minutes at ADP, so Form stops asking before that.
 * @type {Map<number, {count: number, at: number}>}
 */
const siteFailures = new Map();
const MOST_RESENDS = 2;
const FORGET_MS = 15 * 60_000;

/** Logins waiting for an emailed code, by tab. @type {Map<number, Login>} */
const awaitingCode = new Map();

/** @type {Map<string, Promise<unknown>>} */
const turns = new Map();

/** Two tabs on one site mustn't both create an account. @template T @param {string} origin @param {() => Promise<T>} work */
function takeTurns(origin, work) {
  const run = (turns.get(origin) ?? Promise.resolve()).then(work, work);
  turns.set(origin, run.catch(() => {}));
  return run;
}

/** Passwords only go over a private connection. Practice sites on localhost are the exception. @param {string} origin */
function isPrivate(origin) {
  const { protocol, hostname } = new URL(origin);
  return protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.localhost');
}

/** Sites whose new account was refused once, probably because its email wasn't confirmed yet. @type {Set<string>} */
const confirming = new Set();

const confirmEmail = (/** @type {string} */ why) => ({
  status: 'confirm_email',
  message: `${why} Find the newest email from this site and give its link to confirm_account. Then open the application again and call sign_in with mode "existing". ${isOlderExtension()
    ? 'If none arrives, call sign_in with mode "existing" once more, and if the page then has a button such as "Resend Account Verification", press it with press_button.'
    : 'If none arrives within two minutes, call sign_in with mode "recover", which asks the site to send it again or to reset the password.'} If there's still no email, or you can't read the Applicant's email, set the job aside and ask them to open the link.`,
});

/**
 * Whether Form may reset a login's password: it made the account, and nobody has got in yet. Any
 * other account may be one the Applicant uses themselves. Logins saved before `made` was kept have
 * only a password nobody else could have chosen, and a site that answered to it.
 * @param {Login} login
 */
const isOurs = (login) => !login.worked && login.made !== false &&
  (login.made === true || (login.kind === 'random' && ['created', 'refused'].includes(login.status)));
const canRecover = (/** @type {Login} */ login) => !isOlderExtension() && isOurs(login) && (resets.get(login.origin)?.count ?? 0) < MOST_RESETS;
const RECOVER = 'Form made this account and it has never let anyone in, so call sign_in with mode "recover" now: it asks the site to send its confirmation again, or resets the password by email. Don\'t ask the Applicant.';
/** Sites whose refused password has had its second try since Form started. @type {Set<string>} */
const retried = new Set();
/** What Form has asked a site to email again, since it started. @type {Map<string, {resent: boolean, count: number}>} */
const resets = new Map();
const MOST_RESETS = 3;

const needsApplicant = (/** @type {string} */ message) => ({ status: 'needs_applicant', message });

/**
 * Finds the login to use, making one for a new account.
 * @param {string} origin @param {any} target the form on the page @param {'create' | 'existing'} mode
 * @returns {Promise<{login: Login, password: string, isNew: boolean} | Answer>}
 */
async function chooseLogin(origin, target, mode) {
  const email = listFacts().find((fact) => fact.key === 'email')?.value ?? '';
  const isEmail = /^[^\s"@]+@[^\s"@]+$/.test(email);
  const closest = findLogin(origin, email);
  // Signing in can use an earlier email's login, but a new account is always for the current one.
  const saved = mode === 'existing' || closest?.email.toLowerCase() === email.toLowerCase() ? closest : undefined;

  // A login that never worked may have no account behind it, so creating one is still worth a try.
  if (saved?.status === 'refused' && (saved.worked || mode === 'existing') && (retried.has(origin) || isOlderExtension())) {
    if (canRecover(saved)) return { status: 'wrong_password', message: `This site already refused the saved password, so Form won't try it again. ${RECOVER}` };
    return needsApplicant(`This site already refused the saved password, so Form won't try it again. ${SIGN_IN_THEMSELVES}, or to remove this site under Passwords on Form's memory page.`);
  }
  if (saved?.worked && mode === 'create') {
    return { status: 'account_exists', message: 'Form already has a login for this site. Call sign_in again with mode "existing".' };
  }
  if (saved) {
    const password = await loginPassword(saved);
    // A password too long for the site can't have an account behind it: an earlier try was refused.
    const room = readRules(target.rules, target.limit).length;
    const isTooLong = mode === 'create' && saved.status === 'unconfirmed' && saved.kind === 'random' && password !== null && password.length > room;
    if (password !== null && !isTooLong) return { login: saved, password, isNew: false };
    if (mode === 'existing' && canRecover(saved)) return { status: 'wrong_password', message: `The password for this site is no longer in ${storeName()}. ${RECOVER}` };
    await removeLogin(saved);
    if (mode === 'existing') return needsApplicant(`The password for this site is no longer in ${storeName()}. ${SIGN_IN_THEMSELVES}.`);
  }

  if (!isEmail) return needsApplicant("Memory has no working email address. Ask the Applicant for it, or call open_memory so they can add it.");
  const kind = readSettings().passwords;
  if (mode === 'existing' && kind === 'random') {
    return needsApplicant(`Form has no login saved for this site. Use mode "create" if the Applicant has no account here. ${SIGN_IN_THEMSELVES} if they do.`);
  }
  const password = kind === 'shared' ? await sharedPassword() : randomPassword(readRules(target.rules, target.limit));
  if (password === null) {
    return needsApplicant('The Applicant chose to use their own password but hasn\'t saved one yet. Call open_memory and ask them to add it under Passwords.');
  }
  // Saved before it's used, so an account can't be created with a password nobody has.
  keepFromBot(password);
  return { login: await saveLogin({ origin, email, kind, password }), password, isNew: true };
}

/** The form to use, looking past any that belong to another site. @param {any} look @param {string} mode */
function formFor(look, mode) {
  const forms = look.logins.filter((/** @type {any} */ login) => login.kind === mode);
  return forms.find((/** @type {any} */ login) => login.origin === look.origin) ?? forms[0];
}

/**
 * @param {{tab: number, mode: 'create' | 'existing', noticeAccepted?: boolean | string}} input
 * @param {import('./index.js').HostContext['extension']} extension
 * @returns {Promise<Answer>}
 */
async function signIn({ tab, mode, noticeAccepted }, extension) {
  let look = await extension('internal.login.look', { tab });
  if (look.codes.length && !look.logins.length) {
    return { status: 'code_needed', codeRequestedAt: null, message: 'The page is asking for a code. Find it in the Applicant\'s email, then call enter_code.' };
  }
  if (!formFor(look, mode)) look = await extension('internal.login.show', { tab, kind: mode });
  let target = formFor(look, mode);
  if (!target) {
    const shown = look.logins.length ? 'It only has a form for the other mode.' : 'Read the form and carry on, or open the page that has one.';
    return { status: 'no_login_form', message: `This page has no form for ${mode === 'create' ? 'creating an account' : 'signing in'}. ${shown}` };
  }

  const { origin } = look;
  if (!origin || target.origin !== origin) {
    return {
      status: 'no_login_form',
      message: 'The login form here belongs to another site, so Form won\'t use it inside this page. Open its own address with open_application and sign in there.',
      address: target.origin ? target.url : undefined,
    };
  }
  if (!isPrivate(origin)) {
    return needsApplicant('This page\'s connection isn\'t private (http), so Form won\'t enter a password. Look for an https address for this job.');
  }
  // Agreeing covers this notice only, not one a later page shows.
  const accepted = noticeAccepted === true || noticeAccepted === target.policy ? target.policy : undefined;
  if (target.policy && !accepted) return noticeNeeded(target.policy);
  if (target.missing.length) return fieldsNeeded(target.missing);

  const site = loginSite(target.url, target.employer);
  if (!site) return needsApplicant('This shared login page does not identify the employer. Sign in on the page so Form does not reuse another employer’s login.');
  return takeTurns(site, async () => {
    const chosen = await chooseLogin(site, target, mode);
    if ('status' in chosen) return chosen;
    let { login, password } = chosen;
    const { isNew } = chosen;
    // An earlier run was refused, so this is the second try.
    if (mode === 'existing' && login.status === 'refused') retried.add(site);
    let refitted = false;
    let justCreated = false;
    let reloaded = false;
    let again = false;

    for (let step = 0; step < 6; step++) {
      if (loginSite(target.url, target.employer) !== site) break;
      if (target.policy && target.policy !== accepted) return noticeNeeded(target.policy);
      keepFromBot(password);
      /** @type {any} */
      let outcome;
      try {
        outcome = await extension('internal.login.submit', { tab, login: target, origin, email: login.email, password, accepted, again });
      } catch (/** @type {any} */ error) {
        // Nothing was sent, so there's no account to keep a login for.
        if (isNew && step === 0 && error.code === 'page_changed') await removeLogin(login);
        throw error;
      }

      // A refused password is read from the keychain again and gets one more try, since a site can miss
      // part of what was typed. Not straight after making the account: then it's the email that has to
      // be confirmed first.
      // Extension 0.9.0 can't tell a second refusal from the first.
      const canRetry = !isOlderExtension() && outcome.result === 'wrong_password' && mode === 'existing' && !justCreated && !retried.has(site) &&
        (login.status !== 'created' || login.worked || confirming.has(login.origin));
      if (canRetry) {
        retried.add(site);
        const kept = await loginPassword(login);
        look = await extension('internal.login.look', { tab });
        const next = formFor(look, mode);
        if (kept !== null && next && next.origin === origin && look.origin === origin && !next.missing.length && !(await hasOpenCheck(tab, extension))) {
          password = kept;
          target = next;
          again = true;
          continue;
        }
      }

      const canRefit = outcome.result === 'password_rejected' && login.kind === 'random' && !refitted;
      if (canRefit) {
        refitted = true;
        password = randomPassword(readRules(outcome.rules, target.limit));
        login = await saveLogin({ ...login, password });
      } else if (outcome.result === 'sign_in_next') {
        mode = 'existing';
        justCreated = true;
        setLoginStatus(login, 'created', true);
      } else if (outcome.result === 'press_needed' && mode === 'existing' && !reloaded && !(await hasOpenCheck(tab, extension))) {
        // Workday has missed a press on a login that works, so try once more on a fresh page. Only for signing in:
        // a sign-up that did go through would look like somebody else's account the second time.
        reloaded = true;
        look = await extension('internal.login.reload', { tab });
        if (look.origin === origin && look.pastLogin) return conclude({ ...outcome, result: 'signed_in' }, login, { tab, isNew, mode, justCreated });
        if (look.origin === origin && !formFor(look, mode)) look = await extension('internal.login.show', { tab, kind: mode });
        target = formFor(look, mode);
        if (!target || target.origin !== origin || look.origin !== origin) break;
        if (target.missing.length) return fieldsNeeded(target.missing);
        continue;
      } else if (outcome.result !== 'password_next') {
        return conclude(outcome, login, { tab, isNew, mode, justCreated });
      }

      look = await extension('internal.login.look', { tab });
      if (!formFor(look, mode) && look.choosing) look = await extension('internal.login.show', { tab, kind: mode });
      target = formFor(look, mode);
      if (!target || target.origin !== origin || look.origin !== origin) break;
      if (target.missing.length) return fieldsNeeded(target.missing);
    }
    return { status: 'unclear', message: 'Form can\'t tell whether the site accepted the login. Read the form before trying again.' };
  });
}

/**
 * Helps with an account Form made that has never let it in. On the page where the site asks for a
 * new password, it gives it one. Anywhere else it asks the site to send its email.
 * @param {{tab: number, noticeAccepted?: boolean | string}} input @param {import('./index.js').HostContext['extension']} extension @returns {Promise<Answer>}
 */
async function recover({ tab, noticeAccepted }, extension) {
  if (isOlderExtension()) {
    return needsApplicant('The Form extension in Chrome is an older version that can\'t recover an account. Chrome updates Store copies automatically. If this page has a button such as "Resend Account Verification", press it once with press_button and look for the email. Otherwise call set_aside with reason "sign_in" and ask the Applicant to open the confirmation link or use "Forgot password" in this tab. Then start the next job.');
  }
  const look = await extension('internal.login.look', { tab });
  const { origin } = look;
  if (!origin || !isPrivate(origin)) return needsApplicant(`This page's connection isn't private, so Form won't change a password on it. ${SIGN_IN_THEMSELVES}.`);
  const target = look.logins.find((/** @type {any} */ item) => item.kind === 'reset' && item.origin === origin);
  const site = loginSite(target?.url ?? look.url, look.employer);
  const login = site ? findLogin(site, listFacts().find((fact) => fact.key === 'email')?.value) : undefined;
  if (!site || !login) return { status: 'no_login_form', message: 'Form has no login for this site, so there is nothing to recover. Use mode "create" if the Applicant has no account here.' };
  if (!isOurs(login)) {
    return needsApplicant(`Form only resets the password of an account it made and never got into, and can't be sure this is one. ${SIGN_IN_THEMSELVES}, with its "Forgot password" link if they need it.`);
  }
  return takeTurns(site, () => (target ? resetPassword({ tab, noticeAccepted }, extension, login, target, origin) : askForEmail(tab, extension, login, origin)));
}

/** @param {number} tab @param {import('./index.js').HostContext['extension']} extension @param {Login} login @param {string} origin @returns {Promise<Answer>} */
async function askForEmail(tab, extension, login, origin) {
  const asked = resets.get(login.origin) ?? { resent: false, count: 0 };
  if (asked.count >= MOST_RESETS) return needsApplicant(`Form already asked this site for a password reset ${MOST_RESETS} times. Call set_aside with reason "sign_in" and the note: use "Forgot password" on the sign-in page. Then start the next job.`);
  const { way, result, said } = await extension('internal.login.recover', { tab, origin, email: login.email, resend: !asked.resent });
  if (['sent', 'unclear'].includes(result)) resets.set(login.origin, way === 'resend' ? { ...asked, resent: true } : { ...asked, count: asked.count + 1 });
  const maybe = result === 'unclear' ? "The site didn't say whether it worked, but look for the email anyway. " : '';
  if (['sent', 'unclear'].includes(result)) {
    return way === 'resend'
      ? { status: 'email_sent', message: `Form asked the site to send its confirmation email again. ${maybe}Find it and give its link to confirm_account, then open the application again and call sign_in with mode "existing". If none arrives within two minutes, call sign_in with mode "recover" again to reset the password instead.`, said }
      : { status: 'email_sent', message: `Form asked the site for a password reset. ${maybe}Find the newest email from it and give its link to confirm_account, then call sign_in with mode "recover" on the tab that opens. If none arrives within two minutes, look in spam if you can, then call set_aside with reason "sign_in" and start the next job.`, said };
  }
  if (result === 'no_account') return { status: 'no_account', message: 'The site says there\'s no account with this email, so it was never created. Open the application again and call sign_in with mode "create".', said };
  if (result === 'privacy') return needsApplicant('Asking for a password reset here accepts a notice, which is the Applicant\'s to decide. Ask them to use "Forgot password" in this tab.');
  if (result === 'no_way') return { status: 'no_login_form', message: 'This page has no way to send the confirmation again or reset the password. Open the application\'s sign-in page and try there. If it has none either, call set_aside with reason "sign_in" and start the next job.' };
  return needsApplicant('Form couldn\'t press the button that asks for a password reset. Call set_aside with reason "sign_in" and the note: use "Forgot password" on the sign-in page. Then start the next job.');
}

/** @param {{tab: number, noticeAccepted?: boolean | string}} input @param {import('./index.js').HostContext['extension']} extension @param {Login} login @param {any} target @param {string} origin @returns {Promise<Answer>} */
async function resetPassword({ tab, noticeAccepted }, extension, login, target, origin) {
  const accepted = noticeAccepted === true || noticeAccepted === target.policy ? target.policy : undefined;
  if (target.policy && !accepted) return noticeNeeded(target.policy);
  if (target.missing.length) return fieldsNeeded(target.missing);
  const old = await loginPassword(login);
  // The saved one first: if the site never took it, it isn't used up, and nothing has to be saved.
  let password = old ?? randomPassword(readRules(target.rules, target.limit));
  const save = async (/** @type {string} */ next) => {
    keepFromBot(next);
    await saveLogin({ ...login, password: next });
    setLoginStatus(login, 'created', true);
  };
  if (old === null) await save(password);
  for (let tries = 0; ; tries++) {
    keepFromBot(password);
    const { result, rules, said, missing } = await extension('internal.login.submit', { tab, login: target, origin, email: login.email, password, accepted, again: tries > 0 });
    if (result === 'password_rejected' && login.kind === 'random' && tries < 2) {
      const next = (await extension('internal.login.look', { tab })).logins.find((/** @type {any} */ item) => item.kind === 'reset' && item.origin === origin);
      if (next) {
        target = next;
        password = randomPassword(readRules(rules, target.limit));
        await save(password);
        continue;
      }
    }
    if (result === 'password_changed' || result === 'signed_in') {
      confirming.delete(login.origin);
      resets.delete(login.origin);
      retried.delete(login.origin);
      setLoginStatus(login, result === 'signed_in' ? 'confirmed' : 'created', true);
      return result === 'signed_in' ? { status: 'signed_in', message: 'The new password is in and the site let Form in. Carry on with the application.' }
        : { status: 'password_reset', message: 'The new password is in, and Form saved it. Open the application again and call sign_in with mode "existing".' };
    }
    // The site is still on the old one.
    if (tries && old !== null && result !== 'unclear') await save(old);
    if (result === 'link_expired') return { status: 'link_expired', message: 'The site says this link no longer works. Look for a newer email first. If there is none, open the application again and call sign_in with mode "recover".', said };
    if (result === 'password_rejected') return { status: 'password_rejected', message: 'The site refused the new password. Ask the Applicant to choose one themselves in this tab.', rules, said };
    if (result === 'privacy') return noticeNeeded('');
    if (missing.length) return { ...fieldsNeeded(missing), said };
    return { status: 'unclear', message: 'Form can\'t tell whether the site took the new password. Open the application again and call sign_in with mode "existing" to find out.', said };
  }
}

/** Whether the page is checking that a person is there. That's for the Applicant, so Form doesn't try again. @param {number} tab @param {import('./index.js').HostContext['extension']} extension */
async function hasOpenCheck(tab, extension) {
  const { checks } = await extension('form.read', { tab });
  return Boolean(checks?.some((/** @type {any} */ check) => !check.solved));
}

/** @param {string} notice @returns {Answer} */
const noticeNeeded = (notice) => ({ ...needsApplicant(
  'Pressing the login button accepts a notice, which is the Applicant\'s to decide. Show them its words and ask. If they agree for this job, call sign_in again with noticeAccepted: true.' +
  (notice ? ` The notice: "${notice}"` : ' Read the form to see it.')), ...(notice && { notice }) });

/** @param {{id: string, label: string}[]} missing @returns {Answer} */
const fieldsNeeded = (missing) => ({
  status: 'fields_needed',
  message: 'The site needs these answers too. Fill them with fill_form, then call sign_in again.',
  missing,
});

/**
 * Records what happened to a login, and says what the Bot should do next.
 * @param {any} outcome @param {Login} login @param {{tab: number, isNew: boolean, mode: string, justCreated: boolean}} attempt
 * @returns {Promise<Answer>}
 */
async function conclude({ result, pressed, button, rules, said, missing }, login, { tab, isNew, mode, justCreated }) {
  switch (result) {
    case 'privacy':
      return noticeNeeded('');
    case 'registration':
      return { ...fieldsNeeded(missing), message: 'Registration is still in progress. Fill the missing fields, then read the form again before continuing on this page.' };
    case 'press_needed':
      return {
        status: 'press_needed',
        message: `Form filled in everything and pressed "${button}", but the site didn't respond. Call set_aside with reason "sign_in" and the note: Press "${button}". Then start the next job. Call wait_for_applicant when you have nothing else to do.`,
        button,
      };
    case 'signed_in':
      retried.delete(login.origin);
      setLoginStatus(login, 'confirmed');
      return { status: 'signed_in', message: 'Signed in. Carry on with the application.' };
    case 'code_needed':
      awaitingCode.set(tab, login);
      return { status: 'code_needed', message: "The site sent a code. Find it in the Applicant's email, then call enter_code." };
    case 'email_link':
      setLoginStatus(login, 'created', mode === 'create' || undefined);
      return { ...confirmEmail('The site emailed a link to confirm the account.'), said };
    case 'account_exists':
      if (isNew) await removeLogin(login);
      // The site never answered to this password, so the account was there before Form's.
      else if (login.status === 'unconfirmed' && login.made === undefined) setLoginStatus(login, 'unconfirmed', false);
      return {
        status: 'account_exists',
        message: !isNew || login.kind === 'shared'
          ? 'There\'s already an account with this email. Call sign_in again with mode "existing".'
          : `There's already an account with this email, and Form doesn't have its password. ${SIGN_IN_THEMSELVES}.`,
        said,
      };
    case 'wrong_password':
      if (justCreated || (login.status === 'created' && !login.worked && !confirming.has(login.origin))) {
        // One more refusal after this, and it really is the password.
        if (!justCreated) confirming.add(login.origin);
        setLoginStatus(login, 'created');
        if (!justCreated) {
          return {
            status: 'confirm_email',
            message: "The site still won't let the new account in. If it emailed a link, give that to confirm_account and call sign_in again. " + (isOlderExtension()
              ? 'If there\'s no email, and the page has no button to send one again, call set_aside with reason "sign_in" and start the next job.'
              : 'If there\'s no email, call sign_in with mode "recover": it asks the site to send its confirmation again, or to reset the password.'),
            said,
          };
        }
        return { ...confirmEmail("The account was created, but the site won't let it in yet. It has probably emailed a link to confirm it."), said };
      }
      // falls through
    case 'locked':
      setLoginStatus(login, 'refused', isOurs(login) || undefined);
      return result === 'locked'
        ? { ...needsApplicant(`The site has locked this account for now. ${SIGN_IN_THEMSELVES} later.`), said }
        : canRecover({ ...login, status: 'refused' }) ? { status: 'wrong_password', message: `The site refused the password. ${RECOVER}`, said }
        : { status: 'wrong_password', message: `The site refused the password, and Form won't try it again. ${SIGN_IN_THEMSELVES}.`, said };
    case 'password_rejected':
      if (isNew) await removeLogin(login);
      return {
        status: 'password_rejected',
        message: login.kind === 'shared'
          ? "The Applicant's own password doesn't meet this site's rules. Ask them to create the account themselves in this tab, or to change the choice under Passwords on Form's memory page."
          : 'The site refused two random passwords. Ask the Applicant to create the account themselves in this tab.',
        rules, said,
      };
    case 'no_account':
      if (isNew) await removeLogin(login);
      return { status: 'unclear', message: 'The site says there\'s no account with this email. Call sign_in with mode "create" if the Applicant wants one.', said };
  }
  if (missing.length) return { ...fieldsNeeded(missing), said };
  if (pressed === 'no_button') {
    return { status: 'unclear', message: `Form filled in the password but didn't press anything, because the button here might send the application. Read the form and carry on.`, said };
  }
  return { status: 'unclear', message: `Form can't tell whether ${mode === 'create' ? 'the account was created' : 'the site accepted the login'}. Read the form before trying again.`, said };
}

const NEW_CODE = 'Press the button that sends a new code, such as "Resend code", with press_button. Then find the newest email, or call check_email, and call enter_code again: it presses "Verify" itself. A new email can repeat the same digits, and they still count. Only if two new codes fail too, set the job aside.';

/** @type {Record<string, Omit<Answer, 'status'> & {status?: string}>} */
const CODE_ANSWERS = {
  accepted: { message: 'The site took the code. Carry on with the application.' },
  entered: { message: 'The code is in. Carry on with the rest of the page. If submit_application asked for it, call submit_application again now.' },
  sign_in_next: { status: 'accepted', message: 'The site took the code and now wants a sign-in. Call sign_in with mode "existing".' },
  code_rejected: { message: `The site refused the code. ${NEW_CODE}` },
  not_taken: { status: 'code_rejected', message: `Form entered the code and pressed the button beside it twice, but the page still asks for it. ${NEW_CODE}` },
  code_locked: { message: "The site has locked this email address for a while, because of too many codes. Don't enter or ask for another one now. Set the job aside with reason \"other\", and try it again after at least 15 minutes." },
  code_resent: { message: "The site's own system failed while checking the code, so that code is no use any more. Form has already pressed the button that sends a new one: don't press it again. Wait 20 seconds, find the newest email or call check_email, and call enter_code with it. It can repeat the same digits, and they still count." },
  site_error: { message: "The site's own system keeps failing while it checks codes, even new ones. Don't ask for more, since too many can lock the email address. Set the job aside with reason \"other\", and tell the Applicant the site is having trouble. It can be tried again after 15 minutes." },
  refused: { status: 'code_rejected', message: `The page didn't keep the code. ${NEW_CODE}` },
  no_code_box: { message: "There's nowhere to enter a code on this page. Read the form again." },
  unclear: { message: "Form can't tell whether the site took the code. Read the form before trying again." },
};

/**
 * After the site's own system failed over a code, gets a new one sent, since the old one stays broken.
 * @param {number} tab @param {string} code @param {import('./index.js').HostContext['extension']} extension @returns {Promise<Answer>}
 */
async function recoverCode(tab, code, extension) {
  const earlier = siteFailures.get(tab);
  const count = earlier && Date.now() - earlier.at < FORGET_MS ? earlier.count : 0;
  if (count >= MOST_RESENDS) return { status: 'site_error', message: CODE_ANSWERS.site_error.message };
  const { result, at } = await extension('internal.login.resendCode', { tab });
  if (result === 'pressed') codeResult(tab, 'site_error', at);
  // Gmail gives times in whole seconds.
  refusedCodes.set(tab, { code: bareCode(code), at: at - 1000 });
  if (['pressed', 'failed'].includes(result)) siteFailures.set(tab, { count: count + 1, at: Date.now() });
  if (result === 'pressed') return { status: 'code_resent', message: CODE_ANSWERS.code_resent.message };
  if (result === 'failed') return { status: 'code_rejected', message: `The site's own system failed while checking the code, and again when Form asked for a new one. Wait a minute. ${NEW_CODE}` };
  return { status: 'code_rejected', message: `The site's own system failed while checking the code, and the page isn't offering a new one yet. Wait a minute and read the form again. ${NEW_CODE}` };
}

/** @type {import('./index.js').HostMethods} */
export const loginMethods = {
  async 'login.signIn'({ tab, mode, noticeAccepted }, { extension }) {
    const answer = await (mode === 'recover' ? recover : signIn)({ tab, mode, noticeAccepted }, extension);
    const form = await extension('form.read', { tab });
    if (['press_needed', 'unclear', 'signed_in', 'fields_needed'].includes(answer.status) && form.checks?.some((/** @type {any} */ check) => !check.solved)) {
      return { status: 'needs_applicant', message: 'The site is checking that a person is there. Call set_aside with reason "captcha", then start the next job.', form };
    }
    return { ...answer, form };
  },

  async 'login.enterCode'({ tab, code }, { extension }) {
    const { result, room, said } = await extension('internal.login.code', { tab, code });
    codeResult(tab, result);
    const login = awaitingCode.get(tab);
    if (['code_rejected', 'not_taken'].includes(result)) refusedCodes.set(tab, { code: bareCode(code), at: Date.now() });
    else refusedCodes.delete(tab);
    if (['accepted', 'sign_in_next'].includes(result)) siteFailures.delete(tab);
    if (login && ['accepted', 'sign_in_next'].includes(result)) {
      awaitingCode.delete(tab);
      setLoginStatus(login, result === 'accepted' ? 'confirmed' : 'created', result !== 'accepted' || undefined);
    }
    /** @type {any} */
    const answer = result === 'wrong_length'
      ? { status: 'code_rejected', message: `The code here is ${room} characters long. Check the email again.` }
      : result === 'site_error' ? await recoverCode(tab, code, extension)
      : { status: result, ...CODE_ANSWERS[result] };
    return { ...answer, ...(said.length ? { said } : {}), form: await extension('form.read', { tab, isNew: result === 'accepted' }) };
  },

  /** Opens a link from an email, but only on a site where Form has made a login. Anyone can send an email. */
  async 'login.confirm'({ url }, { extension }) {
    const origin = URL.canParse(url) ? loginSite(url) ?? '' : '';
    if (!listLogins().some((login) => login.origin === origin) || !isPrivate(origin)) {
      return { status: 'not_opened', message: "That link doesn't go to a site where Form made an account, so Form didn't open it. Check that it's the newest email from the employer's site. If it is, set the job aside and ask the Applicant to open it." };
    }
    const form = await extension('application.open', { url });
    if (form.login?.some((/** @type {any} */ item) => item.kind === 'reset')) return { status: 'opened', message: 'This page asks for a new password. Call sign_in on this tab with mode "recover".', form };
    return { status: 'opened', message: 'Read the page. Once it says the account is confirmed, or asks for a sign-in, open the application again and call sign_in with mode "existing".', form };
  },

  /** The Applicant pressed the button themselves, and the Extension saw the site let them in, or go on to ask for a sign-in. */
  'login.worked': applicantOnly(({ origin, signedIn }) => {
    const login = findLogin(origin, listFacts().find((fact) => fact.key === 'email')?.value);
    if (login && (signedIn || !login.worked)) setLoginStatus(login, signedIn ? 'confirmed' : 'created', !signedIn || undefined);
    return { saved: Boolean(login) };
  }),

  'passwords.read': applicantOnly(async () => ({
    choice: readSettings().passwords,
    sharedSaved: (await sharedPassword()) !== null,
    logins: listLogins().map(({ origin, email, status }) => ({ origin, email, status })),
  })),
  'passwords.saveShared': applicantOnly(({ password }) => saveSharedPassword(password).then(() => ({ sharedSaved: true }))),
  'passwords.remove': applicantOnly(({ origin, email }) => removeLogin({ origin, email })),
};
