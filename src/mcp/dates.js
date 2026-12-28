/** Turns a saved date, however the Applicant put it, into the day a calendar asks for. */

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
/** Words that leave the first day as the answer. "After" and "end of" don't. */
const OPENING = /^(?:(?:at|in|on|from|starting|as early as|the|very|start|beginning|early|first day|of|my) )+/;

const real = (/** @type {string | number} */ year, /** @type {string | number} */ month, /** @type {string | number} */ day = 1) => {
  const text = [year, month, day].map((part) => String(part).padStart(2, '0')).join('-');
  return new Date(`${text}T00:00:00Z`).toJSON()?.startsWith(text) ? text : undefined;
};

/**
 * The first day a saved answer allows, as YYYY-MM-DD: "May 2028" is May 1, and "at the start of
 * summer 2027" is June 1, the same summer availability.js counts from. Anything with words left
 * over, such as "two weeks after an offer", has no day in it.
 * @param {string | undefined} value
 */
export function firstDay(value) {
  const text = (value ?? '').toLowerCase().replace(/(\d)(?:st|nd|rd|th)\b/g, '$1').replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim().replace(OPENING, '');
  let match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(text);
  if (match) return real(match[1], match[2], match[3]);
  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (match) return real(match[3], match[1], match[2]);
  match = new RegExp(`^${MONTH}(?: (\\d{1,2}))?(?: of)? (\\d{4})$`).exec(text);
  if (match) return real(match[3], MONTHS.indexOf(match[1].slice(0, 3)) + 1, match[2]);
  match = /^summer(?: of)? (\d{4})$/.exec(text);
  return match ? real(match[1], 6) : undefined;
}

/** Today where the Applicant is, as YYYY-MM-DD. */
export function today(now = new Date()) {
  return /** @type {string} */ (real(now.getFullYear(), now.getMonth() + 1, now.getDate()));
}
