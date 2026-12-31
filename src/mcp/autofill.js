/** Fills in what Form can answer from Memory, and learns from what the Bot fills in. */
import { readSettings } from '../store/settings.js';
import { listFacts } from '../store/facts.js';
import { learnMatch, recallMatch } from '../store/matches.js';
import { findConflicts } from './conflicts.js';
import { decided, rememberDecisions } from './decisions.js';
import { firstDay } from './dates.js';
import { answerKnown, choose, isBlank, likelyAnswer, localPhone, optionsOf, plain } from './known-questions.js';
import { stateNames } from './places.js';
import { looksSensitive } from '../../extension/shared/catalogue.js';
import { FormError } from '../../extension/shared/peer.js';
import { needsDecision, needsFact } from './sensitive.js';

/** An answer can bring up more questions, so look again, but not forever. */
const ROUNDS = 4;
/** How long to wait for a site that's still reading the résumé it was given. */
const PARSING_MS = 12_000;
/** Each skill takes a search of its own. */
const MAX_SKILLS = 12;

/** Nothing has been answered here: it's empty, or a list still shows the choice it opened with. @param {any} field */
const isOpen = (field) => isBlank(field.value) || field.untouched === true;

// Applicants can name their own facts. Only use an alias if it gives one unambiguous answer.
const aliases = /** @type {Record<string, string[]>} */ ({
  phone: ['phone_number', 'contact_phone'],
  linkedin: ['linkedin_url', 'linkedin_profile'],
  county: ['county_of_residence'],
  heard_about: ['referral_source', 'how_did_you_hear_about_us'],
  work_1_company: ['work_experience_1_company', 'work_1_employer', 'employer_1'],
  work_1_title: ['work_experience_1_title', 'work_1_job_title', 'job_title_1'],
  academic_level: ['academic_year', 'class_standing', 'school_year'],
  gpa: ['cumulative_gpa', 'overall_gpa', 'college_gpa', 'university_gpa'],
  school: ['university', 'school_name', 'college_name', 'university_name'],
  degree: ['degree_name', 'degree_type', 'current_degree', 'degree_pursuing'],
  field_of_study: ['major', 'college_major', 'academic_major', 'current_major'],
  graduation_date: ['expected_graduation_date', 'anticipated_graduation_date'],
  graduation_month: ['expected_graduation_month'],
  graduation_year: ['expected_graduation_year'],
  phone_type: ['phone_device_type', 'contact_phone_type'],
  us_citizen: ['us_citizenship', 'is_us_citizen', 'united_states_citizen', 'u_s_citizen'],
  portfolio: ['website', 'personal_website', 'portfolio_url', 'website_url'],
  availability_start: ['available_from', 'internship_start_date', 'earliest_start_date'],
  availability_end: ['available_until', 'internship_end_date'],
  full_time_hours: ['full_time_availability', 'can_work_full_time'],
});

const factsByKey = () => new Map(listFacts().map((fact) => [fact.key, fact]));

/** The labels a form uses once. Two fields called "First name" can be about two people. @param {any[]} fields */
function usedOnce(fields) {
  const counts = new Map();
  for (const { label } of fields) counts.set(plain(label), (counts.get(plain(label)) ?? 0) + 1);
  return (/** @type {any} */ field) => plain(field.label) !== '' && counts.get(plain(field.label)) === 1;
}

/** Match a job only when both identifying fields exist and neither conflicts with the record.
 * @param {any[]} fields @param {(key:string) => string | undefined} fact */
