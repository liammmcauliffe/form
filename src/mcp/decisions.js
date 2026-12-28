/**
 * Uses what the Applicant has already decided about notices and agreements: for this job, or, for
 * privacy notices only, with the choice on Form's memory page to accept them all.
 */
import { recallDecision, saveDecision } from '../store/decisions.js';
import { readSettings } from '../store/settings.js';
import { isAgreementField, isPrivacyField, isPrivacyNotice } from './sensitive.js';

/** A notice's words, as they're remembered. @param {any} field */
const wordsOf = ({ label = '', description = '' }) => `${label}\n${description}`;

/** Whether the Applicant's choice on the memory page covers this notice. @param {any} field */
export const coveredByChoice = (field) => readSettings().acceptPrivacy && isPrivacyNotice(field);

const ACCEPTS = /^(?:yes\b|i (?:have read and )?(?:do )?(?:agree|accept|consent|acknowledge|understand|confirm)\b|(?:agreed?|accept(?:ed)?|acknowledged?|consent)\b)/i;

/** The answer that accepts a notice, or nothing if that isn't clear. @param {any} field */
function accepting({ type, options }) {
  if (type === 'checkbox') return true;
  const choices = options ?? (type === 'yes_no' ? ['Yes', 'No'] : []);
  const found = choices.filter((/** @type {string} */ option) => ACCEPTS.test(option) && !/\b(?:not|don['’]t|decline)\b/i.test(option));
  return found.length === 1 ? (type === 'multi_choice' ? found : found[0]) : undefined;
}

/** Kept in place of a signature, which is never saved. */
const SIGNED = 'signed';
const isTyped = (/** @type {any} */ { type }) => !['checkbox', 'yes_no', 'choice', 'multi_choice'].includes(type);

/** What to answer a notice or an agreement with, without asking again. @param {any} field @param {string | undefined} job @returns {{value?: any, why: string} | undefined} */
export function decided(field, job) {
  if (!isAgreementField(field) && !isPrivacyField(field)) return undefined;
  const before = recallDecision(job, wordsOf(field));
  if (before?.answer === SIGNED) return { why: 'The Applicant already agreed to sign this for this job, so don\'t ask again. Sign it with their known initials or name.' };
  if (before) return { value: before.answer, why: 'The Applicant already decided this for this job.' };
  // Declining something optional isn't Form's to undo, so only what's needed to apply is accepted.
  const value = field.required && coveredByChoice(field) ? accepting(field) : undefined;
  return value === undefined ? undefined : { value, why: 'The Applicant chose to accept every privacy notice.' };
}

/** Remembers the notices and agreements among answers the page took. @param {any[]} fields @param {{field: string, value: any}[]} answers @param {any[]} results @param {string | undefined} job */
export function rememberDecisions(fields, answers, results, job) {
  for (const [index, { field: id, value }] of answers.entries()) {
    const field = fields.find((candidate) => candidate.id === id);
    if (field && results[index]?.status === 'filled' && (isAgreementField(field) || isPrivacyField(field))) saveDecision(job, wordsOf(field), isAgreementField(field) && isTyped(field) ? SIGNED : value);
  }
}

/** Says which notices are settled, so the Bot doesn't ask again. @param {any} result */
export function markDecisions(result) {
  for (const form of [result, result?.form]) {
    if (!Array.isArray(form?.fields)) continue;
    for (const field of form.fields) {
      const settled = field.agreement || field.privacy ? decided(field, form.jobUrl) : undefined;
      if (settled) field.decided = settled;
    }
    delete form.jobUrl;
  }
  return result;
}

/** The notice each tab last stopped at, for when the Applicant's Yes comes back. @type {Map<number, {job: string | undefined, notice: string}>} */
const asked = new Map();

/**
 * Presses something that accepts a notice. When the Applicant has already settled that notice, it
 * goes ahead. Otherwise the reply says to ask.
 * @param {import('./link.js').Link} link @param {string} method @param {any} input @param {{timeoutMs?: number}} [options]
 */
export async function pressWithNotice(link, method, input, options) {
  const before = asked.get(input.tab);
  if (input.noticeAccepted === true && before) saveDecision(before.job, before.notice, true);
  let result = /** @type {any} */ (await link.request(method, input, options));
  // Another notice can follow the first.
  for (let tries = 0; tries < 2 && result.status === 'needs_applicant' && result.notice && !input.noticeAccepted; tries++) {
    const { notice, form } = result;
    const field = { label: notice, type: 'checkbox' };
    if (!recallDecision(form?.jobUrl, notice) && !coveredByChoice(field)) break;
    result = await link.request(method, { ...input, noticeAccepted: notice }, options);
    result.noticeAccepted = { notice, why: recallDecision(form?.jobUrl, notice) ? 'The Applicant already accepted this for this job.' : 'The Applicant chose to accept every privacy notice.' };
  }
  if (result.status === 'needs_applicant' && result.notice) asked.set(input.tab, { job: result.form?.jobUrl, notice: result.notice });
  else asked.delete(input.tab);
  delete result.notice;
  return result;
}
