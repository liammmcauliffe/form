/** Open Handoffs, one file each. A Handoff is removed once it's dealt with. */
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { folder, readJson, writeAtomic } from './files.js';

/**
 * `tab` only means something together with `session`, because Chrome reuses tab
 * numbers after a restart. `check` names the CAPTCHA Form saw, if it saw one, or the
 * kind of login that's filled in and waiting to be pressed. `answer` is what the Applicant said on one
 * of Form's own pages. With `sendWhenSolved`, Form sends the application as soon as its CAPTCHA is
 * solved, and `result` says how that went.
 *
 * @typedef {{
 *   id: string, tab: number, session: string, url: string,
 *   reason: 'captcha' | 'sign_in' | 'question' | 'agreement' | 'other', note: string, question: string | null,
 *   choices: string[] | null, sendWhenSolved: boolean,
 *   answer: string | null, result: {status: string, message?: string, evidence?: string} | null,
 *   employer: string, job: string, check: string | null, createdAt: string, updatedAt: string,
 * }} Handoff
 */

const ID = /^[0-9a-f]{8}$/;
const REASONS = ['captcha', 'sign_in', 'question', 'agreement', 'other'];

/** Ids become file names, so nothing else is let through. @param {any} id */
function pathOf(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw gone();
  return join(folder('handoffs'), `${id}.json`);
}

const gone = () => new FormError('handoff_gone', "That Handoff isn't on the list any more. Call list_handoffs to see what's open.");

/** @param {any} value @param {string} name @param {number} limit */
function text(value, name, limit) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) throw new FormError('bad_handoff', `Include the ${name}.`);
  if (clean.length > limit) throw new FormError('bad_handoff', `Shorten the ${name} to ${limit} characters.`);
  return clean;
}

/** Oldest first. @returns {Handoff[]} */
export function listHandoffs() {
  const path = folder('handoffs');
  return readdirSync(path)
    .filter((name) => name.endsWith('.json') && ID.test(name.slice(0, -5)))
    .flatMap((name) => readJson(join(path, name)) ?? [])
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** @param {Handoff} handoff */
function write(handoff) {
  writeAtomic(pathOf(handoff.id), JSON.stringify(handoff, null, 2));
  return handoff;
}

/** Saves a Handoff. A tab has at most one, so setting it aside again updates it. @param {any} input @returns {Handoff} */
export function saveHandoff({ tab, session, url, reason, note, question, employer, job, check, choices, sendWhenSolved }) {
  if (!REASONS.includes(reason)) throw new FormError('bad_handoff', 'Give the reason as "captcha", "sign_in", "question", "agreement" or "other".');
  const now = new Date().toISOString();
  const existing = listHandoffs().find((handoff) => handoff.tab === tab && handoff.session === session);
  const offered = Array.isArray(choices) ? choices.map((choice) => text(choice, 'choice', 200)) : [];
  if (offered.length > 12) throw new FormError('bad_handoff', 'Offer up to 12 choices.');
  return write({
    id: existing?.id ?? randomUUID().slice(0, 8),
    tab,
    session,
    url,
    reason,
    note: text(note, 'note', 1000),
    question: reason === 'question' || reason === 'agreement' ? text(question, 'question', 1000) : null,
    choices: reason === 'agreement' ? ['Yes', 'No'] : reason === 'question' && offered.length > 1 ? [...new Set(offered)] : null,
    sendWhenSolved: reason === 'captcha' && sendWhenSolved === true,
    // Asked again, so an earlier answer no longer counts.
    answer: null,
    result: null,
    employer: text(employer, 'employer', 200),
    job: text(job, 'job', 200),
    check: check ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
}

/** Points a Handoff at the tab its application was reopened in. @param {string} id @param {{tab: number, session: string}} place */
export function moveHandoff(id, { tab, session }) {
  const handoff = /** @type {Handoff | null} */ (readJson(pathOf(id)));
  if (!handoff) throw gone();
  return write({ ...handoff, tab, session, updatedAt: new Date().toISOString() });
}

/** @param {string} id @param {Partial<Handoff>} changes */
function change(id, changes) {
  const handoff = /** @type {Handoff | null} */ (readJson(pathOf(id)));
  if (!handoff) throw gone();
  return write({ ...handoff, ...changes, updatedAt: new Date().toISOString() });
}

/** The Applicant's answer, given on one of Form's own pages. @param {string} id @param {any} answer */
export function answerHandoff(id, answer) {
  const handoff = listHandoffs().find((candidate) => candidate.id === id);
  if (!handoff) throw gone();
  if (handoff.reason !== 'question' && handoff.reason !== 'agreement') throw new FormError('bad_answer', "This one isn't waiting for an answer.");
  const given = text(answer, 'answer', 4000);
  // A question's choices are only the likely answers.
  if (handoff.reason === 'agreement' && !handoff.choices?.includes(given)) throw new FormError('bad_answer', 'Answer Yes or No.');
  return change(id, { answer: given });
}

/** How sending went, once the CAPTCHA was solved. @param {string} id @param {Handoff['result']} result */
export const finishHandoff = (id, result) => change(id, { result });

/** Whether this still waits for the Applicant. @param {Handoff} handoff */
export const needsApplicant = ({ answer, result }) => !answer && !result;

/** @param {string} id */
export function removeHandoff(id) {
  const path = pathOf(id);
  if (!existsSync(path)) throw gone();
  rmSync(path, { force: true });
}
