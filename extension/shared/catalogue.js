/**
 * The questions most applications ask, shared by the memory page and the Bot's
 * commands. Each has a stable key, so a reworded question finds the same Saved Fact.
 *
 * @typedef {{
 *   key: string,
 *   section: 'contact' | 'work' | 'conditions' | 'permission' | 'background' | 'demographics',
 *   label: string,
 *   question: string,
 *   sensitive?: boolean,
 *   optional?: boolean,
 *   choices?: string[],
 *   custom?: boolean,
 *   usual?: string,
 *   hint?: string,
 *   example?: string,
 *   input?: 'email' | 'tel' | 'url',
 *   autocomplete?: string,
 * }} CommonFact
 * `custom` means the Applicant can write an answer that isn't one of the choices.
 * `usual` is what most people answer. It's only saved when the Applicant chooses to use it.
 */

export const DECLINE = 'Prefer not to say';

/** @type {CommonFact[]} */
export const CATALOGUE = [
  { key: 'first_name', section: 'contact', label: 'First name', question: 'What is your legal first name?', autocomplete: 'given-name' },
  { key: 'last_name', section: 'contact', label: 'Last name', question: 'What is your legal last name?', autocomplete: 'family-name' },
  { key: 'preferred_name', section: 'contact', label: 'Preferred name', question: 'What name do you like to go by?', optional: true, autocomplete: 'nickname' },
  { key: 'email', section: 'contact', label: 'Email', question: 'What email address should employers use?', input: 'email', autocomplete: 'email' },
  { key: 'phone', section: 'contact', label: 'Phone', question: 'What phone number should employers use?', input: 'tel', autocomplete: 'tel', example: '+1 312 555 0142', hint: 'Start with + and your country code. Some forms insist on it.' },
  { key: 'phone_type', section: 'contact', label: 'Phone type', question: 'What kind of phone is that number for?', optional: true, choices: ['Mobile', 'Landline'], custom: true },
  { key: 'street_address', section: 'contact', label: 'Street address', question: 'What is your street address?', optional: true, autocomplete: 'street-address' },
  { key: 'city', section: 'contact', label: 'City', question: 'What city do you live in?', autocomplete: 'address-level2' },
  { key: 'state_region', section: 'contact', label: 'State or region', question: 'What state, province or region do you live in?', autocomplete: 'address-level1' },
  { key: 'postal_code', section: 'contact', label: 'ZIP or postal code', question: 'What is your ZIP or postal code?', optional: true, autocomplete: 'postal-code' },
  { key: 'country', section: 'contact', label: 'Country', question: 'What country do you live in?', autocomplete: 'country-name' },
  { key: 'linkedin', section: 'contact', label: 'LinkedIn', question: 'What is the address of your LinkedIn profile?', optional: true, input: 'url' },
  { key: 'portfolio', section: 'contact', label: 'Website or portfolio', question: 'What is the address of your website or portfolio?', optional: true, input: 'url' },
  { key: 'github', section: 'contact', label: 'GitHub', question: 'What is the address of your GitHub profile?', optional: true, input: 'url' },

  { key: 'current_company', section: 'work', label: 'Current or most recent company', question: 'What is your current or most recent company?', optional: true, autocomplete: 'organization' },
  { key: 'current_title', section: 'work', label: 'Current or most recent job title', question: 'What is your current or most recent job title?', optional: true, autocomplete: 'organization-title' },
  { key: 'start_date', section: 'work', label: 'How soon could you start?', question: 'How soon could you start, including any notice you need to give?', example: 'two weeks after an offer' },
  { key: 'relocation', section: 'work', label: 'Would you move for a job?', question: 'Are you willing to relocate for a job?', choices: ['Yes', 'No', 'For the right job'] },
  { key: 'workplace_preference', section: 'work', label: 'Where do you want to work?', question: 'Do you prefer remote, hybrid or on-site work?', choices: ['Remote', 'Hybrid', 'On-site', 'No preference'] },
  { key: 'full_time_hours', section: 'work', label: 'Can you work full time, 40 hours a week?', question: 'Can you work full time, 40 hours a week?', optional: true, choices: ['Yes', 'No'] },
  { key: 'onsite_five_days', section: 'work', label: 'Can you work on-site five days a week?', question: 'Can you work on-site five days a week?', optional: true, choices: ['Yes', 'No'] },
  { key: 'availability_start', section: 'work', label: 'First day you could work', question: 'What is the first date you could work?', optional: true, example: '2027-05-17', hint: 'Year, month and day. With the last day, it answers internship dates.' },
  { key: 'availability_end', section: 'work', label: 'Last day you could work', question: 'If you’re only free for part of the year, what is the last date you could work?', optional: true, example: '2027-08-20', hint: 'Leave this out if you’re looking for a permanent job.' },
  { key: 'heard_about', section: 'work', label: 'How do you usually hear about jobs?', question: 'How do you usually hear about jobs?', example: 'LinkedIn' },

  { key: 'essential_duties', section: 'conditions', label: 'Can you do the main duties of the jobs you apply for?', question: 'Can you perform the essential duties of the role?', optional: true, choices: ['Yes', 'No'], usual: 'Yes' },
  { key: 'reliable_transportation', section: 'conditions', label: 'Can you get to work reliably?', question: 'Do you have reliable transportation for work?', optional: true, choices: ['Yes', 'No'], usual: 'Yes' },
  { key: 'onsite_work', section: 'conditions', label: 'Can you work on-site or hybrid?', question: 'Can you work on-site or on a hybrid schedule at the job location?', optional: true, choices: ['Yes', 'No'], usual: 'Yes' },
  { key: 'travel_overtime_availability', section: 'conditions', label: 'Can you travel or work overtime?', question: 'Can you travel or work overtime if needed?', optional: true, choices: ['Yes', 'No'], custom: true, usual: 'Yes' },
  { key: 'evenings_weekends', section: 'conditions', label: 'Can you work evenings or weekends?', question: 'Can you work evenings, weekends or a flexible schedule if needed?', optional: true, choices: ['Yes', 'No'], custom: true, usual: 'Yes' },
  { key: 'background_check', section: 'conditions', label: 'Is a background check OK?', question: 'Will you agree to a background check, including references, if a job requires it?', optional: true, choices: ['Yes', 'No'], usual: 'Yes' },
  { key: 'drug_test', section: 'conditions', label: 'Is a drug test OK?', question: 'Will you agree to a drug test if a job requires it?', optional: true, choices: ['Yes', 'No'], usual: 'Yes' },
  { key: 'outside_paid_work_during_internship', section: 'conditions', label: 'Would you do other paid work at the same time?', question: 'Will you do other compensated work during the job or internship?', optional: true, choices: ['No', 'Yes'], usual: 'No' },
  { key: 'restrictive_employment_agreement', section: 'conditions', label: 'Does an agreement limit where you can work?', question: 'Have you signed an agreement with an employer that restricts working for other companies?', optional: true, choices: ['No', 'Yes'], custom: true, usual: 'No', hint: 'Such as a non-compete with an earlier employer.' },
  { key: 'unlisted_employers', section: 'conditions', label: 'Have you worked anywhere your résumé leaves out?', question: 'Have you worked for any employer that isn’t on your résumé? If so, which?', optional: true, choices: ['No'], custom: true, usual: 'No', hint: 'Many employers ask whether you’ve worked for them before.' },
  { key: 'employer_connections', section: 'conditions', label: 'Do family or friends work where you might apply?', question: 'Do any of your relatives or close friends work for an employer you might apply to? If so, who and where?', optional: true, choices: ['No'], custom: true, usual: 'No' },
  { key: 'accommodations_needed', section: 'conditions', label: 'Do you need accommodations to do a job?', question: 'Do you need any accommodations to perform the role’s duties?', sensitive: true, optional: true, choices: ['No', 'Yes', DECLINE], custom: true },

  { key: 'work_authorization', section: 'permission', label: 'Which countries can you legally work in?', question: 'Which countries are you legally authorized to work in?', sensitive: true, example: 'United States' },
  { key: 'sponsorship_now', section: 'permission', label: 'Do you need a visa sponsor now?', question: 'Do you need an employer to sponsor a work visa for you now?', sensitive: true, choices: ['No', 'Yes'] },
  { key: 'sponsorship_future', section: 'permission', label: 'Will you need a visa sponsor later?', question: 'Will you need an employer to sponsor a work visa for you in the future?', sensitive: true, choices: ['No', 'Yes'] },
  { key: 'us_citizen', section: 'permission', label: 'Are you a US citizen?', question: 'Are you a US citizen?', sensitive: true, optional: true, choices: ['Yes', 'No'], hint: 'Some US jobs can only take citizens or permanent residents.' },
  { key: 'visa_status', section: 'permission', label: 'Current visa or work permit', question: 'What visa or work permit do you have, if any?', sensitive: true, optional: true },
  { key: 'salary_expectation', section: 'permission', label: 'What pay are you looking for?', question: 'What salary are you looking for?', sensitive: true, example: '$95,000 to $110,000 a year', hint: 'A figure, a range or “Negotiable” all work.' },

  { key: 'over_18', section: 'background', label: 'Are you 18 or older?', question: 'Are you at least 18 years old?', sensitive: true, choices: ['Yes', 'No'] },
  { key: 'criminal_history', section: 'background', label: 'Have you ever been convicted of a crime?', question: 'Have you ever been convicted of a crime?', sensitive: true, choices: ['No', 'Yes', DECLINE], custom: true },

  { key: 'gender', section: 'demographics', label: 'Gender', question: 'What is your gender?', sensitive: true, choices: ['Woman', 'Man', 'Non-binary', DECLINE], custom: true },
  { key: 'pronouns', section: 'demographics', label: 'Pronouns', question: 'What are your pronouns?', sensitive: true, optional: true, choices: ['She/her', 'He/him', 'They/them', DECLINE], custom: true },
  {
    key: 'race_ethnicity', section: 'demographics', label: 'Race or ethnicity', question: 'What is your race or ethnicity?', sensitive: true, custom: true,
    choices: ['American Indian or Alaska Native', 'Asian', 'Black or African American', 'Native Hawaiian or Other Pacific Islander', 'White', 'Two or more races', DECLINE],
  },
  { key: 'hispanic_latino', section: 'demographics', label: 'Are you Hispanic or Latino?', question: 'Are you Hispanic or Latino?', sensitive: true, choices: ['No', 'Yes', DECLINE] },
  {
    key: 'veteran_status', section: 'demographics', label: 'Veteran status', question: 'What is your veteran status?', sensitive: true,
    choices: ['Not a veteran', 'Protected veteran', 'Veteran, but not a protected veteran', DECLINE],
  },
  { key: 'disability_status', section: 'demographics', label: 'Do you have a disability?', question: 'Do you have a disability, or have you had one in the past?', sensitive: true, choices: ['No', 'Yes', DECLINE] },
  { key: 'sexual_orientation', section: 'demographics', label: 'Sexual orientation', question: 'What is your sexual orientation?', sensitive: true, optional: true, choices: ['Straight', 'Gay or lesbian', 'Bisexual', DECLINE], custom: true },
  { key: 'transgender', section: 'demographics', label: 'Are you transgender?', question: 'Are you transgender?', sensitive: true, optional: true, choices: ['No', 'Yes', DECLINE] },
];

