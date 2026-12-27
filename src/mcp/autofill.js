/** Fills in what Form can answer from Memory, and learns from what the Bot fills in. */
import { listFacts } from '../store/facts.js';
import { learnMatch, recallMatch } from '../store/matches.js';
import { answerKnown, isBlank, optionsOf, plain } from './known-questions.js';
import { isAgreementField } from './sensitive.js';

/** An answer can bring up more questions, so look again, but not forever. */
const ROUNDS = 4;

const factsByKey = () => new Map(listFacts().map((fact) => [fact.key, fact]));

/** The labels a form uses once. Two fields called "First name" can be about two people. @param {any[]} fields */
function usedOnce(fields) {
  const counts = new Map();
  for (const { label } of fields) counts.set(plain(label), (counts.get(plain(label)) ?? 0) + 1);
  return (/** @type {any} */ field) => plain(field.label) !== '' && counts.get(plain(field.label)) === 1;
}

/** @param {number} tab @param {import('./link.js').Link} link */
export async function autofill(tab, link) {
  const facts = factsByKey();
  let form = /** @type {any} */ (await link.request('form.read', { tab }));
  const tried = new Set();
  /** @type {Map<string, {field: string, question: string, value: any, fact?: string}>} */
  const filled = new Map();
  /** @type {any[]} */
  const results = [];

  for (let round = 0; round < ROUNDS && Array.isArray(form.fields); round++) {
    const isOnly = usedOnce(form.fields);
    const page = { fact: (/** @type {string} */ key) => facts.get(key)?.value, labels: form.fields.map((/** @type {any} */ { label }) => plain(label)) };
    const answers = form.fields.flatMap((/** @type {any} */ field) => {
      if (tried.has(field.id) || isAgreementField(field) || !isBlank(field.value) || !isOnly(field)) return [];
      const answer = recallMatch({ ...field, options: optionsOf(field) }, facts) ?? answerKnown(field, page);
      return answer ? [{ field, ...answer }] : [];
    });
    if (!answers.length) break;
    for (const { field } of answers) tried.add(field.id);
    const reply = /** @type {any} */ (await link.request('form.fill', { tab, answers: answers.map((/** @type {any} */ { field, value }) => ({ field: field.id, value })) }));
    for (const [index, result] of reply.results.entries()) {
      const { field, value, fact } = answers[index];
      if (result.status === 'filled') filled.set(field.id, { field: field.id, question: field.label, value, ...(fact ? { fact } : {}) });
      else results.push({ question: field.label, ...result });
    }
    form = reply.form;
  }

  // A later answer can clear an earlier one, so only count what the page still holds.
  const held = new Map((form.fields ?? []).map((/** @type {any} */ field) => [field.id, field]));
  for (const id of filled.keys()) {
    const field = /** @type {any} */ (held.get(id));
    if (!field || isBlank(field.value) || field.error) filled.delete(id);
  }
  const fields = (form.fields ?? []).filter((/** @type {any} */ { id }) => !filled.has(id));
  return { filled: [...filled.values()], results, form: { ...form, fields } };
}

/**
 * Fills in the Bot's answers, and remembers which Saved Fact answered which question.
 * @param {{tab: number, answers: {field: string, value: any, fact?: string}[]}} input @param {import('./link.js').Link} link
 */
export async function fillAndLearn({ tab, answers }, link) {
  const reply = /** @type {any} */ (await link.request('form.fill', { tab, answers: answers.map(({ field, value }) => ({ field, value })) }));
  try {
    const facts = factsByKey();
    const isOnly = usedOnce(reply.form.fields);
    for (const [index, { status, message }] of reply.results.entries()) {
      const { field: id, value, fact } = answers[index];
      const field = reply.form.fields.find((/** @type {any} */ candidate) => candidate.id === id);
      if (status === 'filled' && !message && field && !isAgreementField(field) && isOnly(field)) learnMatch({ ...field, options: optionsOf(field) }, value, fact ? facts.get(fact) : undefined);
    }
  } catch (error) {
    // The page has the answers either way, so don't report a failure.
    console.error("Form couldn't remember these answers:", error);
  }
  return reply;
}
