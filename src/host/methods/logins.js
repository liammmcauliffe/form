/** Creates accounts and signs in. The host chooses the password; the Bot only hears how it went. */
import { loginSite } from '../../../extension/shared/login-site.js';
import { listFacts } from '../../store/facts.js';
import {
  findLogin, listLogins, loginPassword, removeLogin, saveLogin, saveSharedPassword, setLoginStatus, sharedPassword,
} from '../../store/logins.js';
import { randomPassword, readRules } from '../../store/passwords.js';
import { readSettings } from '../../store/settings.js';
import { storeName } from '../../store/platform-vault.js';
import { applicantOnly } from '../applicant-only.js';
import { keepFromBot } from '../for-bot.js';

/** @typedef {import('../../store/logins.js').Login} Login */
/** @typedef {{status: string, message: string, [detail: string]: any}} Answer */

const SIGN_IN_THEMSELVES = 'Ask the Applicant to sign in themselves in this tab';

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
  message: `${why} Find the newest email from this site and give its link to confirm_account. Then open the application again and call sign_in with mode "existing". If none arrives, call sign_in with mode "existing" once more, and if the page then has a button such as "Resend Account Verification", press it with press_button. If there's still no email, or you can't read the Applicant's email, set the job aside and ask them to open the link.`,
});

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
  if (saved?.status === 'refused' && (saved.worked || mode === 'existing')) {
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
 * @param {{tab: number, mode: 'create' | 'existing', noticeAccepted?: boolean}} input
 * @param {import('./index.js').HostContext['extension']} extension
 * @returns {Promise<Answer>}
 */
async function signIn({ tab, mode, noticeAccepted }, extension) {
  let look = await extension('internal.login.look', { tab });
  if (look.codes.length && !look.logins.length) {
    return { status: 'code_needed', message: 'The page is asking for a code. Find it in the Applicant\'s email, then call enter_code.' };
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
  const accepted = noticeAccepted ? target.policy : undefined;
  if (target.policy && !accepted) return noticeNeeded(target.policy);
  if (target.missing.length) return fieldsNeeded(target.missing);

  const site = loginSite(target.url, target.employer);
  if (!site) return needsApplicant('This shared login page does not identify the employer. Sign in on the page so Form does not reuse another employer’s login.');
  return takeTurns(site, async () => {
    const chosen = await chooseLogin(site, target, mode);
    if ('status' in chosen) return chosen;
    let { login, password } = chosen;
    const { isNew } = chosen;
    let refitted = false;
    let justCreated = false;
    let reloaded = false;

    for (let step = 0; step < 5; step++) {
      if (loginSite(target.url, target.employer) !== site) break;
      if (target.policy && target.policy !== accepted) return noticeNeeded(target.policy);
      keepFromBot(password);
      /** @type {any} */
      let outcome;
      try {
        outcome = await extension('internal.login.submit', { tab, login: target, origin, email: login.email, password, accepted });
      } catch (/** @type {any} */ error) {
        // Nothing was sent, so there's no account to keep a login for.
        if (isNew && step === 0 && error.code === 'page_changed') await removeLogin(login);
        throw error;
      }

      const canRefit = outcome.result === 'password_rejected' && login.kind === 'random' && !refitted;
      if (canRefit) {
        refitted = true;
        password = randomPassword(readRules(outcome.rules, target.limit));
        login = await saveLogin({ ...login, password });
      } else if (outcome.result === 'sign_in_next') {
        mode = 'existing';
        justCreated = true;
        setLoginStatus(login, 'created');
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

/** Whether the page is checking that a person is there. That's for the Applicant, so Form doesn't try again. @param {number} tab @param {import('./index.js').HostContext['extension']} extension */
async function hasOpenCheck(tab, extension) {
  const { checks } = await extension('form.read', { tab });
  return Boolean(checks?.some((/** @type {any} */ check) => !check.solved));
}

/** @param {string} notice @returns {Answer} */
const noticeNeeded = (notice) => needsApplicant(
  'Pressing the login button accepts a notice, which is the Applicant\'s to decide. Show them its words and ask. If they agree for this job, call sign_in again with noticeAccepted: true.' +
  (notice ? ` The notice: "${notice}"` : ' Read the form to see it.'));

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
      setLoginStatus(login, 'confirmed');
      return { status: 'signed_in', message: 'Signed in. Carry on with the application.' };
    case 'code_needed':
      awaitingCode.set(tab, login);
      return { status: 'code_needed', message: "The site sent a code. Find it in the Applicant's email, then call enter_code." };
    case 'email_link':
      setLoginStatus(login, 'created');
      return { ...confirmEmail('The site emailed a link to confirm the account.'), said };
    case 'account_exists':
      if (isNew) await removeLogin(login);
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
            message: "The site still won't let the new account in. If it emailed a link, give that to confirm_account and call sign_in again. If there's no email, and the page has no button to send one again, call set_aside with reason \"sign_in\" and start the next job.",
            said,
          };
        }
        return { ...confirmEmail("The account was created, but the site won't let it in yet. It has probably emailed a link to confirm it."), said };
      }
      // falls through
    case 'locked':
      setLoginStatus(login, 'refused');
      return result === 'locked'
        ? { ...needsApplicant(`The site has locked this account for now. ${SIGN_IN_THEMSELVES} later.`), said }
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

/** @type {Record<string, Omit<Answer, 'status'> & {status?: string}>} */
const CODE_ANSWERS = {
  accepted: { message: 'The site took the code. Carry on with the application.' },
  entered: { message: 'The code is in. Carry on with the rest of the page. If submit_application asked for it, call submit_application again now.' },
  sign_in_next: { status: 'accepted', message: 'The site took the code and now wants a sign-in. Call sign_in with mode "existing".' },
  code_rejected: { message: 'The site refused the code. Look for a newer email, or ask the Applicant.' },
  refused: { status: 'code_rejected', message: "The page didn't keep the code. Ask the Applicant to enter it in this tab." },
  no_code_box: { message: "There's nowhere to enter a code on this page. Read the form again." },
  unclear: { message: "Form can't tell whether the site took the code. Read the form before trying again." },
};

/** @type {import('./index.js').HostMethods} */
export const loginMethods = {
  async 'login.signIn'({ tab, mode, noticeAccepted }, { extension }) {
    const answer = await signIn({ tab, mode, noticeAccepted: noticeAccepted === true }, extension);
    const form = await extension('form.read', { tab });
    if (['press_needed', 'unclear', 'signed_in', 'missing_fields'].includes(answer.status) && form.checks?.some((/** @type {any} */ check) => !check.solved)) {
      return { status: 'needs_applicant', message: 'The site is checking that a person is there. Call set_aside with reason "captcha", then start the next job.', form };
    }
    return { ...answer, form };
  },

  async 'login.enterCode'({ tab, code }, { extension }) {
    const { result, room, said } = await extension('internal.login.code', { tab, code });
    const login = awaitingCode.get(tab);
    if (login && ['accepted', 'sign_in_next'].includes(result)) {
      awaitingCode.delete(tab);
      setLoginStatus(login, result === 'accepted' ? 'confirmed' : 'created');
    }
    /** @type {any} */
    const answer = result === 'wrong_length'
      ? { status: 'code_rejected', message: `The code here is ${room} characters long. Check the email again.` }
      : { status: result, ...CODE_ANSWERS[result] };
    return { ...answer, ...(said.length ? { said } : {}), form: await extension('form.read', { tab }) };
  },

  /** Opens a link from an email, but only on a site where Form has made a login. Anyone can send an email. */
  async 'login.confirm'({ url }, { extension }) {
    const origin = URL.canParse(url) ? loginSite(url) ?? '' : '';
    if (!listLogins().some((login) => login.origin === origin) || !isPrivate(origin)) {
      return { status: 'not_opened', message: "That link doesn't go to a site where Form made an account, so Form didn't open it. Check that it's the newest email from the employer's site. If it is, set the job aside and ask the Applicant to open it." };
    }
    const form = await extension('application.open', { url });
    return { status: 'opened', message: 'Read the page. Once it says the account is confirmed, or asks for a sign-in, open the application again and call sign_in with mode "existing".', form };
  },

  /** The Applicant pressed the button themselves, and the Extension saw the site let them in, or go on to ask for a sign-in. */
  'login.worked': applicantOnly(({ origin, signedIn }) => {
    const login = findLogin(origin, listFacts().find((fact) => fact.key === 'email')?.value);
    if (login && (signedIn || !login.worked)) setLoginStatus(login, signedIn ? 'confirmed' : 'created');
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
