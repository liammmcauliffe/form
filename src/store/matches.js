/**
 * Matches: how the Bot answered an exact question from a Saved Fact, so Form can answer
 * it by itself next time. One file each, because several chats can save at once.
 */
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { looksSensitive } from '../../extension/shared/catalogue.js';
import { folder, readJson, writeAtomic } from './files.js';

/**
 * @typedef {{label: string, type: string, options?: string[], optionsTotal?: number, description?: string}} Question
 * @typedef {import('./facts.js').SavedFact} SavedFact
 */

const MAX_ANSWER = 200;
/** What these ask about depends on the rest of the page or on the job, so the same words can need another answer. */
const DEPENDS = /\b(above|below|previous|following|if (yes|no|so|you|not)|please (explain|specify)|locat(ed|ion)|this country|salary|pay|compensation|why|worked|employed|applied|interviewed|relat(ed|ives?|ions?|ionships?)|family|friends?)\b/i;

/** @param {string | undefined} text */
const plain = (text) => String(text ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** The same words with the same choices and help are the same question. @param {Question} question */
function pathOf({ label, type, options, optionsTotal, description }) {
  const same = JSON.stringify([plain(label), type, (options ?? []).map(plain), optionsTotal ?? null, plain(description)]);
  return join(folder('matches'), `${createHash('sha256').update(same).digest('hex').slice(0, 32)}.json`);
}

/** @param {Question} question */
const isClear = ({ label, type }) => type !== 'date' && plain(label).split(' ').length >= 3 && !DEPENDS.test(label);

/**
 * The answer given before, as long as the fact behind it hasn't changed since.
 * @param {Question} question @param {Map<string, SavedFact>} facts
 */
export function recallMatch(question, facts) {
  if (!isClear(question)) return undefined;
  const match = readJson(pathOf(question));
  const fact = match && facts.get(match.fact);
  return fact && fact.key !== 'salary_expectation' && fact.value === match.factValue ? { value: match.answer, fact: fact.key } : undefined;
}

/**
 * Remembers an answer the page accepted. Without a fact, it only forgets an older, different answer.
 * @param {Question} question @param {any} answer @param {SavedFact | undefined} fact
 */
export function learnMatch(question, answer, fact) {
  const path = pathOf(question);
  const known = readJson(path);
  if (known && JSON.stringify(known.answer) !== JSON.stringify(answer)) rmSync(path, { force: true });
  if (!fact || !isClear(question) || JSON.stringify(answer).length > MAX_ANSWER || [answer].flat().every((part) => part === '' || part === false)) return;
  // A question only the Applicant can answer can't be settled by something read in a résumé.
  if (looksSensitive(question.label) && fact.source !== 'applicant') return;
  writeAtomic(path, JSON.stringify({ question: question.label, answer, fact: fact.key, factValue: fact.value }, null, 2));
}
