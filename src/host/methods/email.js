/** Finds an emailed code, link or confirmation in the Applicant's Gmail, if they've turned that on. */
import { loginSite } from '../../../extension/shared/login-site.js';
import { listFacts } from '../../store/facts.js';
import { listLogins } from '../../store/logins.js';
import { readSettings } from '../../store/settings.js';
import { bareCode, refusedCodes } from './logins.js';
import { findCode, findReceipt, isFromSite, isOnlyReceipt, messagesFor, readFeed, realLink } from '../email.js';

/** How many messages to open in one check. */
const MOST_OPENED = 3;
/** Ids of receipts that were opened and had no code or link in them, so they aren't opened again. @type {Set<string>} */
const empty = new Set();
/** Tabs whose last check found nothing. @type {Set<number>} */
const stillWaiting = new Set();

/** @type {import('./index.js').HostMethods} */
export const emailMethods = {
  async 'email.check'({ tab, employer }, { extension }) {
    if (!readSettings().readEmail) {
      return { status: 'turned_off', message: 'Looking for codes in Gmail is off. Only the Applicant can turn it on, with "Get emailed codes from Gmail" on the memory page (open_memory). If they use Gmail and haven\'t already said no, recommend it: codes expire quickly, and with it on you can enter them without waiting for them. Otherwise ask them for the code. Never ask for an email password or an app password.' };
    }
    const email = listFacts().find((fact) => fact.key === 'email')?.value ?? '';
    const { page, unsettled, inbox } = await extension('internal.email.list', { email, tab });
    if (!inbox) {
      return { status: 'not_signed_in', message: "Form couldn't open the Gmail inbox for the email address in Memory. Ask the Applicant to sign in to that account at mail.google.com, in the Chrome that has Form. Form can only read Gmail; for any other inbox, ask them for the code." };
    }
    if (tab === undefined) return { status: 'ready', message: 'Form can look for codes in this inbox.' };

    const messages = readFeed(inbox.feed);
    const receipt = unsettled && findReceipt(messages, { pressedAt: unsettled.pressedAt, pages: [...unsettled.addresses, page ?? ''], employer: typeof employer === 'string' ? employer : '' });
    if (receipt) {
      const sentAt = new Date(receipt.at).toISOString();
      await extension('internal.submission.confirm', { tab, evidence: `The employer emailed a confirmation at ${sentAt}.` });
      return { status: 'confirmation', from: receipt.from, subject: receipt.subject, sentAt, message: "The employer's email says it has the application, so this tab now counts as submitted. Log it as submitted and move on." };
    }

    const shared = page && URL.canParse(page) && /^wd\d+\.myworkdaysite\.com$/i.test(new URL(page).hostname);
    const origins = new Set(listLogins().map((login) => login.origin));
    // A link to reset a password is only wanted for an account that has never let anyone in.
    const locked = new Set(listLogins().filter((login) => !login.worked).map((login) => login.origin));
    const refused = refusedCodes.get(tab);
    const isOld = (/** @type {string} */ code, /** @type {{at: number}} */ { at }) => refused !== undefined && at <= refused.at && bareCode(code) === refused.code;
    const waiting = { status: 'nothing_yet', message: 'The newest email still has the code the site refused. If you have pressed the button that sends another, wait 20 seconds and check again, for up to two minutes. Otherwise press it now.' };

    /** Looks for a code or link in one message. `stop` means that no older message counts. @param {import('../email.js').Message} message */
    const lookIn = async (message) => {
      const found = { from: message.from, subject: message.subject, sentAt: new Date(message.at).toISOString() };
      const code = findCode(`${message.subject}. ${message.text}`);
      if (code && isOld(code, message)) return { stop: true, answer: waiting };
      if (code) return { stop: true, answer: { status: 'code', code, ...found, message: 'Enter this with enter_code.' } };

      const body = await extension('internal.email.open', { account: inbox.account, id: message.id });
      // A reissued code can invalidate every earlier message.
      const verification = /\b(?:verification code|security code|passcode|one.time (?:code|password)|(?:confirm|verify) your identity)\b/i.test(message.subject);
      if (!body) return { stop: verification };
      const inside = findCode(body.text);
      if (inside && isOld(inside, message)) return { stop: true, answer: waiting };
      if (inside) return { stop: true, answer: { status: 'code', code: inside, ...found, message: 'Enter this with enter_code.' } };
      const links = body.links.map(realLink).filter((/** @type {string} */ url) => URL.canParse(url) && isFromSite(message, url)
        && /verif|confirm|activat|validat|regist|password|reset|forgot|token/i.test(url));
      const link = links.find((/** @type {string} */ url) => origins.has(loginSite(url) ?? '') && (!shared || loginSite(page) === loginSite(url))
        && (/verif|confirm|activat|validat|regist/i.test(url) || !/password|reset|forgot/i.test(url) || locked.has(loginSite(url) ?? '')));
      if (link) return { stop: true, answer: { status: 'link', url: link, ...found, message: 'Give this whole link to confirm_account.' } };
      // A link can start to count once its site has a login.
      if (!links.length && isOnlyReceipt(message)) empty.add(message.id);
      return { stop: verification };
    };

    const recent = messagesFor(messages, page ?? '').filter(({ id }) => !empty.has(id));
    const likely = recent.filter((message) => !isOnlyReceipt(message)).slice(0, MOST_OPENED);
    let answer;
    let since = 0;
    for (const message of likely) {
      const look = await lookIn(message);
      answer = look.answer;
      if (!look.stop) continue;
      since = message.at;
      break;
    }
    if (answer && answer !== waiting) {
      stillWaiting.delete(tab);
      return answer;
    }

    // What reads as a receipt from another application hardly ever has a code in it, and opening one
    // takes seconds. So they come last, and only if the check before this one found nothing either.
    const receipts = unsettled ? [] : recent.filter((message) => message.at >= since && isOnlyReceipt(message));
    const opening = stillWaiting.has(tab) ? receipts.slice(0, Math.max(1, MOST_OPENED - likely.length)) : [];
    for (const message of opening) {
      const look = await lookIn(message);
      if (look.answer && look.answer !== waiting) stillWaiting.delete(tab);
      if (look.answer) return look.answer;
    }
    stillWaiting.add(tab);
    if (answer) return answer;
    if (unsettled) {
      return { status: 'nothing_yet', message: `No unread message shows that the employer got this application${employer ? '' : ". Call this again with the employer's name, since the email can come from another address"}. Wait 20 seconds and check again, for up to two minutes. Finding none doesn't mean it wasn't sent, so don't submit again: ask the Applicant whether they got one, and carry on with the next job.` };
    }
    return { status: 'nothing_yet', message: `No new unread message from this site has a code or a confirmation link. ${receipts.length > opening.length ? 'Some look like receipts from other applications, so Form will open those only if the next check finds nothing else. ' : ''}Wait 20 seconds and check again, for up to two minutes.` };
  },
};
