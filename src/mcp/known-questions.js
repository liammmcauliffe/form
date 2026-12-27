/**
 * The questions Form answers from Saved Facts without the Bot. Each has to match in full,
 * because a wrong answer costs more than leaving the question to the Bot: anything with a
 * twist, such as "without sponsorship", isn't here on purpose.
 */
import { DECLINE } from '../../extension/shared/catalogue.js';
import { needsDecision, onlyAcknowledges } from './sensitive.js';

/**
 * @typedef {{id: string, label: string, type: string, required?: boolean, value: any, options?: string[], optionsTotal?: number, description?: string}} Field
 * @typedef {{value: any, fact?: string}} Answer
 * @typedef {{fact: (key: string) => string | undefined, labels: string[], currentJob?: boolean, employers?: {name:string, key:string}[], workedAt?: string[]}} Page
 */

/** @param {string} text */
export const plain = (text) =>
  text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[‘’']/g, '').replace(/\((required|optional)\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** The one option a test picks out, or nothing if it isn't exactly one. @param {string[]} options @param {(option: string) => boolean} test */
const only = (options, test) => {
  const found = options.filter((option) => test(plain(option)));
  return found.length === 1 ? found[0] : undefined;
};

const DECLINES = /^(i )?(do not|dont|prefer not|decline|choose not|would rather not)\b.*\b(answer|say|disclose|identify|specify|respond|self identify|state)\b|^decline$|^prefer not$/;
/** How each saved answer can be worded in a list. @type {Record<string, Record<string, RegExp>>} */
const WORDED = {
  gender: { Woman: /^(woman|female|cisgender woman)$/, Man: /^(man|male|cisgender man)$/, 'Non-binary': /^non ?binary$/ },
  veteran_status: {
    'Not a veteran': /^(i am )?not a (protected )?veteran\b|^no\b/,
    'Protected veteran': /^i (am|identify as) (a|one or more of the classifications of) protected veteran/,
  },
};

/** @param {string} key @param {string} value @param {string[]} options */
function choose(key, value, options) {
  const wanted = plain(value);
  const exact = only(options, (option) => option === wanted);
  if (exact) return exact;
  if (value === DECLINE) return only(options, (option) => DECLINES.test(option));
  // Beside "I am not a protected veteran", the plain words are the saved answer.
  if (key === 'veteran_status' && value === 'Not a veteran') {
    const plainly = only(options, (option) => /^i am not a veteran$/.test(option));
    if (plainly) return plainly;
  }
  if (WORDED[key]?.[value]) return only(options, (option) => WORDED[key][value].test(option.replace(/ united states(?: of america)?$/, '')));
  if (key === 'phone_type' && /^(?:cell|mobile|cellular)(?: phone)?$/.test(wanted))
    return only(options, (option) => /^(?:cell|mobile|cellular)(?: phone)?$/.test(option)) ??
      only(options, (option) => /^(?:home|personal) (?:cell|mobile|cellular)(?: phone)?$/.test(option));
  if (key === 'degree') {
    // A specific degree can answer a broader level, never the reverse.
    const specific = /^(bachelor|master)s? of (science|arts)(?: (?:b|m) ?(?:s|a))?(?: in .+)?$/.exec(wanted);
    const short = /^([bm]) ?([sa])(?: in .+)?$/.exec(wanted);
    if (specific || short) {
      const level = (specific?.[1] ?? short?.[1])?.startsWith('b') ? 'bachelor' : 'master';
      const subject = (specific?.[2] ?? short?.[2])?.startsWith('s') ? 'science' : 'arts';
      const name = level + ' of ' + subject;
      const initials = level[0] + subject[0];
      const matches = options.filter((option) => {
        const normalized = plain(option).replaceAll(' ', '');
        const full = name.replaceAll(' ', '');
        return normalized === initials || normalized === full || normalized === full + initials;
      });
      if (matches.length) return matches.length === 1 ? matches[0] : undefined;
    }
    const broader = /^(b ?s|b ?a|m ?a|m ?s)(?: in .+)?$/.exec(wanted)?.[1] ?? specific?.[1];
    if (broader) {
      const name = broader.startsWith('b') ? 'bachelor' : 'master';
      return only(options, (option) => option.replace(/s?(?: degree)?$/, '') === name);
    }
    const level = /^(bachelor|master|associate)s?(?: degree)?(?: of (?:arts|science|engineering|business administration))?(?: in .+)?$/.exec(wanted)?.[1];
    if (level) return only(options, (option) => option.replace(/s?(?: degree)?$/, '') === level);
  }
  const careersSite = /^(?:(?:company|corporate|employer) (?:careers? )?|careers? )(?:web ?site|site)s?$/;
  if (key === 'heard_about' && careersSite.test(wanted)) return only(options, (option) =>
    option === 'website' || /^(?:(?:our|company|corporate) )?careers? page$/.test(option) || careersSite.test(option) || /^website (?:[a-z0-9]+ ){1,5}website$/.test(option) && !/\b(?:other|external|third party|university|college|school|campus|internal|job)\b/.test(option) || /^(?:[a-z0-9]+ ){1,5}(?:careers? (?:web ?site|site|page)|corporate (?:careers? )?(?:web ?site|site))$/.test(option) && !/\b(?:other|external|third party|university|college|school|campus|internal)\b/.test(option));
  if (key === 'country' && /^(united states|usa?|united states of america)$/.test(wanted)) return only(options, (option) => /^(united states( of america)?( usa?)?|usa?|us united states)$/.test(option));
  if (key === 'race_ethnicity') return only(options, (option) => option.replace(/ united states(?: of america)?$/, '').replace(/ not hispanic or latino$/, '') === wanted);
  if (key === 'state_region') {
    // "FL - Florida" or "Florida (FL)"
    const found = options.filter((option) => option.split(/\s+[-–—]\s+|[()]/).some((part) => plain(part) === wanted));
    return found.length === 1 ? found[0] : undefined;
  }
  if (/^(yes|no)$/.test(wanted)) {
    const other = wanted === 'yes' ? 'no' : 'yes';
    return only(options, (option) => option.split(' ')[0] === other) && only(options, (option) => option.split(' ')[0] === wanted);
  }
  return undefined;
}

const US = /\b(united states|u s( a)?|usa?)\b/;
const NOT = /\b(not|non|without|except|unless|no|pending|expired|until)\b/;
const YN = /^(yes|no)$/i;

/** @param {Page} page */
const inUs = ({ fact, labels }) => {
  const allowed = plain(fact('work_authorization') ?? '');
  return US.test(allowed) && !NOT.test(allowed) && labels.some((label) => /\b(united states|u s( a)?|usa|in (?:the )?us|us work authorization)\b/.test(label));
};
/** A lone city or state between the Applicant's name and anything about a job or a school is where they live. @param {string[]} labels */
const isContact = (labels) => {
  const name = labels.findIndex((label) => /^(legal )?(first|last) name$/.test(label));
  const place = labels.findLastIndex((label) => /^(city|state|province|state province|state region)$/.test(label));
  const other = labels.findIndex((label) => /\b(company|employer|employment|job title|school|university|college|degree|references?|emergency)\b/.test(label));
  return name >= 0 && place > name && (other < 0 || other > place) && labels.slice(0, place).some((label) => /\b(e ?mail|phone)\b/.test(label));
};
/** The page asks for a home address, so a bare "City" is the Applicant's. @param {Page} page */
const hasAddress = ({ labels }) => isContact(labels) || labels.some((label) => /^((zip|postal)( zip| postal| or postal)?( code)?|(home |street )*address( line)?( 1)?)$/.test(label));
/** Only a plain yes or no. @param {string} key @returns {(page: Page) => string | undefined} */
const yesNo = (key) => ({ fact }) => (YN.test(fact(key) ?? '') ? fact(key) : undefined);
/** @param {string} key @param {string} value @returns {(page: Page) => string | undefined} */
const onlyIf = (key, value) => ({ fact }) => (fact(key) === value ? value : undefined);

/** A separate dialing code must not silently strip an unfamiliar international prefix. @param {string | undefined} phone */
export function localPhone(phone) {
  if (!phone) return undefined;
  if (/^\+1\D*\d/.test(phone)) return phone.replace(/^\+1\D*/, '');
  if (!/^[\d ().-]+$/.test(phone)) return undefined;
  const digits = phone.replace(/\D/g, '');
  return digits.length === 10 ? digits : /^1\d{10}$/.test(digits) ? digits.slice(1) : undefined;
}

/**
 * [the question in full, the fact, how to get the answer from it if not as it stands]
 * @type {[RegExp, string, ((page: Page) => string | undefined)?][]}
 */
const QUESTIONS = [
  [/^(your )?(legal )?(first|given) names?$/, 'first_name'],
  [/^(your )?(legal )?(last|family) name$|^(legal )?surname$/, 'last_name'],
  [/^(your )?(legal )?middle name$/, 'middle_name'],
  [/^(your )?preferred( first)? name$/, 'preferred_name'],
  [/^(your )?((full|legal) )*name$/, 'first_name', ({ fact }) => fact('first_name') && fact('last_name') && `${fact('first_name')} ${fact('last_name')}`],
  [/^(confirm )?(your )?e ?mail( address)?$/, 'email'],
  [/^(contact )?phone (device )?type$/, 'phone_type'],
  [/^(your )?(mobile |cell |primary )?(phone|telephone|mobile|cell)( number)?$/, 'phone', ({ fact, labels }) =>
    // The code has a box of its own on some sites.
    labels.some((label) => /\bcountry\b.*\b(code|phone)\b|\bphone\b.*\bcode\b/.test(label)) ? localPhone(fact('phone')) : fact('phone')],
  [/^(home |street )*address( line)?( 1)?$/, 'street_address'],
  [/^(zip|postal)( zip| postal| or postal)?( code)?$/, 'postal_code'],
  [/^(home )?county$/, 'county'],
  [/^(home )?city( or town)?$/, 'city', (page) => (hasAddress(page) ? page.fact('city') : undefined)],
  [/^(home )?(state|province|region|state (or )?(province|region|territory)|state province region)$/, 'state_region', (page) => (hasAddress(page) ? page.fact('state_region') : undefined)],
  [/^(home )?country$/, 'country', (page) => (hasAddress(page) ? page.fact('country') : undefined)],
  [/^country (region )?of residence$|^(what|which) country do you (currently )?(live|reside) in$/, 'country'],
  [/^((please )?(provide|enter|share) )?(your )?linked ?in( profile)?( url| link| address| site)?$/, 'linkedin'],
  [/^(your )?git ?hub( profile)?( url| link| address)?$/, 'github'],
  [/^(your )?(personal )?(website|portfolio|website or portfolio|portfolio website)( url| link| address)?$/, 'portfolio'],
  [/^(school or university|college or university|university name|college name|college|(?:what is your )?current university)$/, 'school'],
  [/^school(?: name)?$|^name of (?:the )?school$/, 'school'],
  [/^degree(?: level)?$/, 'degree'],
  [/^discipline$/, 'field_of_study', ({ fact, labels }) => (labels.includes('school') && labels.includes('degree') ? fact('field_of_study') : undefined)],
  [/^(current or most recent|most recent) (company|employer)$/, 'current_company'],
  [/^(current or most recent|most recent) (job )?title$/, 'current_title'],
  [/^(?:what is your )?(?:current |primary )?(field of study|major)$/, 'field_of_study'],
  [/^(what is your )?current academic (level|year)$|^what year are you currently in school$/, 'academic_level'],
  [/^are you a (citizen of the (united states( of america)?|u s)|u s citizen)$/, 'us_citizen', yesNo('us_citizen')],
  [/^(?:what is your )?(?:current )?(?:college major|academic major|major field of study)$/, 'field_of_study'],
  [/^(?:what is your )?(?:current degree|degree you are pursuing|degree program)$/, 'degree'],
  [/^(?:what is your )?(?:current school year|year in school|class standing)$/, 'academic_level'],
  [/^(?:overall result gpa|gpa overall|cumulative grade point average|overall gpa out of 4 0|gpa 4 0 scale)$/, 'gpa'],
  [/^(what is your )?(current |cumulative |overall )*gpa$/, 'gpa'],
  [/^how did you (first )?(hear|learn|find out) about (us|this (job|role|position|opportunity|opening)|the (job|role|position|opportunity))$/, 'heard_about'],

  [/^(?:are you |do you have )(?:legally |currently )?(?:eligible|authorized|authorised|authorization|permission) to work in (?:the )?(?:united states(?: of america)?|u s(?: a)?|usa?)$/, 'work_authorization', (page) => inUs(page) ? 'Yes' : undefined],
  [/^(?:are you )?(currently |legally |lawfully )*(authorized|authorised|eligible|permitted) to (legally |lawfully )?work (lawfully |legally )?in (?:the )?(united states( of america)?|u s( a)?|usa?)( for (?:any employer|our company))?$/, 'work_authorization', (page) => (inUs(page) ? 'Yes' : undefined)],
  [/^(will|do) you (now or in the future|now or at any time in the future|currently or in the future) (require|need) (employer |employment |visa |immigration |company )*sponsorship( for (an )?(employment|work|immigration)( based)?( visa)?( status)?| to work in the (united states|u s|us))?( e g h ?1b( visa)?( status)?)?$/, 'sponsorship_future', (page) => {
    const both = [page.fact('sponsorship_now'), page.fact('sponsorship_future')];
    if (!inUs(page) || both.some((value) => !YN.test(value ?? ''))) return undefined;
    return both.includes('Yes') ? 'Yes' : 'No';
  }],
  [/^(?:do you (?:now |currently )?require|are you currently in need of) (?:employer |visa |immigration )*sponsorship(?: (?:now|at this time|to work in the united states))?$/, 'sponsorship_now', (page) => inUs(page) ? yesNo('sponsorship_now')(page) : undefined],
  [/^will you (?:ever |in the future )?(?:need|require) (?:employer |visa |immigration )*sponsorship(?: in the future| to work in the united states)$/, 'sponsorship_future', (page) => inUs(page) ? yesNo('sponsorship_future')(page) : undefined],
  [/^(?:do you have (?:any )?(?:family members|relatives|close friends)|are any of your (?:family members|relatives|close friends)) (?:who |that )?(?:currently )?(?:work|working|employed) (?:at|for|by|with) (?!.*\b(?:and|or|you|also)\b)[a-z0-9 ]+$/, 'employer_connections',
    (page) => page.fact('employer_connections') === 'No' ? 'No' : undefined],
  [/^are you (?:willing|open) to travel(?: as part of your job)?$/, 'travel_overtime_availability', onlyIf('travel_overtime_availability', 'Yes')],
  [/^(?:how did you hear about (?:this vacancy|our company)|referral source|source of referral)$/, 'heard_about'],
  [/^(what is your )?(current )?(visa|immigration) (type|status)$/, 'visa_status'],
  // A rule about using the posted pay depends on the job, so then it's the Bot's to answer.
  [/^what is your desired compensation including base bonus stock etc$/, 'salary_expectation', ({ fact }) =>
    !fact('salary_based_on_posted_range') && /^negotiable$/i.test(fact('salary_expectation') ?? '') ? fact('salary_expectation') : undefined],
  [/^(what (is|are) your )?(desired|expected) (salary|compensation|pay)( expectations?)?$|^(what (is|are) your )?(salary|compensation|pay) (expectations?|requirements?)$/, 'salary_expectation', ({ fact }) => (fact('salary_based_on_posted_range') ? undefined : fact('salary_expectation'))],
  [/^are you (at least |over )?(the age of )?18( years)?( of age| old)?( or (older|over))?$/, 'over_18', onlyIf('over_18', 'Yes')],
  // "No" to any crime is "No" to each kind of crime. "Yes" needs the Bot.
  [/^have you ever been convicted of a (crime|felony|misdemeanor|felony or (a )?misdemeanor|misdemeanor or (a )?felony|criminal offense)$/, 'criminal_history', onlyIf('criminal_history', 'No')],

  [/^(are you able to|can you) perform the essential (functions|duties)( and (functions|duties|responsibilities))? of (the|this) (job|role|position)( with or without (a )?(reasonable )?accommodations?)?$/, 'essential_duties', yesNo('essential_duties')],
  [/^do you have (a )?reliable (means of |form of )?transportation( to( and from)? work)?$/, 'reliable_transportation', yesNo('reliable_transportation')],
  [/^(are you willing to|will you|would you be willing to|do you agree to) (undergo|submit to|complete|consent to) a (pre employment )?background (check|screening|investigation)$/, 'background_check', yesNo('background_check')],
  [/^(are you willing to|will you|would you be willing to|do you agree to) (undergo|submit to|complete|consent to|take) a (pre employment )?drug (test|screen|screening)$/, 'drug_test', yesNo('drug_test')],
  [/^(are you willing to|will you|would you be willing to|do you agree to) (undergo|submit to|complete|consent to|take) (a )?(pre employment )?background (check|screening|investigation) and (a )?(pre employment )?drug (test|screen|screening)$/, 'background_check',
    ({ fact }) => fact('background_check') === 'Yes' && fact('drug_test') === 'Yes' ? 'Yes' : undefined],
  [/^(?:are you|would you be) (willing|open|able) to relocate( for this (job|role|position|opportunity))?$/, 'relocation', yesNo('relocation')],

  [/^(what is your )?gender( identity)?$|^sex$/, 'gender'],
  [/^(what are your |your )?pronouns$/, 'pronouns'],
  [/^(what is your )?sexual orientation$/, 'sexual_orientation'],
  [/^(are you |do you identify as )transgender$/, 'transgender'],
  [/^(are you |do you identify as )?hispanic (or )?latino( a)?$/, 'hispanic_latino'],
  [/^(what is your )?(race|ethnicity|race (or )?ethnicity|race and ethnicity)$/, 'race_ethnicity', ({ fact }) => (fact('hispanic_latino') === 'Yes' ? undefined : fact('race_ethnicity'))],
  [/^(what is your )?(protected )?veterans? status$|^are you a protected veteran$|^(?:please )?select the veteran status which most accurately describes (?:you|your status|how you identify(?: yourself)?)$|^veteran self identification$/, 'veteran_status'],
  [/^(what is your )?disability status$|^do you have a disability$/, 'disability_status'],
];

const PREVIOUS = /^(?:(?:were you previously|have you previously been) employed (?:at|by|with)|have you (?:ever|previously) (?:worked (?:for|at)|been employed (?:at|by|with))) (.+?)(?: before| previously| in the past)?$/;
/** Words that say nothing about which employer it is. */
const COMMON = new Set('and the of for inc incorporated llc llp ltd limited corp corporation co company companies group holdings services service solutions systems international global national usa us america american united states university college bank health care technologies technology partners'.split(' '));
const namedWords = (/** @type {string} */ name) => plain(name).split(' ').filter((word) => word.length > 1 && !COMMON.has(word));

/**
 * Whether the saved work history rules out ever working for the employer in a question. That
 * needs saved jobs, "No" to having worked anywhere the résumé leaves out, and no saved name that
 * shares a word with it. "group" is for questions that reach past one named employer, such as
 * its subsidiaries, where the answer is only likely.
 * @param {string} label @param {string} asked what the question names, in plain words @param {Page} page
 * @returns {'named' | 'group' | undefined}
 */
function neverWorkedAt(label, asked, page) {
  if (page.fact('unlisted_employers') !== 'No' || !page.workedAt?.length) return undefined;
  if (/\b(?:agency|agencies|contractors?|consultants?|temporary|temp|vendor|government|competitors?|clients?|customers?)\b/.test(asked)) return undefined;
  const words = namedWords(asked);
  const isClose = page.workedAt.some((name) => {
    const other = namedWords(name);
    const [a, b] = [plain(name).replaceAll(' ', ''), asked.replaceAll(' ', '')];
    const initials = (/** @type {string} */ text) => plain(text).split(' ').map((word) => word[0]).join('');
    // "S&T Bank" has no word of its own, so any part in common counts.
    if (!other.length && plain(name).split(' ').some((word) => asked.split(' ').includes(word))) return true;
    return initials(name) === b || initials(asked) === a || a.includes(b) || b.includes(a) || other.some((word) => words.includes(word));
  });
  if (isClose) return undefined;
  if (/\b(?:or|and|any|our|its|this|these|the|us|you|subsidiar(?:y|ies)|affiliates?|affiliated|divisions?|brands?)\b/.test(asked)) return 'group';
  // Only a name is written with a capital: "worked at heights" isn't about an employer.
  const written = /\b(?:for|at|by|with)\s+(\S.*)$/i.exec(label)?.[1] ?? '';
  if (!words.length || !/^[\p{Lu}\d]/u.test(written) || /[\/;(]|,(?!\s*(?:inc|llc|llp|ltd|corp|co)\b)/i.test(written)) return undefined;
  return 'named';
}

/** An answer that's likely but not certain, for the Bot to check. @param {Field} field @param {Page} page */
export function likelyAnswer(field, page) {
  const asked = PREVIOUS.exec(plain(field.label))?.[1];
  const no = only(optionsOf(field) ?? [], (option) => option === 'no');
  if (!asked || !no || neverWorkedAt(field.label, asked, page) !== 'group') return undefined;
  return { value: no, reason: 'No saved job matches, and the Applicant has no others. Check that none of them belongs to this employer’s group.' };
}

/** @param {any} value */
export const isBlank = (value) => value === undefined || value === null || value === '' || value === false || (Array.isArray(value) && !value.length);

/** @param {Field} field */
export const optionsOf = (field) => field.options ?? (field.type === 'yes_no' ? ['Yes', 'No'] : undefined);

/** @param {Field} field @param {Page} page @returns {Answer | undefined} */
export function answerKnown(field, page) {
  const options = optionsOf(field);
  if (needsDecision(field)) return undefined;
  if (field.required && onlyAcknowledges(field.label)) {
    if (field.type === 'checkbox') return { value: true };
    const yes = options && only(options, (option) => /^(yes|i (agree|acknowledge|understand|accept)|agree|acknowledged?|accept)\b/.test(option));
    return yes ? { value: field.type === 'multi_choice' ? [yes] : yes } : undefined;
  }
  // "How did you hear about Podium?" names the employer. More words than a name could be asking something else.
  const label = plain(field.label.replace(/^(how did you (?:first )?hear about) (?:[A-Z][\w&.'’-]*\s?){1,4}(?=\W*$)/i, (all, start) =>
    /about (?:[A-Z][\w&.'’-]*\s?)+$/.test(all) ? start + ' us' : all).replace(/^\s*\d{1,2}\s*[.)]\s+/, ''))
    .replace(/^(do|will) you (require|need) ((?:visa |employer |immigration )*sponsorship) (now or in the future|currently or in the future)$/, '$1 you $4 $2 $3')
    .replace(/^(?:please )?(?:select|indicate|specify|provide) (?:your )?(?=(?:gender|ethnicity|race|veterans? status|protected veterans? status|hispanic or latino|degree|highest level of education|school or university|field of study|gpa)$)/, '');
  // The US government's disability form only says "Please check one of the boxes below". Its choices say what it asks.
  if (/^(?:please )?(?:check|select) one of the boxes below$/.test(label) && options &&
      only(options, (option) => /^yes i have a disability\b/.test(option)) && only(options, (option) => /^no i (?:do not|dont) have a disability\b/.test(option))) {
    const saved = page.fact('disability_status');
    const choice = saved && choose('disability_status', saved, options);
    return choice ? { value: field.type === 'multi_choice' ? [choice] : choice, fact: 'disability_status' } : undefined;
  }
  if (/^(?:what is your )?(?:expected |anticipated |intended )?graduation (?:month|year|date)$/.test(label)) {
    const months = 'january february march april may june july august september october november december'.split(' ');
    const date = page.fact('graduation_date') ?? '';
    const iso = /^(\d{4})-(0[1-9]|1[012])(?:-\d{2})?$/.exec(date);
    const named = /^([a-z]+) (\d{4})$/.exec(plain(date));
    const month = iso ? Number(iso[2]) - 1 : months.findIndex((name) => name === named?.[1] || name.slice(0, 3) === named?.[1]);
    const year = page.fact('graduation_year') ?? iso?.[1] ?? named?.[2];
    if (label.endsWith('date') && month >= 0 && year === (iso?.[1] ?? named?.[2])) {
      if (field.type === 'text' && !options && !/\b(?:mm|dd|yyyy)\b/i.test(field.description ?? ''))
        return { value: date, fact: 'graduation_date' };
      if (field.type === 'date' && /\bUse YYYY-MM\./.test(field.description ?? ''))
        return { value: year + '-' + String(month + 1).padStart(2, '0'), fact: 'graduation_date' };
    }
    const key = label.endsWith('year') ? 'graduation_year' : 'graduation_month';
    const saved = page.fact(key);
    const value = saved ?? (key === 'graduation_year' ? year : months[month]);
    if (label.endsWith('date') && options && year && month >= 0 && year === (iso?.[1] ?? named?.[2])) {
      const choice = only(options, (option) => [months[month], months[month].slice(0, 3)].some((name) => option === name + ' ' + year));
      if (choice) return { value: choice, fact: 'graduation_date' };
    } else if (!label.endsWith('date') && value && (field.type === 'text' || field.type === 'choice')) {
      const picked = options ? only(options, (option) => option === plain(value) ||
        (key === 'graduation_month' && months.includes(plain(value)) && (option === plain(value).slice(0, 3) || Number(option) === months.indexOf(plain(value)) + 1))) : value;
      if (picked) return { value: picked, fact: saved ? key : 'graduation_date' };
    }
  }
  // An exact saved employer proves a positive answer. A negative needs every employer to be known.
  const previous = PREVIOUS.exec(label);
  if (previous && options && ['yes_no','choice'].includes(field.type)) {
    const employer = page.employers?.find(({ name }) => plain(name) === previous[1]);
    const yes = only(options, (option) => option === 'yes');
    if (employer && yes) return { value: yes, fact: employer.key };
    const no = only(options, (option) => option === 'no');
    if (no && neverWorkedAt(field.label, previous[1], page) === 'named') return { value: no, fact: 'unlisted_employers' };
  }
  if (label === 'skills' && field.type === 'multi_choice' && options && !field.optionsTotal) {
    const skills = page.fact('skills')?.split(/[,;\n]/).map(plain).filter(Boolean) ?? [];
    const choices = skills.map((skill) => only(options, (option) => skill === option)).filter(Boolean);
    if (choices.length) return { value: [...new Set(choices)], fact: 'skills' };
  }
  if (/^(?:phone )?country(?: code)?$/.test(label) && options && /^(?:\+1\D*\d|(?:\D*\d){10}\D*$)/.test(page.fact('phone') ?? '') && !/^\+(?!1)/.test(page.fact('phone') ?? '') &&
      /^(?:united states(?: of america)?|usa|us)$/.test(plain(page.fact('country') ?? ''))) {
    const dial = only(options, (option) => /^(?:us )?united states(?: of america)? 1$/.test(option));
    if (dial) return { value: dial, fact: 'phone' };
  }
  if (label === 'location city' && page.fact('city')) {
    const parts = ['city', 'state_region', 'country'].map(page.fact);
    if (field.type === 'text') return { value: parts[0], fact: 'city' };
    if (field.type === 'search' && parts.every(Boolean)) return { value: parts.join(', '), fact: 'city' };
  }
  if (label === 'full permanent address' && ['text', 'long_text'].includes(field.type)) {
    const address = page.fact('permanent_address');
    if (address) return { value: address, fact: 'permanent_address' };
  }
  if (label === 'full legal name' && field.type === 'text') {
    const full = page.fact('full_legal_name');
    if (full) return { value: full, fact: 'full_legal_name' };
    const names = ['first_name', 'middle_name', 'last_name'].map(page.fact);
    if (names.every(Boolean)) return { value: names.join(' '), fact: 'first_name' };
  }
  const minimum = /^do you have (?:a |an )?(?:cumulative )?gpa of ([0-4](?:\.\d+)?) or higher\??\s*[*]?$/i.exec(field.label);
  const gpa = page.fact('gpa');
  if (minimum && options && gpa && /^[0-4](?:\.\d+)?$/.test(gpa) && Number(gpa) <= 4 && Number(minimum[1]) <= 4) {
    const answer = only(options, (option) => option === (Number(gpa) >= Number(minimum[1]) ? 'yes' : 'no'));
    return answer && ['choice', 'yes_no'].includes(field.type) ? { value: answer, fact: 'gpa' } : undefined;
  }
  if (field.type === 'search' && label === 'city' && (hasAddress(page) || page.labels.includes('first name'))) {
    const location = ['city', 'state_region', 'country'].map(page.fact);
    if (location.every(Boolean)) return { value: location.join(', '), fact: 'city' };
  }
  if (field.type === 'text' && page.fact('work_1_current') === 'Yes' && !page.fact('work_1_end_date')) {
    const key = /^current (company|employer)$/.test(label) ? 'work_1_company' : /^current (job )?title$/.test(label) ? 'work_1_title' : undefined;
    if (key && page.fact(key)) return { value: page.fact(key), fact: key };
  }
  if (field.type === 'text' && page.currentJob &&
      page.labels.includes('company') && page.labels.includes('job title')) {
    const fact = label === 'company' ? 'current_company' : label === 'job title' ? 'current_title' : undefined;
    if (fact && page.fact(fact)) return { value: page.fact(fact), fact };
  }
  // Greenhouse's education dates. Beside a job's boxes, an end date could be the job's.
  if (/^end (?:date )?year$/.test(label) && field.type === 'text' && page.labels.includes('school') && page.labels.includes('degree') &&
      !page.labels.some((name) => /\b(?:company|employer|job title)\b/.test(name))) {
    const year = page.fact('graduation_year') ?? /\b(?:19|20)\d{2}\b/.exec(page.fact('graduation_date') ?? '')?.[0];
    if (year) return { value: year, fact: page.fact('graduation_year') ? 'graduation_year' : 'graduation_date' };
  }
  const education = page.labels.some((name) => ['school or university', 'college name', 'college or university', 'university name'].includes(name)) && page.labels.includes('degree');
  if (education && label === 'average grade' && field.type === 'text' && page.fact('gpa')) return { value: page.fact('gpa'), fact: 'gpa' };
  if (/^(?:(?:what is your )?(?:expected |anticipated |intended )?(?:graduation (?:date|year)|degree completion date)|to actual or expected)$/.test(label) &&
      (label !== 'to actual or expected' || education) && ['date', 'text'].includes(field.type)) {
    const yearOnly = label.endsWith('year') || /\bUse YYYY\./.test(field.description ?? '');
    const fact = yearOnly && page.fact('graduation_year') ? 'graduation_year' : 'graduation_date';
    const date = page.fact(fact);
    if (yearOnly && date) {
      const year = /^(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) |(?:0?[1-9]|1[0-2])\/)(\d{4})$/i.exec(date);
      if (year) return { value: year[1], fact };
    }
    if (!date || !/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date)) return undefined;
    if (yearOnly) return { value: date.slice(0, 4), fact };
    if (field.type === 'date' && date.length === 10) return { value: date, fact };
    return undefined;
  }
  if (field.type === 'long_text' && !/\b(?:salary|compensation|pay)\b/.test(label)) return undefined;
  if (!['text', 'long_text', 'choice', 'yes_no', 'multi_choice', 'search'].includes(field.type)) return undefined;
  if (field.type === 'text' && /^(?:do you have a linkedin account that would help us understand your experience|would you be willing to share your linkedin profile with us|if you are willing to share your linkedin profile please provide the link below)$/.test(label) && page.fact('linkedin'))
    return { value: page.fact('linkedin'), fact: 'linkedin' };
  for (const [wording, key, work] of QUESTIONS) {
    if (!wording.test(label)) continue;
    const value = work ? work(page) : page.fact(key);
    if (!value) return undefined;
    if (field.type === 'text' || (key === 'salary_expectation' && field.type === 'long_text')) return { value, fact: key };
    if ((field.type === 'search' || field.type === 'multi_choice') && ['school', 'field_of_study', 'heard_about', 'degree'].includes(key)) {
      const answer = (options && choose(key, value, options)) || value;
      return { value: field.type === 'multi_choice' ? [answer] : answer, fact: key };
    }
    const option = options && choose(key, value, options);
    return option ? { value: field.type === 'multi_choice' ? [option] : option, fact: key } : undefined;
  }
  return undefined;
}
