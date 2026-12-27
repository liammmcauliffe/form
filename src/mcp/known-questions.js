/**
 * The questions Form answers from Saved Facts without the Bot. Each has to match in full,
 * because a wrong answer costs more than leaving the question to the Bot: anything with a
 * twist, such as "without sponsorship", isn't here on purpose.
 */
import { DECLINE } from '../../extension/shared/catalogue.js';
import { isAgreementField, onlyAcknowledges } from './sensitive.js';

/**
 * @typedef {{id: string, label: string, type: string, required?: boolean, value: any, options?: string[], optionsTotal?: number, description?: string}} Field
 * @typedef {{value: any, fact?: string}} Answer
 * @typedef {{fact: (key: string) => string | undefined, labels: string[]}} Page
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
  if (WORDED[key]?.[value]) return only(options, (option) => WORDED[key][value].test(option));
  if (key === 'country' && /^(united states|usa?|united states of america)$/.test(wanted)) return only(options, (option) => /^(united states( of america)?( usa?)?|usa?|us united states)$/.test(option));
  if (key === 'race_ethnicity') return only(options, (option) => option.replace(/ not hispanic or latino$| united states of america$/, '') === wanted);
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
  return US.test(allowed) && !NOT.test(allowed) && labels.some((label) => US.test(label));
};
/** The page asks for a home address, so a bare "City" is the Applicant's. @param {Page} page */
const hasAddress = ({ labels }) => labels.some((label) => /^((zip|postal)( zip| postal| or postal)?( code)?|(home |street )*address( line)?( 1)?)$/.test(label));
/** Only a plain yes or no. @param {string} key @returns {(page: Page) => string | undefined} */
const yesNo = (key) => ({ fact }) => (YN.test(fact(key) ?? '') ? fact(key) : undefined);
/** @param {string} key @param {string} value @returns {(page: Page) => string | undefined} */
const onlyIf = (key, value) => ({ fact }) => (fact(key) === value ? value : undefined);

/**
 * [the question in full, the fact, how to get the answer from it if not as it stands]
 * @type {[RegExp, string, ((page: Page) => string | undefined)?][]}
 */
