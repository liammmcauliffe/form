/**
 * What the Applicant decided about a notice or an agreement, for one job and its exact wording. If the
 * words change, or it's another job, it's a new decision.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { postingKey } from '../shared/postings.js';
import { folder, readJson, writeAtomic } from './files.js';

/** @typedef {{url: string, text: string, answer: any, decidedAt: string}} Decision */

const plain = (/** @type {string} */ text) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** @param {string} url @param {string} text */
function pathOf(url, text) {
  const key = postingKey(url);
  if (!key || !plain(text)) return null;
  return join(folder('decisions'), `${createHash('sha256').update(JSON.stringify([key, plain(text)])).digest('hex').slice(0, 32)}.json`);
}

/** @param {string | undefined} url the job's address @param {string} text the notice's words @returns {Decision | null} */
export function recallDecision(url, text) {
  const path = url ? pathOf(url, text) : null;
  return path ? readJson(path) : null;
}

/** @param {string | undefined} url @param {string} text @param {any} answer */
export function saveDecision(url, text, answer) {
  const path = url ? pathOf(url, text) : null;
  if (path && url) writeAtomic(path, JSON.stringify({ url, text: text.slice(0, 4000), answer, decidedAt: new Date().toISOString() }, null, 2));
}
