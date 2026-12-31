/** What Form knows about the Application in each tab: whether it was sent, and what the page showed before. */
import { askHost } from './host.js';

/**
 * Kept in session storage because Chrome can restart the service worker.
 * - `sent`: 'pressing' is written before a submit button is pressed, so a restart can't lead to a second press.
 *   'checking' means a check for a person appeared afterwards; passing it can finish the submission by itself.
 * - `pressedAt`: when submit was last pressed. Only an email that came after it can be about this application.
 * - `codeAsked`: the site wanted an emailed code after submit was pressed, so "Verify" may be what sends the application.
 * - `ready`: everything is filled in and the Applicant is the one to submit it.
 * - `firstAccess`: Chrome's lastAccessed when Form opened a background tab. Cleared before a button press.
 * - `refusals` and `step`: what the page said was missing, and which step it was on, just before submit was pressed.
 * - `jobUrl`: the address the job was opened with, which says which job this is on every later page.
 * - `openedAt`: when Form opened the job, in this tab or the one that led to it. No email from before then was asked for here.
 * - `jobCountry`: 'US' once a page in this tab said the job is there. The form itself often doesn't say.
 * - `addresses` and `confirmations`: what the page showed while the Application Form was still there.
 *
 * @typedef {{
 *   filled?: string[],
 *   sent?: 'pressing' | 'checking' | 'submitted' | 'unclear',
 *   ready?: boolean,
 *   firstAccess?: number,
 *   evidence?: string,
 *   addresses?: string[],
 *   confirmations?: string[],
 *   codeSent?: boolean,
 *   codeAsked?: boolean,
 *   pressedAt?: number,
 *   refusals?: string[],
 *   step?: number,
 *   jobUrl?: string,
 *   openedAt?: number,
 *   jobCountry?: string,
 * }} TabRecord
 */

const keyOf = (/** @type {number} */ tab) => `form.submission.${tab}`;

/** @param {number} tab @returns {Promise<TabRecord>} */
export async function recordOf(tab) {
  const key = keyOf(tab);
  return /** @type {TabRecord} */ ((await chrome.storage.session.get(key))[key] ?? {});
}

/** Call it inside inTab, so changes to one tab never overlap. @param {number} tab @param {TabRecord} changes */
export async function updateRecord(tab, changes) {
  const record = { ...(await recordOf(tab)), ...changes };
  await chrome.storage.session.set({ [keyOf(tab)]: record });
  return record;
}

const CONFIRMATION_ADDRESS = /^(application[-_]?)?(confirm(ation|ed)|thank[-_]?(s|you)|success(ful)?|submitted|completed?)$/i;

/** @param {string} address */
const confirmingParts = (address) => {
  const { pathname, hash } = new URL(address);
  return `${pathname}/${hash.slice(1)}`.split('/').filter((part) => CONFIRMATION_ADDRESS.test(part));
};

/**
 * What shows the site accepted the Application, now that its form is gone.
 * Anything already there beside the form proves nothing.
 *
 * @param {{isApplication: boolean, confirmations: string[], address: string, isBroken: boolean}[]} frames
 * @param {TabRecord} before
 */
export function evidenceIn(frames, before) {
  if (!frames.length || frames.some((frame) => frame.isApplication)) return undefined;
  const words = frames.flatMap((frame) => frame.confirmations).find((line) => !before.confirmations?.includes(line));
  if (words) return `The page says: "${words.slice(0, 300)}"`;
  const old = (before.addresses ?? []).flatMap(confirmingParts);
  const { address } = frames.find((frame) => !frame.isBroken && confirmingParts(frame.address).some((part) => !old.includes(part))) ?? {};
  return address && `The site moved to its confirmation page: ${address.split(/[?#]/)[0]}`;
}

/**
 * What shows the site accepted the Application even though the page still asks things. Workday
 * goes back to its job search, with an offer to make an account on top.
 *
 * @param {{address: string, isBroken: boolean, dialogs?: string[]}[]} frames @param {TabRecord} before
 */
export function proofIn(frames, before) {
  // Workday adds this number to the address only once it has the application.
  if (frames.some(({ address, isBroken }) => !isBroken && new URL(address).searchParams.get('Job_Application_ID'))) {
    return 'Workday gave the application its own number.';
  }
  const words = frames.flatMap((frame) => frame.dialogs ?? []).find((line) => !before.confirmations?.includes(line));
  return words && `The page says: "${words.slice(0, 300)}"`;
}

/** What the page says is missing, and the step it's on. @param {any[]} frames */
export const progressOf = (frames) => ({
  refusals: frames.flatMap((frame) => frame.refusals ?? []),
  step: frames.map((frame) => frame.step).find((step) => step !== undefined),
});

/**
 * What shows the site did not take the Application: it still asks its questions, and names one that's
 * missing or went back a step. @param {any[]} frames @param {TabRecord} before @returns {string | undefined}
 */
export function refusalIn(frames, before) {
  const asking = frames.filter((frame) => frame.isApplication);
  if (!asking.length || !before.refusals) return undefined;
  const now = progressOf(asking);
  const words = now.refusals.find((line) => !before.refusals?.includes(line));
  if (words) return words;
  return now.step !== undefined && before.step !== undefined && now.step < before.step ? `It went back to step ${now.step}.` : undefined;
}

/**
 * Whether an emailed code may be the last thing before the application is sent, because submit was
 * pressed, or was left for the Applicant to press. @param {TabRecord} record
 */
