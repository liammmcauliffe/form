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
const SIGNS = /\b(?:e[- ]?|electronic |digital )signature\s*(?::|[*✱]?\s*$)|\b(?:your|my|an?|as|legal|binding) (?:legal |binding )*(?:electronic|digital|e-?) ?signature\b|\bas (?:your|my|a) (?:legal )?signature\b|\b(?:typing|entering|writing|providing|signing)\b[^.]{0,60}\b(?:name|here|below)\b[^.]{0,80}\b(?:agree|accept|consent|certify|attest|acknowledge|sign|signature)\b|\bplease sign (?:here|below)\b/i;
/** Gives up a legal right, which is more than the usual terms of applying. */
const GIVES_UP_RIGHTS = /\barbitrat(?:e|ion)\b|\bjury trial\b|\btrial by jury\b|\bclass[- ]action\b|\bwaive (?:my|your|any|all|the) (?:legal )?(?:rights?|claims?)\b|\brelease of liability\b/i;
const ASSENT = /\b(?:agree|accept|acknowledge|confirm|consent|certify|attest|understand|bound)\b/i;

/** Privacy notices need a new choice even when phrased as a simple acknowledgment. @param {any} field */
export function isPrivacyField(field) {
  const label = String(field.label ?? '');
  const choices = [label, ...(Array.isArray(field.options) ? field.options : [])].join(' ');
  if (/\b(?:sms|texts|text messag(?:es?|ing)|text you)\b/i.test(choices) &&
      /\b(?:receive|send|may we|would you like|permission|consent|opt(?:ing)?[- ]?in|agree(?:ment)?|authorize|subscribe)\b/i.test(choices)) return true;
  if (/\b(?:privacidad|protección de datos|acepto (?:los )?términos y condiciones)\b/i.test(choices)) return true;
  if (/\b(?:phone|telephone)\b/i.test(label) && /\b(?:sms|text messages?)\b/i.test(field.description ?? '') &&
      /\b(?:by (?:providing|entering|giving|submitting)|agree|consent|permission)\b/i.test(field.description ?? '')) return true;
  if (/\b(?:consent|permission)\b.*\b(?:personal info(?:rmation)?|personal data)\b/i.test(label)) return true;
  if (/\ballow (?:us to process (?:your|my) personal information|ai to score (?:your|my) qualifications)\b/i.test(label)) return true;
  if (/^i willingly accept the terms and conditions for submitting an application\b/i.test(label)) return true;
  if (field.accountConsent && /\bterms (?:(?:and|&) conditions|of (?:use|service))\b/i.test(label)) return true;
  if (field.accountConsent && /^(?:yes[,\s]+)?(?:i )?(?:willingly )?(?:have read and )?(?:agree|consent|accept|acknowledge)\b/i.test(label)) return true;
  if (/\b(?:consent|agree|permission|authorize)\b/i.test(label) &&
      /\b(?:demographic (?:data|survey|information)|survey responses|self.identification data)\b/i.test(label)) return true;
  if (/\b(?:data processing|retention of (?:my |your )?profile)\b/i.test(label) &&
      field.options?.some((/** @type {string} */ option) => /\b(?:consent|retain|retaining|talent network)\b/i.test(option))) return true;
  // Being matched to other jobs shares the profile beyond this application, whatever does the matching.
  if (/\bmatch(?:ed|ing)?\b.{0,80}\b(?:other|future)\b.{0,40}\b(?:jobs?|roles?|positions?|openings?|opportunities)\b/i.test(label) &&
      /\b(?:my|your) (?:[a-z]+ ){0,3}(?:profile|application|resume|résumé|information|data|qualifications)\b/i.test(label)) return true;
  const privacy = /\b(?:privacy|data protection|gdpr|protect(?:ing|s|ion of)? (?:my |your )?personal (?:data|information)|(?:my|your) (?:personal )?information being used for recruiting|(?:process(?:ing)?|use|storage|retention) of (?:my |your )?personal (?:data|information))\b/i;
  const text = label + ' ' + (field.description ?? '');
  if (ASSENT.test(label) && /\b(?:contact (?:me|you)|(?:be|being) contacted|send (?:me|you) (?:emails?|messages?)|provide my email address)\b/i.test(text) &&
      /\b(?:recruit(?:ing|ment)|jobs?|roles?|opportunities|careers?|marketing|communications?)\b/i.test(text)) return true;
  if (ASSENT.test(label) && /\b(?:sms|text messages?|(?:my|your) (?:personal )?information being maintained|contact(?:ed|ing)? (?:me )?(?:for|about|regarding) (?:future )?(?:recruitment|job opportunities))\b/i.test(text)) return true;
  if (ASSENT.test(label) && /\b(?:collection|collect(?:ing)?|process(?:ing)?|use|using|sharing)\b.{0,60}\b(?:personal|submitted|applicant|candidate|my|your) (?:information|data)\b/i.test(text)) return true;
  if (ASSENT.test(label) && /\b(?:ai|artificial intelligence|automated decision[- ]making)\b/i.test(text)
      && /\b(?:application|résumé|resume|candidate|recruitment|hiring|screening)\b/i.test(text)) return true;
  return privacy.test(label) || ((ASSENT.test(label) || field.type === 'checkbox') && privacy.test(field.description ?? ''));
}

