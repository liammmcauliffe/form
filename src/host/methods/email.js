/** Finds an emailed code, link or confirmation in the Applicant's Gmail, if they've turned that on. */
import { loginSite } from '../../../extension/shared/login-site.js';
import { listFacts } from '../../store/facts.js';
import { listLogins } from '../../store/logins.js';
import { readSettings } from '../../store/settings.js';
import { bareCode, refusedCodes } from './logins.js';
import { findCode, findReceipt, isFromSite, isReceipt, messagesFor, readFeed, realLink } from '../email.js';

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
    for (const message of messagesFor(messages, page ?? '').slice(0, 3)) {
      const found = { from: message.from, subject: message.subject, sentAt: new Date(message.at).toISOString() };
      const code = findCode(`${message.subject}. ${message.text}`);
      if (code && isOld(code, message)) return waiting;
      if (code) return { status: 'code', code, ...found, message: 'Enter this with enter_code.' };

      // Another employer's receipt has no code in it, so it stays unread.
      if (unsettled && isReceipt(message)) continue;
      const body = await extension('internal.email.open', { account: inbox.account, id: message.id });
      // A reissued code can invalidate every earlier message.
      const verification = /\b(?:verification code|security code|passcode|one.time (?:code|password)|(?:confirm|verify) your identity)\b/i.test(message.subject);
      if (!body) {
        if (verification) break;
        continue;
      }
      const inside = findCode(body.text);
      if (inside && isOld(inside, message)) return waiting;
      if (inside) return { status: 'code', code: inside, ...found, message: 'Enter this with enter_code.' };
      const link = body.links.map(realLink).find((/** @type {string} */ url) => URL.canParse(url) && origins.has(loginSite(url) ?? '')
        && (!shared || loginSite(page) === loginSite(url)) && isFromSite(message, url)
        && (/verif|confirm|activat|validat|regist/i.test(url) || (/password|reset|forgot/i.test(url) ? locked.has(loginSite(url) ?? '') : /token/i.test(url))));
      if (link) return { status: 'link', url: link, ...found, message: 'Give this whole link to confirm_account.' };
      if (verification) break;
    }
    if (unsettled) {
      return { status: 'nothing_yet', message: `No unread message shows that the employer got this application${employer ? '' : ". Call this again with the employer's name, since the email can come from another address"}. Wait 20 seconds and check again, for up to two minutes. Finding none doesn't mean it wasn't sent, so don't submit again: ask the Applicant whether they got one, and carry on with the next job.` };
    }
    return { status: 'nothing_yet', message: 'No new unread message from this site has a code or a confirmation link. Wait 20 seconds and check again, for up to two minutes.' };
  },
};
