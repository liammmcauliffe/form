/** Saved Facts, one file each, so the memory page and the Bot can save at the same time. */
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { commonFact, looksSensitive } from '../../extension/shared/catalogue.js';
import { folder, readJson, writeAtomic } from './files.js';

/**
 * @typedef {{
 *   key: string, question: string, value: string, sensitive: boolean,
 *   source: 'applicant' | 'resume', updatedAt: string,
 * }} SavedFact
 */

const KEY = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_VALUE = 4000;
const MAX_QUESTION = 500;

/** Keys become file names, so nothing else is let through. @param {any} key */
function pathOf(key) {
  if (typeof key !== 'string' || !KEY.test(key)) {
    throw new FormError('bad_key', 'Use a short key made of lowercase letters, numbers and underscores, such as "notice_period".');
  }
  return join(folder('facts'), `${key}.json`);
}

/** @returns {SavedFact[]} */
export function listFacts() {
  const path = folder('facts');
  return readdirSync(path)
    .filter((name) => name.endsWith('.json') && KEY.test(name.slice(0, -5)))
    .sort()
    .flatMap((name) => readJson(join(path, name)) ?? []);
}

/**
 * @param {{key: string, question?: string, value: string, source: 'applicant' | 'resume'}} input
 * @returns {SavedFact}
 */
export function saveFact({ key, question, value, source }) {
  const path = pathOf(key);
  const common = commonFact(key);
  const existing = /** @type {SavedFact | null} */ (readJson(path));
  const asked = typeof question === 'string' ? question.trim() : '';
  const wording = common?.question || asked || existing?.question;
  const answer = typeof value === 'string' ? value.trim() : '';

  if (!wording) throw new FormError('bad_question', 'Include the question this fact answers, in plain words.');
  if (wording.length > MAX_QUESTION) throw new FormError('bad_question', `Shorten the question to ${MAX_QUESTION} characters.`);
  if (!answer) throw new FormError('bad_value', 'Include an answer to save.');
  if (answer.length > MAX_VALUE) throw new FormError('bad_value', `Shorten the answer to ${MAX_VALUE} characters.`);
  if (source !== 'applicant' && source !== 'resume') {
    throw new FormError('bad_source', 'Say whether this came from the "applicant" or the "resume".');
  }

  // The Bot's own wording counts even for a common fact, in case it picked the wrong key.
  const sensitive = Boolean(common?.sensitive || existing?.sensitive || looksSensitive(`${key} . ${asked} . ${wording}`));
  if (source !== 'applicant') {
    if (sensitive) {
      throw new FormError('sensitive_fact', 'Only the Applicant can answer this. Ask them, then save their answer with source "applicant".');
    }
    if (existing?.source === 'applicant') {
      throw new FormError('already_answered', 'The Applicant already answered this. Use their answer, or ask them before changing it.');
    }
  }

  /** @type {SavedFact} */
  const fact = { key, question: wording, value: answer, sensitive, source, updatedAt: new Date().toISOString() };
  writeAtomic(path, JSON.stringify(fact, null, 2));
  return fact;
}

/** @param {string} key */
export function removeFact(key) {
  rmSync(pathOf(key), { force: true });
}
