/** Everything Form remembers about the Applicant, and what setup still needs. */
import { CATALOGUE } from '../../extension/shared/catalogue.js';
import { listFacts } from './facts.js';
import { getResume } from './resume.js';

export function readMemory() {
  const facts = listFacts();
  const known = new Set(facts.map((fact) => fact.key));
  return { facts, missing: CATALOGUE.filter((fact) => !known.has(fact.key)), resume: getResume() };
}

export function setupStatus() {
  const { missing, resume } = readMemory();
  const needed = [...(resume ? [] : ['Résumé']), ...missing.filter((fact) => !fact.optional).map((fact) => fact.label)];
  return { complete: needed.length === 0, missing: needed };
}
