/** Random passwords, made to fit what a site says it accepts. */
import { randomInt } from 'node:crypto';

const LENGTH = 20;
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
/** Shorter limits than this are about something else, such as repeated characters. */
const SHORTEST_LIMIT = 8;
/** Symbols that most sites accept. */
const SYMBOLS = '!@#$%*?-_';

const pick = (/** @type {string} */ from) => from[randomInt(from.length)];

/**
 * What a site's own words say about length and symbols.
 * @param {string} text @param {number} [limit] the most characters the box takes
 */
export function readRules(text, limit) {
  const number = (/** @type {RegExp} */ pattern) => {
    const found = pattern.exec(text);
    return found ? Number(found[1]) : undefined;
  };
  const range = /(\d+)\s*(?:-|–|to|and)\s*(\d+)\s*(?:characters|letters|symbols|long)/i.exec(text);
  // "Not less than 8" is the fewest, and "not longer than 18" the most.
  const NOT = "(?:n['’]t|\\b(?:not|cannot|never|no))\\b[^.\\n\\d]{0,30}";
  const floor = number(new RegExp(`${NOT}\\b(?:fewer|less|shorter) than\\s*(\\d+)`, 'i'));
  const below = floor === undefined ? number(/(?:fewer|less|shorter) than\s*(\d+)/i) : undefined;
  const least = Number(range?.[1] ?? number(/(?:at least|minimum(?: of| length(?: of| is)?)?:?|min\.?)\s*(\d+)/i) ?? floor ?? 0);
  const most = Math.min(
    ...(limit ? [limit] : []),
    ...[
      range ? Number(range[2]) : undefined,
      number(/(?:at most|no more than|no longer than|up to|maximum(?: of| length(?: of| is)?)?:?|max\.?)\s*(\d+)/i),
      number(new RegExp(`${NOT}\\b(?:(?:longer|greater|more|larger) than|exceed)\\s*(\\d+)`, 'i')),
      number(/(\d+)\s*characters\s*(?:or (?:less|fewer)|max)/i),
      below === undefined ? undefined : below - 1,
    ].filter((value) => value !== undefined && value >= SHORTEST_LIMIT).map(Number),
  );

  let symbols = SYMBOLS;
  if (/(only|just) (use |contain )?(letters|alphanumeric)|(letters|numbers|digits|alphanumeric)( characters)? only|\bno (special|symbols)|(n['’]t|not|without)\b[^.\n]{0,25}(special characters|symbols)(?![^.\n]*[!@#$%*?_])/i.test(text)) {
    symbols = '';
  } else {
    for (const sentence of text.split(/[\n;]|\.\s/)) {
      const listed = /[!-/:-@[-`{-~](?:[\s,]*[!-/:-@[-`{-~]){2,}/.exec(sentence)?.[0];
      if (!listed) continue;
      const refused = /n['’]t\b|\b(not|no|avoid|except|without)\b/i.test(sentence);
      const left = [...SYMBOLS].filter((symbol) => listed.includes(symbol) !== refused).join('');
      if (left) symbols = left;
    }
  }
  return { length: Math.min(Math.max(LENGTH, least), most), symbols };
}

/** @param {{length?: number, symbols?: string}} [rules] */
export function randomPassword({ length = LENGTH, symbols = SYMBOLS } = {}) {
  const kinds = [UPPER, LOWER, DIGITS, symbols].filter(Boolean);
  for (;;) {
    const characters = kinds.map(pick);
    while (characters.length < length) characters.push(pick(kinds.join('')));
    for (let index = characters.length - 1; index > 0; index--) {
      const other = randomInt(index + 1);
      [characters[index], characters[other]] = [characters[other], characters[index]];
    }
    const password = characters.join('');
    // Some sites refuse repeated characters.
    if (!/(.)\1/.test(password)) return password;
  }
}
