/** Fills in what Form can answer from Memory, and learns from what the Bot fills in. */
import { listFacts } from '../store/facts.js';
import { learnMatch, recallMatch } from '../store/matches.js';
import { answerKnown, isBlank, optionsOf, plain } from './known-questions.js';
import { needsDecision } from './sensitive.js';

/** An answer can bring up more questions, so look again, but not forever. */
const ROUNDS = 4;

// Applicants can name their own facts. Only use an alias if it gives one unambiguous answer.
const aliases = /** @type {Record<string, string[]>} */ ({
  phone: ['phone_number', 'contact_phone'],
  linkedin: ['linkedin_url', 'linkedin_profile'],
  county: ['county_of_residence'],
  heard_about: ['referral_source', 'how_did_you_hear_about_us'],
  work_1_company: ['work_experience_1_company', 'work_1_employer', 'employer_1'],
  work_1_title: ['work_experience_1_title', 'work_1_job_title', 'job_title_1'],
  academic_level: ['academic_year', 'class_standing', 'school_year'],
  gpa: ['cumulative_gpa', 'overall_gpa'],
  school: ['university', 'school_name', 'college_name', 'university_name'],
  degree: ['degree_name', 'degree_type'],
  field_of_study: ['major', 'college_major'],
  graduation_date: ['expected_graduation_date', 'anticipated_graduation_date'],
  graduation_year: ['expected_graduation_year'],
  phone_type: ['phone_device_type', 'contact_phone_type'],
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

/** @param {number} tab @param {import('./link.js').Link} link */
export async function autofill(tab, link) {
  const facts = factsByKey();
  const source = (/** @type {string} */ key) => {
    if (facts.has(key)) return key;
    const keys = (aliases[key] ?? []).filter((alias) => facts.has(alias));
    return new Set(keys.map((alias) => facts.get(alias)?.value)).size === 1 ? keys[0] : key;
  };
  const fact = (/** @type {string} */ key) => facts.get(source(key))?.value;
  let form = /** @type {any} */ (await link.request('form.read', { tab }));
  const tried = new Set();
  const referralChoices = new Map();
  if (!form.submitted && !form.login?.length && !form.checks?.length) {
    for (const section of ['Work Experience', 'Education']) {
      const ready = section === 'Education' ? fact('school') && fact('degree') : fact('work_1_company') && fact('work_1_title');
      const buttons = (form.buttons ?? []).filter((/** @type {any} */ b) =>
        b.emptySection && b.kind === 'add' && !b.disabled && b.label === 'Add ' + section);
      if (!ready || buttons.length !== 1 || form.submitted || form.login?.length || form.checks?.length) continue;
      const reply = /** @type {any} */ (await link.request('form.press', { tab, button: buttons[0].id }));
      if (!reply.form || reply.form.tab !== tab || reply.form.url !== form.url) {
        return { filled: [], results: [], form: await link.request('form.read', { tab }) };
      }
      form = reply.form;
    }
  }
  /** @type {Map<string, {field: string, question: string, value: any, fact?: string}>} */
  const filled = new Map();
  /** @type {any[]} */
  const results = [];

  for (let round = 0; round < ROUNDS && !form.submitted && Array.isArray(form.fields); round++) {
    const isOnly = usedOnce(form.fields);
    const page = {
      fact,
      labels: form.fields.map((/** @type {any} */ { label }) => plain(label)),
      currentJob: form.fields.some((/** @type {any} */ field) =>
        field.type === 'checkbox' && field.value === true && isOnly(field) && plain(field.label) === 'i currently work here'),
    };
    const work = workAnswers(form.fields, fact);
    const answers = form.fields.flatMap((/** @type {any} */ field) => {
      if (tried.has(field.id) || needsDecision(field) || !isBlank(field.value) || (!isOnly(field) && !work.has(field.id))) return [];
      if (field.workEntry && !work.has(field.id) && (fact('work_' + field.workEntry + '_company') || !page.currentJob)) return [];
      const answer = work.get(field.id) ?? referralChoices.get(field.id) ??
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
      const { field, value, fact } = answers[index];
      if (result.status === 'filled') filled.set(field.id, { field: field.id, question: field.label, value, ...(fact ? { fact: source(fact) } : {}) });
      else {
        // Workday can show the saved source as a group. Use a single matching
        // child only, and only after the page reports the original choice failed.
        if (fact === 'heard_about' && result.status === 'no_match' && result.options?.length &&
            !result.optionsTotal && !referralChoices.has(field.id) && round + 1 < ROUNDS) {
          const child = answerKnown({ ...field, options: result.options, type: 'choice' }, page);
          if (child && ![value].flat().includes(child.value)) {
            referralChoices.set(field.id, { ...child, value: field.type === 'multi_choice' ? [child.value] : child.value });
            tried.delete(field.id);
            continue;
          }
        }
        results.push({ question: field.label, ...result });
      }
    }
    const changed = reply.form.tab !== tab || reply.form.url !== form.url;
    form = reply.form;
    if (changed) break;
  }

  // A later answer can clear an earlier one, so only count what the page still holds.
  const held = new Map((form.fields ?? []).map((/** @type {any} */ field) => [field.id, field]));
  for (const id of filled.keys()) {
    const field = /** @type {any} */ (held.get(id));
    if (!field || isBlank(field.value) || field.error) filled.delete(id);
  }
  const fields = (form.fields ?? []).filter((/** @type {any} */ { id }) => !filled.has(id));
  for (const field of fields) {
    if (!field.required || !isBlank(field.value) || results.some((item) => item.field === field.id)) continue;
    results.push({ field: field.id, question: field.label, status: 'unanswered',
      message: needsDecision(field) ? 'This requires the Applicant’s decision.' : 'Required field left blank. Check the question and available choices.' });
  }
  return { filled: [...filled.values()], results, form: { ...form, fields } };
}

/**
 * Fills in the Bot's answers, and remembers which Saved Fact answered which question.
 * @param {{tab: number, answers: {field: string, value: any, fact?: string}[]}} input @param {import('./link.js').Link} link
 */
export async function fillAndLearn({ tab, answers }, link) {
  const reply = /** @type {any} */ (await link.request('form.fill', { tab, answers: answers.map(({ field, value }) => ({ field, value })) }));
  try {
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