function workAnswers(fields, fact) {
  const answers = new Map();
  const names = /** @type {Record<string,string>} */ ({
    company: 'company', employer: 'company', 'employer name': 'company', 'job title': 'title',
    from: 'start_date', 'start date': 'start_date', to: 'end_date', 'end date': 'end_date',
    responsibilities: 'description', 'role description': 'description', 'i currently work here': 'current',
  });
  for (const number of new Set(fields.map((field) => field.workEntry ?? 0))) {
    const row = fields.filter((field) => (field.workEntry ?? 0) === number);
    const prefix = 'work_' + (number || 1) + '_';
    const columns = row.map((field) => ({ field, key: names[plain(field.label)] })).filter(({ key }) => key);
    if (!number && !columns.some(({ key }) => key === 'current' || key === 'description')) continue;
    if (new Set(columns.map(({ key }) => key)).size !== columns.length) continue;
    if (!['company', 'title'].every((key) => columns.some((item) => item.key === key))) continue;
    if (!fact(prefix + 'company') || !fact(prefix + 'title')) continue;
    const current = fact(prefix + 'current');
    if (columns.some(({ key, field }) => !isBlank(field.value) &&
      (key === 'current' ? current !== 'Yes' : !fact(prefix + key) ||
        plain(String(field.value)) !== plain(fact(prefix + key) ?? '')))) continue;
    for (const { field, key } of columns) {
      const source = prefix + key;
      const value = fact(source);
      if (!value || !isBlank(field.value)) continue;
      if (key === 'current') {
        if (value === 'Yes' && field.type === 'checkbox' && !fact(prefix + 'end_date')) answers.set(field.id, { value: true, fact: source });
      } else if (key === 'start_date' || key === 'end_date') {
        if (field.type !== 'date' || (key === 'end_date' && current === 'Yes')) continue;
        const month = /\bUse YYYY-MM\./.test(field.description ?? '');
        if (/^\d{4}-(?:0[1-9]|1[0-2])(?:-\d\d)?$/.test(value) && (month || value.length === 10))
          answers.set(field.id, { value: month ? value.slice(0, 7) : value, fact: source });
      } else if (field.type === 'text' || field.type === 'long_text') answers.set(field.id, { value, fact: source });
    }
  }
  return answers;
}

/**
 * The one place in a city list that's in the Applicant's state. Many states can have a city by the same name.
 * @param {number} tab @param {string} field @param {(key: string) => string | undefined} fact @param {import('./link.js').Link} link
 * @returns {Promise<string | undefined>}
 */
async function findCity(tab, field, fact, link) {
  const [city, state] = [fact('city') ?? '', fact('state_region') ?? ''];
  if (!city || !state) return undefined;
  for (const query of [`${city}, ${state}`, city]) {
    const { options = [], optionsTotal } = /** @type {any} */ (await link.request('form.search', { tab, field, query }));
    if (optionsTotal) continue;
    const places = options.filter((/** @type {string} */ option) => {
      const [first, ...rest] = option.split(',').map(plain);
      return first === plain(city) && stateNames(state).some((name) => rest.includes(name));
    });
    if (places.length) return places.length === 1 ? places[0] : undefined;
  }
  return undefined;
}

/**
 * Looks for a school, degree or subject in a list that doesn't take it as it's saved.
 * @param {number} tab @param {any} field @param {{value: any, fact?: string}} saved @param {import('./link.js').Link} link
 * @returns {Promise<{value?: string, suggested?: string}>}
 */
async function findStudy(tab, field, { value, fact = '' }, link) {
  const wanted = String([value].flat()[0]);
  const words = plain(wanted).split(' ');
  const level = /^b(?:achelor|\s?s\b|\s?a\b)/.test(plain(wanted)) ? 'Bachelor' : /^m(?:aster|\s?s\b|\s?a\b)/.test(plain(wanted)) ? 'Master' : '';
  const queries = fact === 'degree' ? [level] : fact === 'field_of_study' ? [wanted, wanted.split(/\s+/)[0]] : [wanted];
  for (const query of new Set(queries.filter(Boolean))) {
    const reply = /** @type {any} */ (await link.request('form.search', { tab, field: field.id, query }).catch(() => undefined));
    const options = reply?.options ?? [];
    const exact = choose(fact, wanted, options);
    if (exact) return { value: exact };
    // "Computer and Information Science" is close to "Computer Science", which is for the Bot to judge.
    const near = fact === 'field_of_study' ? options.filter((/** @type {string} */ option) => words.every((word) => plain(option).split(' ').includes(word))) : [];
    if (near.length === 1) return { suggested: near[0] };
  }
  return {};
}
const STUDIES = ['school', 'degree', 'field_of_study'];

