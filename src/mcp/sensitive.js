import { looksSensitive } from '../../extension/shared/catalogue.js';

/**
 * "I understand that an offer may depend on a background check" mentions a Sensitive Fact without
 * asking for one. "I understand, and I have no convictions" does state one.
 * @param {string} label
 */
export const onlyAcknowledges = (label) =>
  /^\W*(yes,? )?i (have read and |hereby )?(understand|acknowledge)\b/i.test(label) && !/\bi(['’]m| am| was| have(?! read)| had| do| don['’]t| need| require| hold)\b/i.test(label);

/**
 * Marks questions that only the Applicant can answer, wherever a result holds a form.
 * @param {any} result
 */
export function markSensitive(result) {
  for (const form of [result, result?.form]) {
    for (const field of Array.isArray(form?.fields) ? form.fields : []) {
      const label = String(field.label ?? '');
      if (looksSensitive(label) && !onlyAcknowledges(label)) field.sensitive = true;
    }
  }
  return result;
}
