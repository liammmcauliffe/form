/**
 * Finds answers a page already holds that differ from Memory. Many sites read an uploaded résumé and
 * fill the form in themselves, and get jobs, dates and links wrong. Form never changes what's there:
 * it says what looks wrong, and the Bot decides.
 */
import { answerKnown, isBlank, plain } from './known-questions.js';
import { stateNames } from './places.js';
import { needsDecision } from './sensitive.js';

/** @typedef {{field: string, question: string, status: 'conflict', value: any, suggested?: string, message: string}} Conflict */
/** @typedef {(key: string) => string | undefined} Fact */

/** Facts with one right answer. Pay, start dates and how the Applicant heard can rightly differ by job. */
const CHECKED = /^(first_name|last_name|full_legal_name|email|phone|street_address|city|state_region|postal_code|country|linkedin|github|portfolio|school|degree|field_of_study|gpa|graduation_date|graduation_month|graduation_year|current_company|current_title|work_1_company|work_1_title)$/;

/** The boxes of one job, by what they ask. @type {[RegExp, string][]} */
const COLUMNS = [
  [/^(company|company name|employer|employer name|organization)$/, 'company'],
  [/^(job title|title|position|position title|role)$/, 'title'],
  [/^(from|start date|date started|start)$/, 'start_date'],
  [/^(to|end date|date ended|end)$/, 'end_date'],
  [/^(description|role description|job description|responsibilities|summary|experience summary)$/, 'description'],
  [/^(i )?(currently|still) (work|working) here$|^current (job|position|role)$|^i currently work (here|in this role)$/, 'current'],
];
const columnOf = (/** @type {string} */ label) => COLUMNS.find(([wording]) => wording.test(plain(label)))?.[1];
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

/** A date's year and month, as "2027-05". A date without a month can't be compared. @param {unknown} value */
function monthIn(value) {
  const text = String(value ?? '').trim();
  const iso = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const slashed = /^(\d{1,2})\/(?:\d{1,2}\/)?(\d{4})$/.exec(text);
  if (slashed) return `${slashed[2]}-${slashed[1].padStart(2, '0')}`;
  const named = /^([a-z]{3})[a-z]*\.? (?:\d{1,2},? )?(\d{4})$/i.exec(text);
  const month = named ? MONTHS.indexOf(named[1].toLowerCase()) : -1;
  return named && month >= 0 ? `${named[2]}-${String(month + 1).padStart(2, '0')}` : undefined;
}

const address = (/** @type {string} */ text) => text.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');

