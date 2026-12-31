/**
 * Application records: one file per job, saying how it went and when it's worth another try.
 *
 * `applications.md` is the Application Log people and Bots read. It's written from the records. An
 * older Bot may still edit it by hand, so a change there is taken in before the records are used.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { companyName, postingKey } from '../shared/postings.js';
import { ensureFormHome } from '../shared/paths.js';
import { VERSION } from '../shared/version.js';
import { folder, readJson, writeAtomic } from './files.js';

export const OUTCOMES = /** @type {const} */ (['started', 'submitted', 'ready to submit', 'waiting on applicant', 'failed']);
/** Why a job failed. The first three can go away by themselves, or with a newer Form. */
export const CAUSES = /** @type {const} */ (['unreachable', 'site_error', 'form_problem', 'closed', 'ineligible', 'declined', 'duplicate', 'other']);

/**
 * @typedef {typeof OUTCOMES[number]} Outcome
 * @typedef {typeof CAUSES[number]} Cause
 * @typedef {{
 *   id: string, url: string, employer: string, job: string, location: string, date: string,
 *   outcome: Outcome, cause?: Cause, note: string, evidence?: string,
 *   tries: number, retryAt?: string, version?: string, updatedAt: string,
 * }} Application
 */

const HOUR = 3_600_000;
/** How long to leave a site alone after each failed try. After the last, Form gives up on it. */
/** @type {Record<string, number[]>} */
const WAITS = { unreachable: [6 * HOUR, 24 * HOUR, 72 * HOUR], site_error: [24 * HOUR, 72 * HOUR] };
const FILE = /^[a-f\d]{32}\.json$/;
const HEAD = '| Date | Employer | Job | Location | Address | Outcome | Note |\n|---|---|---|---|---|---|---|';

const digest = (/** @type {string} */ text) => createHash('sha256').update(text).digest('hex').slice(0, 32);
const logPath = () => join(ensureFormHome(), 'applications.md');
const marksPath = () => join(ensureFormHome(), 'applications.json');
const cell = (/** @type {string} */ text) => text.replace(/\s+/g, ' ').replace(/\\?\|/g, '\\|').trim();
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/** The same posting reached through different links is one job. @param {{url: string, employer: string, job: string, location?: string}} job */
const idOf = ({ url, employer, job, location = '' }) => digest(postingKey(url) || JSON.stringify([companyName(employer), job.toLowerCase(), location.toLowerCase()]));

/** @param {Application} record */
const rowOf = ({ date, employer, job, location, url, outcome, note }) => `| ${[date, employer, job, location, url, outcome, note].map((text) => cell(text ?? '')).join(' | ')} |`;

/** Why an older log says a job failed. @param {string} note @returns {Cause} */
export function causeFrom(note) {
  if (/\bineligible\b|\b(requires?|only for|limited to|asks for|seeks)\b/i.test(note)) return 'ineligible';
  if (/\b(closed|expired|no longer|404|could not find|not found|not be found|does not exist|filled|removed)\b/i.test(note)) return 'closed';
  if (/\bduplicate of\b/i.test(note)) return 'duplicate';
  if (/\b(could ?n.t be reached|could not be reached|unreachable|DNS|resolve[d]?|timed out|did not (finish )?load|unavailable)\b/i.test(note)) return 'unreachable';
  if (/\b(50\d|403|server errors?|system error)\b/i.test(note)) return 'site_error';
  if (/\bForm\b|\b(button|sign-in failed|sign in|verification)\b/i.test(note)) return 'form_problem';
  return 'other';
}

/** @param {string} text @returns {Application[]} */
export function readLog(text) {
  return text.split('\n').flatMap((line) => {
    const cells = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((part) => part.replace(/\\\|/g, '|').trim());
    const [date, employer = '', job = '', location = '', url = '', outcome = '', ...rest] = cells;
    // Someone may not have found the job's address. The row still says not to look again.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || cells.length < 6) return [];
    const known = OUTCOMES.find((name) => name === outcome.toLowerCase());
    const note = rest.join(' | ');
    /** @type {Application} */
    const record = {
      id: '', url, employer, job, location, date, outcome: known ?? 'waiting on applicant',
      // An outcome Form doesn't know is kept in words, so nothing is lost.
      note: known ? note : [outcome, note].filter(Boolean).join('; '),
      tries: 1, updatedAt: new Date().toISOString(),
    };
    if (record.outcome === 'failed') {
      record.cause = causeFrom(note);
      // Whatever got in the way then, this Form is newer.
      if (record.cause === 'form_problem') record.version = 'before records';
      if (record.cause === 'unreachable' || record.cause === 'site_error') record.retryAt = record.updatedAt;
    }
    return [{ ...record, id: idOf(record) }];
  });
}

const pathOf = (/** @type {string} */ id) => join(folder('applications'), `${id}.json`);
const save = (/** @type {Application} */ record) => writeAtomic(pathOf(record.id), JSON.stringify(record, null, 2));

/** @returns {Application[]} */
const readRecords = () => {
  const path = folder('applications');
  const rows = readdirSync(path).filter((name) => FILE.test(name)).flatMap((name) => readJson(join(path, name)) ?? [])
    .sort((a, b) => a.date.localeCompare(b.date) || a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id));
  // Preserve the original files, but hide superseded attempts even for older IDs.
  const settled = new Set(rows.filter(row => row.outcome !== 'started').map(row => postingKey(row.url)).filter(Boolean));
  return rows.filter(row => row.outcome !== 'started' || !settled.has(postingKey(row.url))).map(row =>
    row.outcome === 'started' && !row.note ? { ...row, note: 'Opened. No outcome recorded yet.' } : row);
};

