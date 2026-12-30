/** Finds an emailed code, link or confirmation in the Applicant's Gmail, if they've turned that on. */
import { loginSite } from '../../../extension/shared/login-site.js';
import { listFacts } from '../../store/facts.js';
import { listLogins } from '../../store/logins.js';
import { readSettings } from '../../store/settings.js';
import { bareCode, refusedCodes } from './logins.js';
import { findCode, findReceipt, FRESH_MS, isFromSite, isOnlyReceipt, isReceipt, messagesFor, readFeed, realLink } from '../email.js';

/** Ids of older receipts that were opened and had no code or link in them, so they aren't opened again. @type {Set<string>} */
const empty = new Set();

/**
 * Older receipts being opened for a tab while the Bot waits, and what turned up in them.
 * @typedef {{at: number, answer: any}} Found `at` is when that message was sent
 * @typedef {{newest: number, stopped: boolean, done: Promise<Found | undefined>}} Reading
 * @type {Map<number, Reading>}
 */
const readings = new Map();
/** A code or link found in one is kept no longer than the Bot is told to look for it, and a little more. */
const KEEP_MS = 3 * 60_000;

/** @param {number} tab */
function stopReading(tab) {
  const reading = readings.get(tab);
  if (reading) reading.stopped = true;
  readings.delete(tab);
}

/**
 * Opens messages one after another without anyone waiting, until one has a code or link in it.
 * @param {number} tab @param {import('../email.js').Message[]} messages newest first
 * @param {(message: import('../email.js').Message) => Promise<{stop?: boolean, answer?: any}>} lookIn
 */
function startReading(tab, messages, lookIn) {
  stopReading(tab);
  /** @type {Reading} */
  const reading = { newest: messages[0].at, stopped: false, done: Promise.resolve(undefined) };
  const forget = () => { if (readings.get(tab) === reading) readings.delete(tab); };
  reading.done = (async () => {
    for (const message of messages) {
      if (reading.stopped || !readSettings().readEmail) break;
      // Another tab may have had it read meanwhile.
      if (empty.has(message.id)) continue;
      const { stop, answer } = await lookIn(message);
      if (answer) {
        setTimeout(forget, KEEP_MS).unref();
        return { at: message.at, answer };
      }
      if (stop) break;
    }
    forget();
    return undefined;
  })().catch(() => void forget());
  readings.set(tab, reading);
}

/** @type {import('./index.js').HostMethods} */
export const emailMethods = {
  async 'email.check'({ tab, employer }, { extension }) {
    if (!readSettings().readEmail) {
      for (const other of [...readings.keys()]) stopReading(other);
      return { status: 'turned_off', message: 'Looking for codes in Gmail is off. Only the Applicant can turn it on, with "Get emailed codes from Gmail" on the memory page (open_memory). If they use Gmail and haven\'t already said no, recommend it: codes expire quickly, and with it on you can enter them without waiting for them. Otherwise ask them for the code. Never ask for an email password or an app password.' };
    }
    const email = listFacts().find((fact) => fact.key === 'email')?.value ?? '';
    const { page, unsettled, askedAt, inbox } = await extension('internal.email.list', { email, tab });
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

    /**
     * Looks for a code or link in one message. `stop` means that no older message counts.
     * @param {import('../email.js').Message} message @param {number} [waitingTab] @returns {Promise<{stop?: boolean, answer?: any}>}
     */
    const lookIn = async (message, waitingTab) => {
      const found = { from: message.from, subject: message.subject, sentAt: new Date(message.at).toISOString() };
      const code = findCode(`${message.subject}. ${message.text}`);
      if (code && isOld(code, message)) return { stop: true, answer: waiting };
      if (code) return { stop: true, answer: { status: 'code', code, ...found, message: 'Enter this with enter_code.' } };

      // Another employer's receipt has no code in it, so it stays unread.
      if (unsettled && isReceipt(message)) return {};
      const body = await extension('internal.email.open', { account: inbox.account, id: message.id, waitingTab });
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
      if (!links.length && canWait(message)) empty.add(message.id);
      return { stop: verification };
    };

    // A receipt from before this tab's job was opened, or last submitted, can't have a code that was
    // asked for since. The two clocks can differ a little.
    const canWait = (/** @type {import('../email.js').Message} */ message) => !unsettled && askedAt !== undefined && message.at < askedAt - 60_000
      && isOnlyReceipt(message) && !findCode(`${message.subject}. ${message.text}`);
    const newest = messagesFor(messages, page ?? '').slice(0, 3);
    // The oldest ones, if they're all such receipts. Anything older than a receipt needs the receipt read first.
    let end = newest.length;
    while (end > 0 && canWait(newest[end - 1])) end--;

    // What an earlier check left to be read. It takes its place among the others by when it was sent.
    let reading = readings.get(tab);
    const finish = async () => {
      const found = await reading?.done;
      reading = undefined;
      readings.delete(tab);
      if (!found || Date.now() - found.at > FRESH_MS) return undefined;
      return found.answer.code && isOld(found.answer.code, found) ? waiting : found.answer;
    };
    let isStopped = false;
    for (const message of newest.slice(0, end)) {
      if (reading && message.at <= reading.newest) {
        const answer = await finish();
        if (answer) return answer;
      }
      if (empty.has(message.id)) continue;
      const { stop, answer } = await lookIn(message);
      if (answer || stop) stopReading(tab);
      if (answer) return answer;
      if (stop) {
        isStopped = true;
        break;
      }
    }
    const answer = isStopped ? undefined : await finish();
    if (answer) return answer;

    // Opening these takes seconds each, and the Bot waits before its next check anyway.
    const left = isStopped ? [] : newest.slice(end).filter(({ id }) => !empty.has(id));
    if (left.length) startReading(tab, left, (message) => lookIn(message, tab));
    if (unsettled) {
      return { status: 'nothing_yet', message: `No unread message shows that the employer got this application${employer ? '' : ". Call this again with the employer's name, since the email can come from another address"}. Wait 20 seconds and check again, for up to two minutes. Finding none doesn't mean it wasn't sent, so don't submit again: ask the Applicant whether they got one, and carry on with the next job.` };
    }
    return { status: 'nothing_yet', message: `No new unread message from this site has a code or a confirmation link. ${left.length ? 'Form is still reading some older ones, and the next check says what was in them. ' : ''}Wait 20 seconds and check again, for up to two minutes.` };
  },
};
