/** Works out, before any application is opened, what a batch of them will ask that Form can't answer yet. */
import { listFacts } from '../store/facts.js';
import { recallMatch } from '../store/matches.js';
import { reader } from './autofill.js';
import { answerKnown, optionsOf, plain } from './known-questions.js';
import { isAgreementField, isPrivacyField, needsFact, onlyAcknowledges } from './sensitive.js';
import { looksSensitive } from '../../extension/shared/catalogue.js';

const MOST_OPTIONS = 15;
const FILES = /\b(?:resume|cv|cover letter)\b/i;

/**
 * - `ask`: about the Applicant, so only they or the résumé can say
 * - `write`: the Bot writes it from what's known
 * - `check`: likely in the résumé or the saved facts under other words
 * - `document`: a file the Applicant may not have given Form
 * @typedef {'ask' | 'write' | 'check' | 'document'} Kind
 */

/** @param {import('./postings.js').Question} question @returns {Kind} */
function kindOf({ label, type }) {
  if (type === 'file') return 'document';
  if ((looksSensitive(label) || needsFact(label)) && !onlyAcknowledges(label)) return 'ask';
  if (type === 'long_text' || /^(?:why|describe|tell us|what (?:interests|excites|motivates))\b/i.test(label)) return 'write';
  return 'check';
}

/** @param {{employer: string, posting: import('./postings.js').Posting}[]} jobs */
export function forecast(jobs) {
  const facts = new Map(listFacts().map((item) => [item.key, item]));
  const { fact } = reader(facts);
  /** @type {Map<string, {kind: Kind, question: string, type: string, options?: string[], optionsTotal?: number, required: boolean, jobs: number, employers: string[]}>} */
  const open = new Map();
  let answered = 0;
  let decisions = 0;
  let seen = 0;
  for (const { employer, posting } of jobs) {
    if (posting.status !== 'open' || !posting.questions) continue;
    seen++;
    const counted = new Set();
    const labels = posting.questions.map(({ label }) => plain(label));
    for (const question of posting.questions) {
      if (question.type === 'file' && FILES.test(plain(question.label))) continue;
      const field = { id: '', value: '', ...question };
      // Notices and signatures are decided one job at a time.
      if (isAgreementField(field) || isPrivacyField(field)) {
        decisions++;
        continue;
      }
      if (answerKnown(field, { fact, labels, employers: [], workedAt: [] }) ?? recallMatch({ ...field, options: optionsOf(field) }, facts)) {
        answered++;
        continue;
      }
      // An optional box that isn't about anything in particular isn't worth a question.
      const kind = kindOf(question);
      if (!question.required && kind !== 'ask') continue;
      // The same question in the employer's own name is still the same question.
      const name = plain(employer);
      const same = JSON.stringify([question.type, plain(question.label).replaceAll(name || '\0', 'us'), (question.options ?? []).map(plain).sort()]);
      const known = open.get(same);
      if (known) {
        if (!counted.has(same)) known.jobs++;
        known.required ||= question.required;
        if (known.employers.length < 3 && !known.employers.includes(employer)) known.employers.push(employer);
      } else {
        open.set(same, {
          kind, question: question.label.slice(0, 500), type: question.type, required: question.required, jobs: 1, employers: [employer],
          ...(question.options && { options: question.options.slice(0, MOST_OPTIONS), ...(question.options.length > MOST_OPTIONS && { optionsTotal: question.options.length }) }),
        });
      }
      counted.add(same);
    }
  }
  const order = { ask: 0, document: 1, check: 2, write: 3 };
  return {
    questionsSeenFor: seen, answeredByForm: answered, decisions,
    open: [...open.values()].sort((a, b) => order[a.kind] - order[b.kind] || Number(b.required) - Number(a.required) || b.jobs - a.jobs),
  };
}
