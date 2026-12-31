import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { folder, readJson, writeAtomic } from '../store/files.js';
/**
 * Uses what the Applicant has already decided about notices and agreements: for this job, or, for
 * privacy notices only, with the choice on Form's memory page to accept them all.
 */
import { recallDecision, saveDecision } from '../store/decisions.js';
import { readSettings } from '../store/settings.js';
import { needsDecision, isAgreementField, isPrivacyField, isPrivacyNotice } from './sensitive.js';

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

/** Only a standalone affirmative checkbox. Extra clauses require a fresh decision.
 * @param {any} field */
function permission(field) {
  if (!field.required || field.type !== 'checkbox' || field.initiallyChecked || field.options?.length ||
      field.description?.trim() || isAgreementField(field)) return;
  const label = String(field.label).trim().replace(/[.*\s]+$/, '');
  if (/^I (?:agree|consent) to (?:my interview being recorded|interview recording|the recording of my interview)$/i.test(label)) return 'allowRecording';
  if (/^I (?:agree|consent) to (?:AI (?:screening|evaluation)(?: of my application)?|the use of AI to (?:screen|evaluate) my application)$/i.test(label)) return 'allowAI';
  if (/^I (?:agree|consent) to (?:a )?background check$/i.test(label)) return 'allowBackground';
}

/** What to answer a notice or an agreement with, without asking again. @param {any} field @param {string | undefined} job @returns {{value?: any, why: string} | undefined} */
export function decided(field, job) {
  if (!needsDecision(field)) return undefined;
  const before = recallDecision(job, wordsOf(field));
  if (before?.answer === SIGNED) return { why: 'The Applicant already agreed to sign this for this job, so don\'t ask again. Sign it with their known initials or name.' };
  if (before) return { value: before.answer, why: 'The Applicant already decided this for this job.' };
  const choice = permission(field);
  if (choice && readSettings()[choice]) return { value: true, why: 'The Applicant enabled this permission in Memory.' };
  // Declining something optional isn't Form's to undo, so only what's needed to apply is accepted.
  const value = field.required && coveredByChoice(field) ? accepting(field) : undefined;
  return value === undefined ? undefined : { value, why: 'The Applicant chose to accept every privacy notice.' };
}

/** Remembers the notices and agreements among answers the page took. @param {any[]} fields @param {{field: string, value: any}[]} answers @param {any[]} results @param {string | undefined} job */
export function rememberDecisions(fields, answers, results, job) {
  for (const [index, { field: id, value }] of answers.entries()) {
    const field = fields.find((candidate) => candidate.id === id);
    if (field && results[index]?.status === 'filled' && needsDecision(field)) saveDecision(job, wordsOf(field), isAgreementField(field) && isTyped(field) ? SIGNED : value);
  }
}

/** Says which notices are settled, so the Bot doesn't ask again. @param {any} result */
export function markDecisions(result) {
  for (const form of [result, result?.form]) {
    if (!Array.isArray(form?.fields)) continue;
    for (const field of form.fields) {
      const settled = field.agreement || field.privacy || field.consentTypes ? decided(field, form.jobUrl) : undefined;
      delete field.initiallyChecked;
      if (settled) field.decided = settled;
    }
    delete form.jobUrl;
  }
  return result;
}

/**
 * Presses something that accepts a notice. When the Applicant has already settled that notice, it
 * goes ahead. Otherwise the reply says to ask.
 * @param {import('./link.js').Link} link @param {string} method @param {any} input @param {{timeoutMs?: number}} [options]
 */
export async function pressWithNotice(link, method, input, options) {
  // Separate CLI calls have no shared process. Keep the unanswered prompt beside the decisions.
  const pending = join(folder('decisions'), `pending-${input.tab}.json`);
  const action = JSON.stringify([method, input.button, input.mode]);
  const before = input.noticeAccepted && readJson(pending);
  rmSync(pending, { force: true });
  if (input.noticeAccepted) {
    const form = /** @type {any} */ (await link.request('form.read', { tab: input.tab }));
    if (!before?.notice || before.action !== action || !before.job || before.job !== (form.jobUrl ?? form.url)) {
      return { status: 'needs_applicant', form, message: 'No matching notice for this action and job. Check the page again before continuing.' };
    }
  }
  const request = before ? { ...input, noticeAccepted: before.notice } : input;
  let result = /** @type {any} */ (await link.request(method, request, options));
  if (before && !result.notice) saveDecision(before.job, before.notice, true);
  // Another notice can follow the first.
  for (let tries = 0; tries < 2 && result.status === 'needs_applicant' && result.notice && !input.noticeAccepted; tries++) {
    const { notice, form } = result;
    const field = { label: notice, type: 'checkbox' };
    const prior = recallDecision(form?.jobUrl, notice);
    if (prior ? prior.answer !== true : !coveredByChoice(field)) break;
    result = await link.request(method, { ...input, noticeAccepted: notice }, options);
    result.noticeAccepted = { notice, why: prior ? 'The Applicant already accepted this for this job.' : 'The Applicant chose to accept every privacy notice.' };
  }
  if (result.status === 'needs_applicant' && result.notice) {
    const job = result.form?.jobUrl ?? result.form?.url;
    writeAtomic(pending, JSON.stringify({ job, action, notice: result.notice }));
  }
  delete result.notice;
  return result;
}
