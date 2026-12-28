/** What was sent for each job, one file each, so the Applicant can prepare for an interview after the posting is gone. */
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { looksSensitive } from '../../extension/shared/catalogue.js';
import { companyName, postingKey } from '../shared/postings.js';
import { folder, readJson, writeAtomic } from './files.js';

/**
 * @typedef {{question: string, answer: string}} Written
 * @typedef {{
 *   url: string, employer: string, job: string, posting?: string, letter?: string,
 *   answers?: Written[], savedAt: string, updatedAt: string,
 * }} SavedJob
 */

const FILE = /^[a-f\d]{32}\.json$/;

/** The same posting reached through different links is one job. @param {string} url */
function pathOf(url) {
  const key = /^https?:/i.test(url) ? postingKey(url) : '';
  if (!key) throw new FormError('bad_address', "Use the full http(s) address of the job on the employer's site.");
  return join(folder('jobs'), `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`);
}

/**
 * Anything left out keeps what was saved before.
 * @param {{url: string, employer: string, job: string, posting?: string, letter?: string, answers?: Written[]}} input
 * @returns {{job: SavedJob, leftOut: string[]}}
 */
export function saveJob({ url, employer, job, posting, letter, answers }) {
  const path = pathOf(url);
  const before = /** @type {SavedJob | null} */ (readJson(path));
  const now = new Date().toISOString();
  // Pay, visa status and the like stay in Memory, where the Applicant can see and change them.
  const leftOut = (answers ?? []).filter(({ question }) => looksSensitive(question)).map(({ question }) => question);
  const written = answers?.filter(({ question }) => !leftOut.includes(question));
  /** @type {SavedJob} */
  const saved = {
    url, employer, job,
    posting: posting?.trim() || before?.posting,
    letter: letter?.trim() || before?.letter,
    answers: written ?? before?.answers,
    savedAt: before?.savedAt ?? now,
    updatedAt: now,
  };
  writeAtomic(path, JSON.stringify(saved, null, 2));
  return { job: saved, leftOut };
}

/** Newest first. @param {string} [employer] @returns {SavedJob[]} */
export function listJobs(employer) {
  const path = folder('jobs');
  const wanted = employer === undefined ? '' : companyName(employer);
  return readdirSync(path)
    .filter((name) => FILE.test(name))
    .flatMap((name) => /** @type {SavedJob[]} */ (readJson(join(path, name)) ?? []))
    .filter((saved) => ` ${companyName(saved.employer)} `.includes(wanted && ` ${wanted} `))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