/** @param {Application[]} records */
function writeLog(records) {
  const text = `${HEAD}\n${records.map(rowOf).join('\n')}${records.length ? '\n' : ''}`;
  writeAtomic(logPath(), text);
  writeAtomic(marksPath(), JSON.stringify({ log: digest(text), postingVersion: 2 }));
}

/** Takes in a log from before there were records, or one somebody has edited since. @returns {Application[]} */
export function listApplications() {
  let text;
  try {
    text = readFileSync(logPath(), 'utf8');
  } catch (/** @type {any} */ error) {
    if (error.code === 'ENOENT') return readRecords();
    throw error;
  }
  const marks = readJson(marksPath());
  const mark = marks?.log;
  if (mark === digest(text)) {
    const records = readRecords();
    // Regenerate old summaries once after posting identities change.
    if (marks?.postingVersion !== 2) writeLog(records);
    return records;
  }
  if (!mark) {
    const copy = join(ensureFormHome(), 'applications-before-records.md');
    if (!existsSync(copy)) writeAtomic(copy, text);
  }
  const byId = new Map(readRecords().map((record) => [record.id, record]));
  const seen = new Set();
  for (const row of readLog(text)) {
    // Two rows can share an address, such as a general page. Both are kept.
    if (seen.has(row.id)) row.id = digest(rowOf(row));
    seen.add(row.id);
    const before = byId.get(row.id);
    if (before && (rowOf(before) === rowOf(row) || (before.outcome === 'submitted' && row.outcome !== 'submitted'))) continue;
    const next = { ...before, ...row, tries: before?.tries ?? 1 };
    if (row.cause !== before?.cause) delete next.retryAt;
    if (row.outcome !== 'failed') {
      delete next.cause;
      delete next.retryAt;
    }
    save(next);
    byId.set(next.id, next);
  }
  const records = readRecords();
  writeLog(records);
  return records;
}

/** Whether a failed job is worth opening again now. @param {Application} record @param {number} [now] */
export function mayRetry({ outcome, cause, retryAt, version }, now = Date.now()) {
  if (outcome !== 'failed') return false;
  // A newer Form may be able to do what this one couldn't.
  if (cause === 'form_problem') return Boolean(version) && version !== VERSION;
  return (cause === 'site_error' || cause === 'unreachable') && Boolean(retryAt) && Date.parse(/** @type {string} */ (retryAt)) <= now;
}

/**
 * @typedef {{url: string, employer: string, job: string, location?: string, outcome: Outcome, cause?: Cause, note?: string, evidence?: string}} Outcomes
 * @param {Outcomes[]} jobs @param {boolean} [checking] @returns {Application[]}
 */
export function recordApplications(jobs, checking = false) {
  const all = listApplications();
  const now = new Date();
  const saved = jobs.map((job) => {
    if (!postingKey(job.url)) throw new FormError('bad_address', `Use the full address of ${job.job} on the employer's site.`);
    if (job.outcome === 'failed' && !job.cause) throw new FormError('cause_needed', `Say why ${job.job} failed, with cause.`);
    const id = idOf({ location: '', ...job });
    const key = postingKey(job.url);
    const before = all.find(record => record.outcome === 'submitted' && postingKey(record.url) === key) ??
      all.find(record => record.id === id) ?? all.find(record => postingKey(record.url) === key);
    if (before?.outcome === 'submitted' && job.outcome !== 'submitted') {
      throw new FormError('already_submitted', `${before.job} at ${before.employer} was submitted, so its record stays that way.`);
    }
    // Trying again starts a new try. Saying how the same one ended doesn't.
    const tries = before ? before.tries + ((checking || job.outcome === 'started') && before.outcome === 'failed' ? 1 : 0) : 1;
    const wait = job.outcome === 'failed' ? WAITS[job.cause ?? '']?.[tries - 1] : undefined;
    /** @type {Application} */
    const record = {
      id: before?.id ?? id, url: job.url, employer: job.employer, job: job.job, location: job.location ?? before?.location ?? '',
      date: today(), outcome: job.outcome, note: job.note?.trim() || (before?.outcome === job.outcome && before.note) || (job.outcome === 'started' ? 'Opened. No outcome recorded yet.' : ''), tries, updatedAt: now.toISOString(),
      ...(job.outcome === 'failed' && { cause: job.cause, version: VERSION }),
      ...(wait && { retryAt: new Date(now.getTime() + wait).toISOString() }),
      ...((job.evidence ?? before?.evidence) && { evidence: job.evidence ?? before?.evidence }),
    };
    const place = all.findIndex((other) => other.id === record.id);
    if (place >= 0) all[place] = record;
    else all.push(record);
    return record;
  });
  saved.forEach(save);
  writeLog(readRecords());
  return saved;
}

/** @param {Application[]} [records] */
export function summarize(records = listApplications()) {
  /** @type {Record<string, number>} */
  const counts = {};
  for (const { outcome } of records) counts[outcome] = (counts[outcome] ?? 0) + 1;
  return { total: records.length, ...counts, retry_now: records.filter((record) => mayRetry(record)).length };
}


/** A confirmed tab can outlive the agent process that opened it.
 * @param {string} jobUrl @param {string} evidence */
export function recordReceipt(jobUrl, evidence) {
  const key = postingKey(jobUrl);
  if (!key || !evidence) return false;
  const job = listApplications().find(row => postingKey(row.url) === key);
  if (!job) return false;
  if (job.outcome !== 'submitted') {
    recordApplications([{ url: job.url, employer: job.employer, job: job.job, outcome: 'submitted', evidence }]);
  }
  return true;
}
