/**
 * Whether the Applicant can work the way a question asks: full time, on-site, for some weeks or
 * over some dates. Each demand in the question has to follow from a Saved Fact, and no word may be
 * left over, because "on-site in Denver without a stipend" isn't the same question. It only ever
 * says yes: a no can cost the Applicant the job, so that's the Bot's to give.
 */
import { stateNames } from './places.js';

/** @typedef {(key: string) => string | undefined} Fact */

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const MONTH = '(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)';
const NUMBERS = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen'.split(' ');
const DAY_MS = 86_400_000;

const monthOf = (/** @type {string} */ name) => MONTHS.findIndex((month) => month.startsWith(name.slice(0, 3)));
const day = (/** @type {string | undefined} */ value) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? Date.parse(value) : undefined);

const ASKS = /^(?:(?:are|will|would) you (?:be )?(?:currently )?(?:able|available|willing|comfortable|open)(?: (?:and|or) (?:able|available|willing|open))?|can you|do you agree|are you able)\b/;
const CHECKS = /\b(?:will|does|would) (?:this|that)(?: schedule| arrangement)? work for you$/;
/** Words that ask for nothing by themselves. */
const FILLER = new Set('this is a an the our your you we to for in at of on with be and per during through throughout within position role job internship intern program opportunity schedule work working participate commit committing attend complete fully entire full whole duration period able available willing per week weeks each every time'.split(' '));

/** @param {string} label in plain words @param {Fact} fact @returns {string | undefined} the fact that settles it */
export function canWork(label, fact) {
  let rest = label;
  const isAsked = ASKS.test(rest) || CHECKS.test(rest);
  if (!isAsked) return undefined;
  rest = rest.replace(ASKS, ' ').replace(CHECKS, ' ');
  for (const [index, word] of NUMBERS.entries()) rest = rest.replace(new RegExp(`\\b${word}\\b`, 'g'), String(index + 1));
  /** @type {string[]} */
  const used = [];
  let holds = true;
  const needs = (/** @type {string} */ key, value = 'Yes') => {
    if (fact(key) === value) used.push(key);
    else holds = false;
  };
  /** Takes out a demand. @param {RegExp} wording @param {(match: string[]) => void} check */
  const take = (wording, check) => {
    const match = wording.exec(rest);
    if (!match) return false;
    rest = rest.slice(0, match.index) + ' ' + rest.slice(match.index + match[0].length);
    check(match);
    return true;
  };

  take(/\b(?:full time )?(?:up to |at least |a minimum of )?40 hours(?: (?:a|per|each) week| weekly)?(?: full time)?\b|\bfull time\b/, () => needs('full_time_hours'));

  const onSite = () => needs('onsite_work');
  take(/\b(\d) days?(?: (?:a|per|each|every) week| weekly)\b/, ([, days]) => {
    if (Number(days) > 5) holds = false;
    else if (Number(days) >= 4) needs('onsite_five_days');
    else onSite();
  });
  // "In our Lincoln office" and "on-site in Laramie, WY" name a place the Applicant has to be.
  const near = (/** @type {string} */ place) => {
    onSite();
    const words = place.replace(/\b(?:our|the|office|offices|hq|headquarters|location|campus|facility|site|based)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const city = (fact('city') ?? '').toLowerCase();
    const states = stateNames(fact('state_region'));
    const isHome = Boolean(city) && [city, ...states.map((state) => `${city} ${state}`)].includes(words);
    if (words && !isHome) {
      // Without a state or an office marker, “in rotating shifts” also looks like a place.
      if (!/\b(office|offices|hq|headquarters|campus|facility)\b/.test(place) &&
          ![1, 2].some((length) => stateNames(words.split(' ').slice(-length).join(' ')).length === 2)) holds = false;
      else needs('relocation');
    }
  };
  const dated = `(?= (?:for|from|during|through|this|next|starting|beginning|summer|\\d|${MONTH.slice(1, -1)})\\b|\\s*$)`;
  take(new RegExp(`\\b(?:(?:work )?(?:on ?site|in person)|work) (?:in|at|from|out of) ((?:(?!for\\b|from\\b|during\\b)[a-z]+ ?){1,5}?)${dated}`), ([, place]) => near(place));
  take(/\b(?:hybrid|on ?site|in person|in office|in the office)\b/, onSite);
  take(/\b(?:in|at|from) (?:our|the) ((?:[a-z]+ ){0,3}(?:office|headquarters|hq|campus|facility))\b/, ([, place]) => near(place));

  const from = day(fact('availability_start'));
  const until = day(fact('availability_end'));
  let start = from;
  let end = until;
  /** The part of the Applicant's time a question's dates leave. @param {number} first @param {number} last @param {boolean} whole */
  const between = (first, last, whole) => {
    used.push('availability_start');
    if (from === undefined || until === undefined || (whole && (from > first || until < last))) holds = false;
    else [start, end] = [Math.max(from, first), Math.min(until, last)];
  };
  const isTimed = /\b\d{1,2} (?:full )?weeks?\b/.test(rest);
  const thisYear = from === undefined ? 0 : new Date(from).getUTCFullYear();
  take(new RegExp(`\\b(?:from |between )?${MONTH}(?: (\\d{1,2})(?:st|nd|rd|th)?)?(?: (20\\d\\d))? (?:to |through |until |thru |and )?${MONTH}(?: (\\d{1,2})(?:st|nd|rd|th)?)?(?: (?:of )?(20\\d\\d))?\\b`),
    ([, firstMonth, firstDay, firstYear, lastMonth, lastDay, lastYear]) => {
      const year = Number(lastYear ?? firstYear ?? thisYear);
      const [a, b] = [monthOf(firstMonth), monthOf(lastMonth)];
      if (b < a) holds = false;
      between(Date.UTC(Number(firstYear ?? year), a, Number(firstDay ?? 1)), lastDay ? Date.UTC(year, b, Number(lastDay)) : Date.UTC(year, b + 1, 0), !isTimed);
    });
  take(/\b(?:the )?summer(?: of)? (20\d\d)\b|\b(20\d\d) summer\b/, ([, one, two]) => {
    const year = Number(one ?? two);
    between(Date.UTC(year, 5, 1), Date.UTC(year, 7, 15), !isTimed);
  });
  take(/\b(?:a )?(?:minimum of )?(\d{1,2}) (?:full |consecutive )?weeks?\b/, ([, weeks]) => {
    used.push('availability_start');
    if (start === undefined || end === undefined || (end - start) / DAY_MS + 1 < Number(weeks) * 7) holds = false;
  });

  if (!holds || !used.length || rest.split(' ').some((word) => word && !FILLER.has(word))) return undefined;
  return used[0];
}