/** Waits while a site reads the résumé, which keeps its boxes turned off and would overwrite them. @param {number} tab @param {any} form @param {import('./link.js').Link} link */
async function afterParsing(tab, form, link) {
  const isParsing = (/** @type {any} */ page) => !page.submitted && page.uploads?.some((/** @type {any} */ { file }) => file) &&
    page.fields?.filter((/** @type {any} */ { disabled }) => disabled).length >= 3;
  for (const deadline = Date.now() + PARSING_MS; isParsing(form) && Date.now() < deadline; ) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    form = await link.request('form.read', { tab });
  }
  return form;
}

/** Reads a Saved Fact by its key, or by another name the Applicant gave it. @param {ReturnType<typeof factsByKey>} facts */
export function reader(facts) {
  // The Bot needs the posting or a fresh reply before it can answer these.
  const useTarget = readSettings().salaryStrategy === 'saved_target';
  const source = (/** @type {string} */ key) => {
    if (facts.has(key)) return key;
    const numbered = /^work_(\d+)_(company|title|description|current|start_date|end_date)$/.exec(key);
    const alternatives = [...(aliases[key] ?? [])];
    if (numbered) {
      const [, n, column] = numbered;
      alternatives.push('work_experience_' + n + '_' + column, 'employment_' + n + '_' + column);
      if (column === 'company') alternatives.push('work_' + n + '_employer', 'employer_' + n);
      if (column === 'title') alternatives.push('work_' + n + '_job_title', 'job_title_' + n);
    }
    const keys = alternatives.filter((alias) => facts.has(alias));
    return new Set(keys.map((alias) => facts.get(alias)?.value)).size === 1 ? keys[0] : key;
  };
  return { source, fact: (/** @type {string} */ key) => key === 'salary_expectation' && !useTarget ? undefined : facts.get(source(key))?.value };
}

/** What a page holds that differs from Memory. @param {any} form @param {Set<string>} [given] what Form just answered */
export function conflictsIn(form, given = new Set()) {
  if (form?.submitted || !Array.isArray(form?.fields)) return [];
  const isOnly = usedOnce(form.fields);
  const page = { fact: reader(factsByKey()).fact, labels: form.fields.map((/** @type {any} */ { label }) => plain(label)) };
  return findConflicts(form.fields, page, (field) => given.has(field.id) || !isOnly(field));
}