const QUESTIONS = [
  [/^(your )?(legal )?(first|given) names?$/, 'first_name'],
  [/^(your )?(legal )?(last|family) name$|^(legal )?surname$/, 'last_name'],
  [/^(your )?preferred( first)? name$/, 'preferred_name'],
  [/^(your )?((full|legal) )*name$/, 'first_name', ({ fact }) => fact('first_name') && fact('last_name') && `${fact('first_name')} ${fact('last_name')}`],
  [/^(confirm )?(your )?e ?mail( address)?$/, 'email'],
  [/^(your )?(mobile |cell |primary )?(phone|telephone|mobile|cell)( number)?$/, 'phone', ({ fact, labels }) =>
    // The code has a box of its own on some sites.
    labels.some((label) => /\bcountry\b.*\b(code|phone)\b|\bphone\b.*\bcode\b/.test(label)) ? fact('phone')?.match(/^\+1\D*(\d.*)$/)?.[1] : fact('phone')],
  [/^(home |street )*address( line)?( 1)?$/, 'street_address'],
  [/^(zip|postal)( zip| postal| or postal)?( code)?$/, 'postal_code'],
  [/^(home )?city$/, 'city', (page) => (hasAddress(page) ? page.fact('city') : undefined)],
  [/^(home )?(state|province|region|state (or )?(province|region|territory)|state province region)$/, 'state_region', (page) => (hasAddress(page) ? page.fact('state_region') : undefined)],
  [/^(home )?country$/, 'country', (page) => (hasAddress(page) ? page.fact('country') : undefined)],
  [/^country of residence$|^(what|which) country do you (currently )?(live|reside) in$/, 'country'],
  [/^(your )?linked ?in( profile)?( url| link| address)?$/, 'linkedin'],
  [/^(your )?git ?hub( profile)?( url| link| address)?$/, 'github'],
  [/^(your )?(personal )?(website|portfolio|website or portfolio|portfolio website)( url| link| address)?$/, 'portfolio'],
  [/^(what is your )?(current |cumulative |overall )*gpa$/, 'gpa'],
  [/^how did you (first )?(hear|learn|find out) about (us|this (job|role|position|opportunity|opening)|the (job|role|position|opportunity))$/, 'heard_about'],

  [/^are you (currently |legally |lawfully )*(authorized|authorised|eligible|permitted) to (legally |lawfully )?work (lawfully |legally )?in the (united states( of america)?|u s( a)?|usa?)( for any employer)?$/, 'work_authorization', (page) => (inUs(page) ? 'Yes' : undefined)],
  [/^(will|do) you (now or in the future|now or at any time in the future|currently or in the future) (require|need) (employer |visa |immigration |company )*sponsorship( for (an )?(employment|work|immigration)( based)?( visa)?( status)?| to work in the (united states|u s|us))?( e g h ?1b( visa)?( status)?)?$/, 'sponsorship_future', (page) => {
    const both = [page.fact('sponsorship_now'), page.fact('sponsorship_future')];
    if (!inUs(page) || both.some((value) => !YN.test(value ?? ''))) return undefined;
    return both.includes('Yes') ? 'Yes' : 'No';
  }],
  [/^(what is your )?(current )?(visa|immigration) (type|status)$/, 'visa_status'],
  // A rule about using the posted pay depends on the job, so then it's the Bot's to answer.
  [/^(what (is|are) your )?(desired|expected) (salary|compensation|pay)( expectations?)?$|^(what (is|are) your )?(salary|compensation|pay) (expectations?|requirements?)$/, 'salary_expectation', ({ fact }) => (fact('salary_based_on_posted_range') ? undefined : fact('salary_expectation'))],
  [/^are you (at least |over )?(the age of )?18( years)?( of age| old)?( or (older|over))?$/, 'over_18', onlyIf('over_18', 'Yes')],
  // "No" to any crime is "No" to each kind of crime. "Yes" needs the Bot.
  [/^have you ever been convicted of a (crime|felony|misdemeanor|felony or (a )?misdemeanor|misdemeanor or (a )?felony|criminal offense)$/, 'criminal_history', onlyIf('criminal_history', 'No')],

  [/^(are you able to|can you) perform the essential (functions|duties)( and (functions|duties|responsibilities))? of (the|this) (job|role|position)( with or without (a )?(reasonable )?accommodations?)?$/, 'essential_duties', yesNo('essential_duties')],
  [/^do you have (a )?reliable (means of |form of )?transportation( to( and from)? work)?$/, 'reliable_transportation', yesNo('reliable_transportation')],
  [/^(are you willing to|will you|would you be willing to|do you agree to) (undergo|submit to|complete|consent to) a (pre employment )?background (check|screening|investigation)$/, 'background_check', yesNo('background_check')],
  [/^(are you willing to|will you|would you be willing to|do you agree to) (undergo|submit to|complete|consent to|take) a (pre employment )?drug (test|screen|screening)$/, 'drug_test', yesNo('drug_test')],
  [/^are you (willing|open|able) to relocate( for this (job|role|position))?$/, 'relocation', yesNo('relocation')],

  [/^(what is your )?gender( identity)?$|^sex$/, 'gender'],
  [/^(what are your |your )?pronouns$/, 'pronouns'],
  [/^(what is your )?sexual orientation$/, 'sexual_orientation'],
  [/^(are you |do you identify as )transgender$/, 'transgender'],
  [/^(are you )?hispanic (or )?latino$/, 'hispanic_latino'],
  [/^(what is your )?(race|ethnicity|race (or )?ethnicity|race and ethnicity)$/, 'race_ethnicity', ({ fact }) => (fact('hispanic_latino') === 'Yes' ? undefined : fact('race_ethnicity'))],
  [/^(what is your )?(protected )?veteran status$|^are you a protected veteran$/, 'veteran_status'],
  [/^(what is your )?disability status$|^do you have a disability$/, 'disability_status'],
];

/** @param {any} value */
export const isBlank = (value) => value === undefined || value === null || value === '' || value === false || (Array.isArray(value) && !value.length);

/** @param {Field} field */
export const optionsOf = (field) => field.options ?? (field.type === 'yes_no' ? ['Yes', 'No'] : undefined);

/** @param {Field} field @param {Page} page @returns {Answer | undefined} */
export function answerKnown(field, page) {
  const options = optionsOf(field);
  if (isAgreementField(field)) return undefined;
  if (field.required && onlyAcknowledges(field.label)) {
    if (field.type === 'checkbox') return { value: true };
    const yes = options && only(options, (option) => /^(yes|i (agree|acknowledge|understand|accept)|agree|acknowledged?|accept)\b/.test(option));
    return yes ? { value: field.type === 'multi_choice' ? [yes] : yes } : undefined;
  }
  // A date needs working out, a search has to be looked up, and a lone checkbox can mean anything.
  if (!['text', 'choice', 'yes_no', 'multi_choice'].includes(field.type)) return undefined;
  const label = plain(field.label);
  for (const [wording, key, work] of QUESTIONS) {
    if (!wording.test(label)) continue;
    const value = work ? work(page) : page.fact(key);
    if (!value) return undefined;
    if (field.type === 'text') return { value, fact: key };
    const option = options && choose(key, value, options);
    return option ? { value: field.type === 'multi_choice' ? [option] : option, fact: key } : undefined;
  }
  return undefined;
}