/** @param {string} key */
export const commonFact = (key) => CATALOGUE.find((fact) => fact.key === key);

const SENSITIVE_WORDS = [
  // Visa status
  /\bvisas?\b|sponsor|immigra|citizen|\bnationality\b|green card|permanent residen|\bh ?1 ?b\b/,
  /\bwork(ing)? (permit|authori[sz]|eligib|status|rights)|\bu\.?s\.? person\b|(authori[sz]ed|eligible|eligibility|right|permitted|allowed|permission) to (legally |lawfully )?(work|be employed)|employment (authori[sz]|eligib)/,
  /\b(legal|lawful)(ly)?\b.{0,40}\b(work|employ)|\b(work|employ)\w*\b.{0,40}\b(legal|lawful)ly\b/,
  // Salary
  /salar(y|ies)|compensation|\bctc\b|\bote\b|\bcomp (expectation|range|requirement)|remuneration|\bwages?\b|\bpay (are you looking for|rate|range|expectation|requirement)|\b(desired|expected|current|target|minimum|hourly|yearly|annual) (base )?(pay|rate|earnings|income)\b/,
  // Criminal history
  /criminal|convict|felon|misdemeanou?r|\barrest|\bcrimes?\b|(plead|pled|pleaded) (guilty|no contest)/,
  // Demographics
  /\bgender|\bsex\b|sexual|transgender|\blgbt|pronoun|\brac(e|ial)\b|ethnic|hispanic|\blatin[aoxe]\b|veteran|military (service|status)|\bserved in the (military|armed)|disabilit|\bdisabled\b|\baccommodations?\b/,
  /\bdate of birth\b|\bbirth ?(date|day)\b|\bdob\b|\bhow old\b|\byour age\b|\bage (group|range)\b|\b(over|at least|above) (the age of )?(18|21)\b|\b(18|21) (years|or older|or over)|\breligio|\bmarital\b/,
];

/** Whether a question's wording asks for a Sensitive Fact. @param {string} wording */
export function looksSensitive(wording) {
  const text = wording.toLowerCase().replace(/[\s_\-–—]+/g, ' ');
  return SENSITIVE_WORDS.some((pattern) => pattern.test(text));
}