/** @param {number} tab @param {import('./link.js').Link} link */
export async function autofill(tab, link) {
  const facts = factsByKey();
  const { source, fact } = reader(facts);
  const employers = [...facts].flatMap(([key, item]) => {
    const match = /^(?:(?:work|work_experience|employment)_(\d+)_(?:company|employer)|employer_(\d+))$/.exec(key);
    if (!match) return [];
    const prefix = 'work_' + (match[1] || match[2]) + '_';
    return fact(prefix + 'current') === 'No' && fact(prefix + 'company') === item.value ? [{ name: item.value, key }] : [];
  });
  const workedAt = [...facts].flatMap(([key, { value }]) =>
    /^(?:(?:work|work_experience|employment)_\d+_(?:company|employer)|employer_\d+|current_company)$/.test(key) ? [value] : []);
  // One current job alone isn't a work history.
  const hasHistory = Boolean(fact('work_1_company'));
  let form = await afterParsing(tab, /** @type {any} */ (await link.request('form.read', { tab })), link);
  /** Set when Chrome had emptied the tab. The forms that follow don't say so again. */
  const { reopened, message } = form;
  const tried = new Set();
  const betterChoices = new Map();
  /** Close, but not the same as what's saved. @type {Map<string, string>} */
  const near = new Map();
  for (const section of ['Work Experience', 'Education']) {
    if (form.submitted || form.login?.length || form.checks?.length) break;
    const ready = section === 'Education' ? fact('school') && fact('degree') : fact('work_1_company') && fact('work_1_title');
    const buttons = (form.buttons ?? []).filter((/** @type {any} */ b) =>
      b.emptySection && b.kind === 'add' && !b.disabled && plain(b.label) === plain('Add ' + section));
    if (!ready || buttons.length !== 1) continue;
    const reply = /** @type {any} */ (await link.request('form.press', { tab, button: buttons[0].id }));
    if (!reply.form || reply.form.tab !== tab || reply.form.url !== form.url) {
      return { filled: [], results: [], form: await link.request('form.read', { tab }) };
    }
    form = reply.form;
  }
  /** @type {Map<string, {field: string, question: string, value: any, fact?: string}>} */
  const filled = new Map();
  /** @type {any[]} */
  const results = [];
  /** @type {{field: string, question: string, value: string, fact: string} | undefined} */
  let refusedPhone;

  for (let round = 0; round < ROUNDS && !form.submitted && Array.isArray(form.fields); round++) {
    const isOnly = usedOnce(form.fields);
    const page = {
      fact, employers, workedAt: hasHistory ? workedAt : [], jobCountry: form.jobCountry,
      labels: form.fields.map((/** @type {any} */ { label }) => plain(label)),
      currentJob: form.fields.some((/** @type {any} */ field) =>
        field.type === 'checkbox' && field.value === true && isOnly(field) && plain(field.label) === 'i currently work here'),
    };
    const work = workAnswers(form.fields, fact);
    // A Workday group is navigation, never an answer. Search it without selecting a leaf.
    for (const field of form.fields) {
      if (round || !isOnly(field) || needsDecision(field) || !isOpen(field) || field.disabled ||
          !['search', 'multi_choice'].includes(field.type) || !/^(?:how|where) did you (?:first )?(?:hear|learn|find out) about (?:us|(?:this|the|our) (?:job|role|position|opportunity|opening|internship|company))$/.test(plain(field.label)) ||
          !/^(?:company|corporate|employer) (?:careers? )?websites?$/.test(plain(fact('heard_about') ?? ''))) continue;
      const groups = (field.options ?? []).filter((/** @type {string} */ option) => /^(?:job sites|career websites?|company websites?)$/i.test(option));
      if (!groups.length && !answerKnown({ ...field, type: 'choice' }, page)) {
        // The categories can have any name, so look for the website itself.
        const found = /** @type {any} */ (await link.request('form.search', { tab, field: field.id, query: 'website' }));
        const site = found.options?.length && !found.optionsTotal ? answerKnown({ ...field, type: 'choice', options: found.options }, page) : undefined;
        if (site) betterChoices.set(field.id, { ...site, value: field.type === 'multi_choice' ? [site.value] : site.value });
        continue;
      }
      if (groups.length !== 1 || field.optionsTotal) continue;
      const group = groups[0];
      const children = /** @type {any} */ (await link.request('form.search', { tab, field: field.id, query: group }));
      if (!children.options?.length || children.optionsTotal) continue;
      const child = answerKnown({ ...field, type: 'choice', options: children.options }, page);
      const single = children.options.length === 1 && /^(?:career|company) websites?$/i.test(group) &&
        /^(?!.*\b(?:other|college|university|external|third party|internal)\b).+ (?:web)?site$/i.test(children.options[0]);
      const value = child?.value ?? (single ? children.options[0] : undefined);
      if (value && value !== group) betterChoices.set(field.id, { value: field.type === 'multi_choice' ? [value] : value, fact: 'heard_about' });
    }
    // A long list only shows part of itself, and some lists of skills nothing at all.
    for (const field of form.fields) {
      if (round || !isOnly(field) || needsDecision(field) || !isOpen(field) || field.disabled || field.workEntry) continue;
      if (/^(?:type to add )?skills$/.test(plain(field.label)) && ['multi_choice', 'search'].includes(field.type) && (field.optionsTotal || !field.options?.length)) {
        const skills = (fact('skills') ?? '').split(/[,;\n]/).map((skill) => skill.trim()).filter(Boolean).slice(0, MAX_SKILLS);
        const found = new Set();
        for (const skill of skills) {
          const reply = /** @type {any} */ (await link.request('form.search', { tab, field: field.id, query: skill }).catch(() => undefined));
          const same = reply?.options?.filter((/** @type {string} */ option) => plain(option) === plain(skill)) ?? [];
          if (same.length === 1) found.add(same[0]);
        }
        if (found.size) betterChoices.set(field.id, { value: field.type === 'search' ? [...found][0] : [...found], fact: 'skills' });
      } else if (field.type === 'choice' && field.optionsTotal && !answerKnown(field, page)) {
        const saved = answerKnown({ ...field, type: 'text', options: undefined, optionsTotal: undefined }, page);
        if (!saved?.fact || !STUDIES.includes(saved.fact)) continue;
        const { value, suggested } = await findStudy(tab, field, saved, link);
        if (value) betterChoices.set(field.id, { value, fact: saved.fact });
        else if (suggested) near.set(field.id, suggested);
      }
    }
    const answers = form.fields.flatMap((/** @type {any} */ field) => {
      if (tried.has(field.id) || field.disabled || !isOpen(field)) return [];
      const settled = decided(field, form.jobUrl);
      if (settled) return settled.value === undefined ? [] : [{ field, value: settled.value, why: settled.why }];
      if (needsDecision(field) || (!isOnly(field) && !work.has(field.id))) return [];
      if (field.workEntry && !work.has(field.id) && (fact('work_' + field.workEntry + '_company') || !page.currentJob)) return [];
      const answer = work.get(field.id) ?? betterChoices.get(field.id) ??
        (field.workEntry ? undefined : recallMatch({ ...field, options: optionsOf(field) }, facts)) ?? answerKnown(field, page);
      if (answer && field.type === 'text' && /\blinked ?in\b/i.test(field.label) && typeof answer.value === 'string') {
        return [{ field, ...answer, value: answer.value.replace(/^https:\/\/linkedin\.com\/in\//i, 'https://www.linkedin.com/in/') }];
      }
      return answer ? [{ field, ...answer }] : [];
    });
    if (!answers.length) break;
    for (const { field } of answers) tried.add(field.id);
    const reply = /** @type {any} */ (await link.request('form.fill', { tab, answers: answers.map((/** @type {any} */ { field, value }) => ({ field: field.id, value })) }));
    for (const [index, result] of reply.results.entries()) {
      const { field, value, fact, why } = answers[index];
      if (result.status === 'filled') {
        // Report the place as selected, including the site's spelling of the state and country.
        const selected = fact === 'city' && field.type === 'search' && reply.form.fields?.find((/** @type {any} */ item) => item.id === field.id)?.value;
        filled.set(field.id, { field: field.id, question: field.label, value: selected || value, ...(fact ? { fact: source(fact) } : {}), ...(why && { why }) });
      } else {
        // Workday can show the saved source as a group. Use a single matching
        // child only, and only after the page reports the original choice failed.
        if (fact === 'heard_about' && result.status === 'no_match' && result.options?.length &&
            !result.optionsTotal && !betterChoices.has(field.id) && round + 1 < ROUNDS) {
          const child = answerKnown({ ...field, options: result.options, type: 'choice' }, page);
          if (child && ![value].flat().includes(child.value)) {
            betterChoices.set(field.id, { ...child, value: field.type === 'multi_choice' ? [child.value] : child.value });
            tried.delete(field.id);
            continue;
          }
        }
        // Some city lists find nothing for "City, State, Country", or name the state another way.
        if (fact === 'city' && field.type === 'search' && result.status === 'no_match' && !betterChoices.has(field.id) && round + 1 < ROUNDS) {
          const place = await findCity(tab, field.id, page.fact, link);
          if (place) {
            betterChoices.set(field.id, { value: place, fact: 'city' });
            tried.delete(field.id);
            continue;
          }
        }
        if (STUDIES.includes(fact) && result.status === 'no_match' && !betterChoices.has(field.id) && round + 1 < ROUNDS) {
          const listed = result.options?.length ? choose(fact, String([value].flat()[0]), result.options) : undefined;
          const { value: found, suggested } = listed ? { value: listed } : await findStudy(tab, field, { value, fact }, link);
          if (found) {
            betterChoices.set(field.id, { value: field.type === 'multi_choice' ? [found] : found, fact });
            tried.delete(field.id);
            continue;
          }
          if (suggested) near.set(field.id, suggested);
        }
        const digits = fact === 'phone' && result.status === 'rejected' && typeof value === 'string' ? localPhone(value)?.replace(/\D/g, '') : undefined;
        if (digits && digits !== value) refusedPhone = { field: field.id, question: field.label, value: digits, fact: source(fact) };
        else results.push({ question: field.label, ...result, ...(near.has(field.id) && { suggested: near.get(field.id) }) });
      }
    }
    const changed = reply.form.tab !== tab || reply.form.url !== form.url;
    form = reply.form;
    if (changed) break;
  }

  // Some sites refuse a phone number with its country code or its usual spacing.
  if (refusedPhone && !form.submitted && form.fields?.some((/** @type {any} */ { id }) => id === refusedPhone?.field)) {
    const { field: id, question, value, fact: key } = refusedPhone;
    const reply = /** @type {any} */ (await link.request('form.fill', { tab, answers: [{ field: id, value }] }));
    form = reply.form;
    const [result] = reply.results;
    if (result.status === 'filled') filled.set(id, { field: id, question, value, fact: key });
    else results.push({ question, ...result });
  }

  // A later answer can clear an earlier one, so only count what the page still holds.
  const held = new Map((form.fields ?? []).map((/** @type {any} */ field) => [field.id, field]));
  for (const id of filled.keys()) {
    const field = /** @type {any} */ (held.get(id));
    if (!field || isBlank(field.value) || field.error) filled.delete(id);
  }
  const fields = (form.fields ?? []).filter((/** @type {any} */ { id }) => !filled.has(id));
  for (const field of fields) {
    if (!isOpen(field) || results.some((item) => item.field === field.id)) continue;
    if (near.has(field.id)) {
      results.push({ field: field.id, question: field.label, status: 'unanswered', suggested: near.get(field.id), message: 'The list doesn’t have the saved answer. This is the closest one. Check that it fits.' });
      continue;
    }
    const likely = needsDecision(field) ? undefined : likelyAnswer(field, { fact, labels: [], workedAt: hasHistory ? workedAt : [] });
    if (likely) {
      results.push({ field: field.id, question: field.label, status: 'unanswered', suggested: likely.value, message: likely.reason });
      continue;
    }
    if (!field.required) continue;
    results.push({ field: field.id, question: field.label, status: 'unanswered',
      message: needsDecision(field) ? 'This requires the Applicant’s decision.'
        : field.untouched && field.type === 'date' ? 'The page put in today’s date by itself. Answer this, or keep it only if today is right.'
        : field.optionsUnread ? 'The page was still loading this list, so its options aren’t known. Look with search_options before asking the Applicant or setting the job aside.'
        : field.disabled ? 'The page has this turned off. An earlier answer may turn it on.'
        : /\bexperience\b/i.test(field.label) ? 'Answer this from the résumé and the saved jobs. Ask only if they don’t say.' : 'Required field left blank. Check the question and available choices.' });
  }
  results.push(...conflictsIn(form, new Set(filled.keys())));
  return { ...(reopened && { reopened, message }), filled: [...filled.values()], results, form: { ...form, fields } };
}

/**
 * Fills in the Bot's answers, and remembers which Saved Fact answered which question.
 * @param {{tab: number, answers: {field: string, value: any, fact?: string, inferredSkill?: {skill: string, from: string}}[]}} input @param {import('./link.js').Link} link
 */
export async function fillAndLearn({ tab, answers }, link) {
  // Domain similarity is the Bot's judgment. Check the actual questions before sending any inferred Yes.
  const inferred = answers.filter((answer) => answer.inferredSkill);
  if (inferred.length) {
    if (!readSettings().inferRelatedSkills) throw new FormError('not_allowed', 'Related skills are off in Memory. Answer only from known facts.');
    const form = await link.request('form.read', { tab });
    const fields = new Map(form.fields.map((/** @type {any} */ item) => [item.id, item]));
    for (const { field, value, fact, inferredSkill } of inferred) {
      const item = fields.get(field);
      const words = [item?.label, item?.description].join(' ');
      if (!item || !inferredSkill || fact !== undefined || typeof value !== 'string' || !/^yes$/i.test(value) || !['choice', 'yes_no'].includes(item.type) ||
          !words.toLowerCase().includes(inferredSkill.skill.toLowerCase()) ||
          item.sensitive || item.needsFact || item.agreement || item.privacy || needsDecision(item) || looksSensitive(words) || needsFact(words) ||
          /\b(years?|yrs?|months?|degrees?|diplomas?|bachelor\w*|master\w*|phd|licen[cs]\w*|certif\w*|clearances?|consent|attest)\b/i.test(words)) {
        throw new FormError('not_allowed', 'Only a Yes about a related technical skill can be inferred. Check the question and answer from known facts.');
      }
    }
  }
  let reply = /** @type {any} */ (await link.request('form.fill', { tab, isQuick: true, answers: answers.map(({ field, value }) => ({ field, value })) }));
  // A calendar takes only a whole date, so a saved answer such as "May 2028" is sent as the day it starts.
  const dated = answers.flatMap(({ field, value }, index) => {
    const isWords = typeof value === 'string' && /[a-z]/i.test(value);
    const day = isWords && reply.results[index]?.status === 'rejected' && /YYYY-MM-DD/.test(reply.results[index].message ?? '') ? firstDay(value) : undefined;
    return day ? [{ index, field, value: day }] : [];
  });
  if (dated.length) {
    const again = /** @type {any} */ (await link.request('form.fill', { tab, isQuick: true, answers: dated.map(({ field, value }) => ({ field, value })) }));
    const results = [...reply.results];
    for (const [place, { index, value }] of dated.entries()) results[index] = { ...again.results[place], ...(again.results[place].status === 'filled' && { message: `Filled in as ${value}.` }) };
    reply = { ...reply, ...again, results, ...((reply.appeared || again.appeared) && { appeared: [...(reply.appeared ?? []), ...(again.appeared ?? [])] }) };
  }
  try {
    rememberDecisions(reply.form.fields, answers, reply.results, reply.form.jobUrl);
    const facts = factsByKey();
    const isOnly = usedOnce(reply.form.fields);
    for (const [index, { status, message }] of reply.results.entries()) {
      const { field: id, value, fact } = answers[index];
      const field = reply.form.fields.find((/** @type {any} */ candidate) => candidate.id === id);
      if (status === 'filled' && !message && field && !field.workEntry && !needsDecision(field) && isOnly(field)) learnMatch({ ...field, options: optionsOf(field) }, value, fact ? facts.get(fact) : undefined);
    }
  } catch (error) {
    // The page has the answers either way, so don't report a failure.
    console.error("Form couldn't remember these answers:", error);
  }
  return reply;
}
