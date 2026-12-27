import { looksSensitive } from '../../extension/shared/catalogue.js';

/**
 * "I understand that an offer may depend on a background check" mentions a Sensitive Fact without
 * asking for one. "I understand, and I have no convictions" does state one.
 * @param {string} label
 */
export const onlyAcknowledges = (label) =>
  /^\W*(yes,? )?i (have read and |hereby )?(understand|acknowledge)\b/i.test(label) && !/\bi(['’]m| am| was| have(?! read)| had| do| don['’]t| need| require| hold)\b/i.test(label);

/** "Initials" and "Digital signature", but not "Middle initial" or "Initial salary". */
const SIGNATURE_LABEL = /(?<!\bmiddle )\binitials\b|\binitial (?:here|below)\b|\bsignature\b|\bsign (?:here|below)\b/i;
const NAME_LABEL = /^\W*(?:please )?(?:type |enter |print )?(?:your |applicant(?:['’]s)? )?(?:full |legal |first and last )*name\W*$/i;
/** Says that what's typed or ticked is a signature. The page script has the same words, to find them near a name. */
const SIGNS = /\b(?:your|my|an?|as|legal|binding) (?:legal |binding )*(?:electronic|digital|e-?) ?signature\b|\bas (?:your|my|a) (?:legal )?signature\b|\b(?:typing|entering|writing|providing|signing)\b[^.]{0,60}\b(?:name|here|below)\b[^.]{0,80}\b(?:agree|accept|consent|certify|attest|acknowledge|sign|signature)\b|\bplease sign (?:here|below)\b/i;
/** Gives up a legal right, which is more than the usual terms of applying. */
const GIVES_UP_RIGHTS = /\barbitrat(?:e|ion)\b|\bjury trial\b|\btrial by jury\b|\bclass[- ]action\b|\bwaive (?:my|your|any|all|the) (?:legal )?(?:rights?|claims?)\b|\brelease of liability\b/i;
const ASSENT = /\b(?:agree|accept|acknowledge|confirm|consent|certify|attest|understand|bound)\b/i;

/** Privacy notices need a new choice even when phrased as a simple acknowledgment. @param {any} field */
export function isPrivacyField(field) {
  const label = String(field.label ?? '');
  const privacy = /\b(?:privacy|data protection|gdpr|(?:process(?:ing)?|use|storage|retention) of (?:my |your )?personal (?:data|information))\b/i;
  return privacy.test(label) || ((ASSENT.test(label) || field.type === 'checkbox') && privacy.test(field.description ?? ''));
}

/** @param {any} field */
export const needsDecision = (field) => isPrivacyField(field) || isAgreementField(field);

/**
 * Whether answering this signs something or gives up a legal right, which needs the Applicant's
 * own Yes for this job. Ordinary terms, privacy notices and "my answers are true" don't count:
 * those are part of applying.
 * @param {any} field
 */
export function isAgreementField(field) {
  const label = String(field?.label ?? '');
  const text = `${label} ${field?.description ?? ''}`;
  if (SIGNATURE_LABEL.test(label)) return true;
  if (NAME_LABEL.test(label)) return SIGNS.test(text);
  return ASSENT.test(label) && (SIGNS.test(text) || GIVES_UP_RIGHTS.test(text));
}

/**
 * Questions with a likely answer that still isn't Form's to give: what the Applicant did,
 * who they know, and what they'd put up with. A résumé or a Saved Fact can answer them.
 */
const NEEDS_FACT = [
  /\b(background|credit|reference) (check|screening|investigation)|\bdrug[- ]?(test|screen)|\bmedical (exam|test)|\bphysical exam/i,
  /\b(worked|working|work) (for|at)\b|\bemployed (by|at|with)\b|\b(former|previous|past|current)(ly)?\b.{0,20}\bemployee\b|\bprevious(ly)? (worked|employed|employment)\b/i,
  /\b(relatives?|related|relationships?|family|friends?|know (any(one|body)|someone))\b.{0,80}\b(work|employ|compan|staff|here)|\b(work|employ)\w*\b.{0,60}\b(relatives?|family member|friends?)\b/i,
  /\b(willing|able|available|comfortable|agree|consent|open|can you|will you|do you)\b.{0,80}\b(travel|relocat\w*|overtime|weekends?|nights?|evenings?|holidays?|shifts?|on[- ]?site|in[- ](?:person|office)|lift|commute|hours)\b/i,
];

/** @param {string} label */
export const needsFact = (label) => !onlyAcknowledges(label) && NEEDS_FACT.some((wording) => wording.test(label));

/**
 * Marks questions that only the Applicant can answer, wherever a result holds a form.
 * @param {any} result
 */
export function markSensitive(result) {
  for (const form of [result, result?.form]) {
    for (const field of Array.isArray(form?.fields) ? form.fields : []) {
      const label = String(field.label ?? '');
      if (isAgreementField(field)) field.agreement = true;
      else if (isPrivacyField(field)) field.privacy = true;
      if (looksSensitive(label) && !onlyAcknowledges(label)) field.sensitive = true;
      else if (needsFact(label)) field.needsFact = true;
    }
  }
  return result;
}