export const maySendCode = ({ codeAsked, sent, ready }) => Boolean(codeAsked || sent || ready);

/** @param {any} button @param {{isApplication: boolean, wasApplication: boolean, mayBeSent: boolean}} place */
function settleKind({ kind, sends, link, opens, verifies, calendar }, { isApplication, wasApplication, mayBeSent }) {
  if (calendar) return 'other';
  // Before anything was submitted, "Verify" beside an emailed code is only a step on the way.
  if (verifies) return mayBeSent ? 'unknown' : 'sign_in';
  if (kind === 'apply') {
    // A job page can have questions of its own, such as SAP's job alerts. A link or a menu there only leads to the application.
    if ((link || opens) && isApplication && !sends) return 'start';
    if (isApplication) return 'submit';
    // After the questions, a bare "Apply" could be the last step of a review page.
    return wasApplication && !link ? 'unknown' : 'start';
  }
  if (kind === 'finish') return isApplication || wasApplication ? 'submit' : 'unknown';
  if (kind === 'unknown') return isApplication || wasApplication || sends ? 'unknown' : 'other';
  return kind;
}

/**
 * Finishes reading a form: settles what each button does, and notes when the
 * Application was submitted, whoever pressed the button.
 *
 * @param {any} form @returns {Promise<any>}
 */
export async function noteApplication({ application: frames = [], buttons = [], ...form }) {
  let record = await recordOf(form.tab);
  const isApplication = frames.some((/** @type {any} */ frame) => frame.isApplication);
  const main = frames.find((/** @type {any} */ frame) => frame.id === '0-frame');
  const pathTitle = URL.canParse(form.url) && (!form.title || form.title === form.url || form.title === new URL(form.url).pathname);
  const heading = main?.pageHeading || frames.find((/** @type {any} */ frame) => frame.isApplication && frame.pageHeading)?.pageHeading;
  const place = { isApplication, wasApplication: Boolean(record.addresses) };
  const proof = record.addresses && record.sent !== 'submitted' ? proofIn(frames, record) : undefined;
  if (proof) record = await updateRecord(form.tab, { sent: 'submitted', evidence: proof });
  else if (isApplication) {
    const confirmations = frames.flatMap((/** @type {any} */ frame) => frame.confirmations);
    record = await updateRecord(form.tab, {
      addresses: frames.map((/** @type {any} */ frame) => frame.address),
      confirmations,
    });
  } else if (record.addresses && record.sent !== 'submitted') {
    const evidence = evidenceIn(frames, record);
    if (evidence) record = await updateRecord(form.tab, { sent: 'submitted', evidence });
  }
  // The page can show what's wrong only after Form stopped watching. Nothing was sent, so it can be fixed.
  if ((record.sent === 'unclear' || record.sent === 'pressing') && refusalIn(frames, record)) {
    record = await updateRecord(form.tab, { sent: undefined });
  }
  const jobCountry = frames.find((/** @type {any} */ frame) => frame.jobCountry)?.jobCountry;
  if (jobCountry && record.jobCountry !== jobCountry) record = await updateRecord(form.tab, { jobCountry });
  const mayBeSent = maySendCode(record);
  const settled = buttons.map((/** @type {any} */ button) => ({ button, kind: settleKind(button, { ...place, mayBeSent }) }));
  const mayBeLast = (/** @type {{button: any, kind: string}} */ { button, kind }) =>
    button.unproven && (kind === 'next' || kind === 'start') && (isApplication || place.wasApplication);
  /** "By applying, you agree" says nothing about a button that only opens the application. */
  const accepts = (/** @type {{button: any, kind: string}} */ { button, kind }) => button.implicitConsent && !(button.onSubmit && kind === 'start');
  // With Auto-submit off, a button that may send the application is the Applicant's to press.
  const maySend = settled.some(mayBeLast) && (await askHost('settings.read').then(({ autoSubmit }) => autoSubmit === true, () => false));
  return {
    ...form,
    ...(main?.step && { step: main.step }),
    ...(pathTitle && heading && { title: heading }),
    ...(main?.applicationHeading && !form.login?.length && /^sign in(?:\s*[-|].*)?$/i.test(form.title) && { title: main.applicationHeading }),
    ...(main?.resumeReview && { dialog: main.resumeReview }),
    ...(main?.problem && { pageProblem: main.problem }),
    buttons: settled.map((/** @type {{button: any, kind: string}} */ item) => ({
      id: item.button.id,
      label: item.button.label,
      ...(item.button.emptySection && item.kind === 'add' && { emptySection: true }),
      ...(item.button.required && { required: true }),
      ...(accepts(item) && { implicitConsent: true }),
      ...(item.button.privacy && (accepts(item) || !item.button.implicitConsent) && { privacy: true, description: item.button.description }),
      ...(/\b(?:read and accept|agree to|accept)\b.*\bprivacy (?:consent )?(?:statement|policy|notice|agreement)\b/i.test(item.button.label) && { privacy: true }),
      kind: mayBeLast(item) && !maySend ? 'unknown' : item.kind,
      ...(mayBeLast(item) && { mayBeLast: true }),
      ...(item.button.disabled && { disabled: true }),
      ...(item.button.calendar && { calendar: true }),
    })),
    ...(record.jobUrl && { jobUrl: record.jobUrl }),
    ...(record.jobCountry && { jobCountry: record.jobCountry }),
    ...(record.sent === 'submitted' && { submitted: true, evidence: record.evidence }),
  };
}
