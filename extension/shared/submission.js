/** What Form knows about the Application in each tab: whether it was sent, and what the page showed before. */
import { askHost } from './host.js';

/**
 * Kept in session storage because Chrome can restart the service worker.
 * - `sent`: 'pressing' is written before a submit button is pressed, so a restart can't lead to a second press.
 *   'checking' means a check for a person appeared afterwards; passing it can finish the submission by itself.
 * - `ready`: everything is filled in and the Applicant is the one to submit it.
 * - `addresses` and `confirmations`: what the page showed while the Application Form was still there.
 *
 * @typedef {{
 *   sent?: 'pressing' | 'checking' | 'submitted' | 'unclear',
 *   ready?: boolean,
 *   evidence?: string,
 *   addresses?: string[],
 *   confirmations?: string[],
 *   codeSent?: boolean,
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

/** @param {any} button @param {{isApplication: boolean, wasApplication: boolean}} place */
function settleKind({ kind, sends, link }, { isApplication, wasApplication }) {
  if (kind === 'apply') {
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
  const settled = buttons.map((/** @type {any} */ button) => ({ button, kind: settleKind(button, place) }));
  const mayBeLast = (/** @type {{button: any, kind: string}} */ { button, kind }) =>
    button.unproven && (kind === 'next' || kind === 'start') && (isApplication || place.wasApplication);
  // With Auto-submit off, a button that may send the application is the Applicant's to press.
  const maySend = settled.some(mayBeLast) && (await askHost('settings.read').then(({ autoSubmit }) => autoSubmit === true, () => false));
  return {
    ...form,
    buttons: settled.map((/** @type {{button: any, kind: string}} */ item) => ({
      id: item.button.id,
      label: item.button.label,
      kind: mayBeLast(item) && !maySend ? 'unknown' : item.kind,
      ...(mayBeLast(item) && { mayBeLast: true }),
      ...(item.button.disabled && { disabled: true }),
    })),
    ...(record.sent === 'submitted' && { submitted: true, evidence: record.evidence }),
  };
}