/** Whether two answers say the same thing. A longer way to write a name isn't a mistake. @param {string} key @param {any} held @param {any} saved */
function agrees(key, held, saved) {
  const [a, b] = [held, saved].map((value) => [value].flat().join(', '));
  if (/^(linkedin|github|portfolio)$/.test(key)) return address(a) === address(b);
  if (key === 'phone') return a.replace(/\D/g, '').slice(-10) === b.replace(/\D/g, '').slice(-10);
  if (key === 'email') return a.trim().toLowerCase() === b.trim().toLowerCase();
  if (key === 'gpa') return Number.parseFloat(a) === Number.parseFloat(b);
  if (key === 'state_region') return a.split(/\s+[-–—]\s+|[()]/).some((part) => stateNames(part).some((name) => stateNames(b).includes(name)));
  const [one, two] = [monthIn(a), monthIn(b)];
  if (key.startsWith('graduation') && one && two) return one === two;
  const [x, y] = [plain(a), plain(b)];
  return ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `);
}

/** The jobs in Memory. @param {Fact} fact */
function savedJobs(fact) {
  const jobs = [];
  for (let n = 1; n <= 20; n++) {
    const read = (/** @type {string} */ column) => fact(`work_${n}_${column}`);
    if (read('company')) jobs.push({ company: read('company') ?? '', title: read('title'), start_date: read('start_date'), end_date: read('end_date'), description: read('description'), current: read('current') });
  }
  return jobs;
}

/** The page's jobs, one list of boxes each: by the number in their heading, or by where a box repeats. @param {any[]} fields */
function rowsIn(fields) {
  /** @type {Map<string, any>[]} */
  const rows = [];
  /** @type {number | undefined} */
  let entry;
  let row = new Map();
  for (const field of fields) {
    const label = plain(field.label);
    if (/\b(school|university|college|degree|reference|supervisor)\b/.test(label)) {
      row = new Map();
      continue;
    }
    const column = columnOf(field.label);
    if (!column) continue;
    if (!rows.includes(row) || row.has(column) || field.workEntry !== entry) rows.push((row = new Map()));
    entry = field.workEntry;
    row.set(column, field);
  }
  return rows.filter((boxes) => boxes.has('company') && boxes.has('title'));
}

/** A piece of one job's description that's long enough to be nobody else's. @param {string | undefined} text */
const pieces = (text) => (text ?? '').split(/[\n.;•]+/).map(plain).filter((piece) => piece.length >= 30);

/** @param {any[]} fields @param {Fact} fact @returns {Conflict[]} */
function workConflicts(fields, fact) {
  const jobs = savedJobs(fact);
  if (!jobs.length) return [];
  /** @type {Conflict[]} */
  const found = [];
  for (const row of rowsIn(fields)) {
    const held = (/** @type {string} */ column) => (row.has(column) && !isBlank(row.get(column).value) ? String(row.get(column).value) : undefined);
    const say = (/** @type {string} */ column, /** @type {string} */ message, /** @type {string} */ suggested = '') => {
      const { id, label, value } = row.get(column);
      found.push({ field: id, question: label, status: 'conflict', value, ...(suggested && { suggested }), message });
    };
    const [company, title] = [held('company'), held('title')];
    if (!company) continue;
    const same = jobs.filter((job) => agrees('company', company, job.company));
    if (!same.length) {
      const owner = title && jobs.filter((job) => job.title && plain(job.title) === plain(title));
      say('company', 'No saved job is at this employer. Check it against the résumé.', owner && owner.length === 1 ? owner[0].company : '');
      continue;
    }
    const matching = title ? same.filter((job) => !job.title || agrees('title', title, job.title)) : same;
    if (title && !matching.length) {
      const owner = jobs.find((job) => job.title && agrees('title', title, job.title));
      say('title', owner ? `In Memory this is the title of the job at ${owner.company}, not ${same[0].company}. The site may have mixed two jobs together.` : 'This differs from the title saved for this employer.', same.length === 1 ? same[0].title : '');
    }
    const candidates = matching.length ? matching : same;
    // The same title twice at one employer: only the dates could tell them apart.
    if (candidates.length !== 1) continue;
    const [job] = candidates;
    const isCurrent = job.current === 'Yes' && !job.end_date;
    const [start, end] = [monthIn(held('start_date')), monthIn(held('end_date'))];
    if (start && monthIn(job.start_date) && start !== monthIn(job.start_date)) say('start_date', 'This differs from the saved start date.', job.start_date);
    if (isCurrent && held('end_date')) say('end_date', 'The Applicant still has this job, so it has no end date. Clear it, or tick that they work there now.');
    else if (end && monthIn(job.end_date) && end !== monthIn(job.end_date)) say('end_date', 'This differs from the saved end date.', job.end_date);
    if (row.get('current')?.type === 'checkbox') {
      if (isCurrent && row.get('current').value !== true) say('current', 'The Applicant still has this job.', 'true');
      if (job.current === 'No' && row.get('current').value === true) say('current', 'The Applicant no longer has this job.', 'false');
    }
    const words = plain(held('description') ?? '');
    const mixed = words && jobs.find((other) => other !== job && pieces(other.description).some((piece) => words.includes(piece) && !plain(job.description ?? '').includes(piece)));
    if (mixed) say('description', `Part of this describes the job at ${mixed.company}.`, job.description);
  }
  return found;
}

/**
 * @param {any[]} fields as the page has them now
 * @param {{fact: Fact, labels: string[]}} page
 * @param {(field: any) => boolean} skip answers Form just gave, and questions that appear twice
 * @returns {Conflict[]}
 */
export function findConflicts(fields, page, skip) {
  const inJobs = new Set(rowsIn(fields).flatMap((row) => [...row.values()].map(({ id }) => id)));
  const plainly = fields.flatMap((field) => {
    if (skip(field) || inJobs.has(field.id) || field.workEntry || field.untouched || isBlank(field.value) || needsDecision(field)) return [];
    if (!['text', 'choice', 'search', 'date', 'multi_choice'].includes(field.type)) return [];
    const known = answerKnown(field, page);
    if (!known?.fact || !CHECKED.test(known.fact) || agrees(known.fact, field.value, known.value)) return [];
    return [/** @type {Conflict} */ ({ field: field.id, question: field.label, status: 'conflict', value: field.value, suggested: [known.value].flat().join(', '), message: 'The page already held this, and it differs from Memory. Correct it with fill_form if Memory is right.' })];
  });
  return [...plainly, ...workConflicts(fields, page.fact)];
}