/** Keep mixed requests visible as separate decisions. @param {any} field */
export function consentTypes(field) {
  const text = [field.label, field.description, ...(field.options ?? [])].join(' ');
  const types = [];
  const privacy = isPrivacyField(field);
  if (privacy && /privacy|data protection|personal (?:data|information)|gdpr/i.test(text)) types.push('privacy');
  if (privacy || isAgreementField(field) || ASSENT.test(text) || /\b(?:permission|authorize|willing|commit|opt[- ]in|may we|allow|acknowledg[e]?ment)\b/i.test(text) || field.type === 'checkbox') {
    if (/\b(?:record(?:ing|ed)?|brighthire)\b/i.test(text) && /interview|audio|video|brighthire/i.test(text)) types.push('recording');
    if (/\b(?:ai|artificial intelligence|automated decision[- ]making)\b/i.test(text)) types.push('ai_evaluation');
    if (/\b(?:nda|non[- ]?disclosure|confidentiality agreement)\b/i.test(text)) types.push('nda');
    if (/\b(?:background|credit|driving|criminal) (?:checks?|screening|investigation|records?)|drug[- ]?(?:test|screen)/i.test(text)) types.push('screening');
    if (/\b(?:hours?|on[- ]?site|overtime|shifts?|relocat\w+)\b/i.test(text)) types.push('commitment');
    if (/\b(?:sms|text messag\w+|text you|receive texts)\b/i.test(text) || (privacy && /\btexts?\b/i.test(text))) types.push('sms');
    if (/\bat[- ]will\b/i.test(text)) types.push('at_will');
    if (GIVES_UP_RIGHTS.test(text)) types.push('waiver');
  }
  if (isAgreementField(field) && !types.includes('waiver')) types.push('signature');
  if (!types.length && privacy) types.push('notice');
  return types;
}

/** Being sent texts, marketing or other jobs is an offer, not a notice about how data is used. */
const OFFERS = /\b(?:sms|texts?|text messag(?:es?|ing)|marketing|newsletters?|promotion(?:s|al)?|talent (?:pool|network|community)|(?:other|future) (?:[a-z]+ ){0,3}(?:jobs?|roles?|positions?|openings?|opportunities)|contact(?:ed|ing)? (?:me|you)|(?:be|being) contacted|send (?:me|you))\b/i;

/** Whether this is only a privacy notice: it signs nothing, gives up no right and signs nobody up for messages. @param {any} field */
export const isPrivacyNotice = (field) => isPrivacyField(field) && !isAgreementField(field) && consentTypes(field).every(type => ['privacy', 'notice'].includes(type)) && !OFFERS.test([field.label, field.description, ...(field.options ?? [])].join(' '));

/** @param {any} field */
export const needsDecision = (field) => isPrivacyField(field) || isAgreementField(field) || consentTypes(field).some(type =>
  type !== 'commitment' && (type !== 'screening' || /\b(?:consent|authorize|permission|agree to (?:a |the )?(?:background|drug|credit|driving))\b/i.test(field.label)));

/**
 * Whether answering this signs something or gives up a legal right, which needs the Applicant's
 * own Yes for this job. Ordinary terms, privacy notices and "my answers are true" don't count:
 * those are part of applying.
 * @param {any} field
 */
export function isAgreementField(field) {
  const label = String(field?.label ?? '');
  const text = `${label} ${field?.description ?? ''}`;
  if (/\b(?:release|discharge|hold harmless|indemnify)\b[^.!?]{0,180}\b(?:liability|claims|damages)\b/i.test(text) &&
      /\b(?:i|agree|authorize|certify|acknowledge|accept|consent|yes)\b/i.test(label)) return true;
  if (/\bunder (?:the )?(?:pains and )?penalt(?:y|ies) of perjury\b/i.test(label) && /\b(?:declare|certify|swear|affirm|attest|agree)\b/i.test(label)) return true;
  if (ASSENT.test(label) && /\b(?:enter|type|write|print|provide) your (?:full |legal |first and last )*name\b[^.]{0,60}\bto (?:confirm|certify|agree|attest|accept|acknowledge|sign)\b/i.test(label)) return true;
  if (SIGNATURE_LABEL.test(label)) return true;
  if (NAME_LABEL.test(label)) return SIGNS.test(text);
  if (/\b(?:agree|accept|consent) to (?:the )?(?:above|foregoing)\b/i.test(label)) return true;
  if (/\bsignify(?:ing)? (?:your |my )?(?:agreement|consent|acceptance)\b/i.test(label)) return true;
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
      const types = consentTypes(field);
      if (types.length) field.consentTypes = types;
      if (isAgreementField(field)) field.agreement = true;
      else if (isPrivacyField(field)) field.privacy = true;
      if (field.initiallyChecked && (field.privacy || field.agreement || types.length)) {
        field.warning = 'Already checked when Form first saw it. Ask the Applicant before treating this as consent.';
      }
      else if (field.initiallyChecked && /\b(?:notifications?|alerts?|newsletters?|updates|marketing|promotions?|sms|texts?|text messag(?:es?|ing))\b/i.test(label)) {
        field.warning = 'Already checked when Form first saw it. Clear it unless the Applicant wants these messages.';
      }
      if (!types.length) delete field.initiallyChecked;
      delete field.accountConsent;
      if ((looksSensitive(label) || /\bdiverse (?:candidate|applicant)\b/i.test(label)) && !onlyAcknowledges(label)) field.sensitive = true;
      else if (needsFact(label)) field.needsFact = true;
    }
  }
  return result;
}
