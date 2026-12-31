import { looksSensitive } from '../../extension/shared/catalogue.js';
import { recordReceipt, recordApplications } from '../store/applications.js';
import { saveJob } from '../store/jobs.js';
import { needsDecision } from './sensitive.js';

/** @typedef {{url: string, employer: string, job: string}} Job */
/** @typedef {{job: Job, posting?: string, written: Map<string, string>, inferred: Map<string, string>, handoff?: string, changed?: boolean, saveFailed?: boolean}} Progress */

// Keep drafts only for this Bot session. A restarted Bot can still use save_job and log_jobs.
export class JobProgress {
  /** @type {Map<string, string>} */
  postings = new Map();
  /** A second request can arrive before Chrome returns the first tab and Form logs it. @type {Map<string, string>} */
  opening = new Map();
  /** @type {Map<number, Progress>} */
  tabs = new Map();

  /** @param {string} url @param {string} text */
  checked(url, text) {
    this.postings.delete(url);
    if (text) this.postings.set(url, text.slice(0, 20_000));
    if (this.postings.size > 200) this.postings.delete([...this.postings.keys()][0]);
  }

  /** @param {number} tab @param {Job} job */
  start(tab, job) {
    this.tabs.set(tab, { job, posting: this.postings.get(job.url), written: new Map(), inferred: new Map() });
  }

  // Chrome can reuse a tab number. Check the address Form opened, even after redirects.
  /** @param {number} tab @param {string | undefined} url */
  forTab(tab, url) {
    const work = this.tabs.get(tab);
    return work && work.job.url === url ? work : undefined;
  }

  /** @param {any} input @param {any} reply */
  answered(input, reply) {
    const work = this.forTab(input.tab, reply.form?.jobUrl);
    if (!work) return;
    const fields = new Map(reply.form.fields?.map((/** @type {any} */ field) => [field.id, field]));
    for (const [i, { field, fact, value, inferredSkill }] of input.answers.entries()) {
      const item = fields.get(field);
      const status = reply.results[i]?.status;
      // Field ids can repeat on later pages of the same application.
      const question = item?.label ?? field;
      if (status === 'filled' && inferredSkill) {
        work.inferred.set(question, `${inferredSkill.skill} from ${inferredSkill.from}`);
      } else if (status === 'filled' || status === 'empty') work.inferred.delete(question);
      if (!item?.label || (status !== 'filled' && status !== 'empty')) continue;
      if (work.written.delete(item.label)) work.changed = true;
      if (status === 'empty' || fact !== undefined || typeof value !== 'string' || !value.trim() || value.length > 6000 || item.label.length > 1000) continue;
      if (item.type !== 'long_text' && !(item.type === 'text' && value.length > 100)) continue;
      const words = item.label + ' ' + (item.description ?? '');
      if (item.agreement || item.privacy || item.sensitive || needsDecision(item) || looksSensitive(words) || /password|passcode|\b(?:code|pin|otp|ssn)\b|medical|health|social security|passport/i.test(words)) continue;
      work.written.set(item.label, value);
      work.changed = true;
    }
  }
}

/** @param {Progress} work @param {any} reply @param {{posting?: string, letter?: string}} extra */
export function keepJob(work, reply, extra) {
  try {
    const answers = [...work.written].map(([question, answer]) => ({ question, answer }));
    const { job } = saveJob({ ...work.job, posting: extra.posting ?? work.posting, letter: extra.letter, answers: work.changed ? answers : undefined });
    work.changed = false;
    work.saveFailed = false;
    reply.saved = { posting: Boolean(job.posting), letter: Boolean(job.letter), answers: job.answers?.length };
  } catch {
    work.saveFailed = true;
    reply.saved = false;
  }
}

/** @param {Progress} work @param {any} reply @param {import('../store/applications.js').Outcome} outcome */
export function logOutcome(work, reply, outcome) {
  try {
    // Keep an unclear press in the log even if this tab is later set aside.
    const notes = reply.status === 'unclear' ? ['Submission unclear'] : [];
    if (work.inferred.size) notes.push(`Inferred Yes for ${[...work.inferred.values()].join(', ')}.`);
    const note = notes.join('. ') || undefined;
    recordApplications([{ ...work.job, outcome, note, evidence: reply.evidence, ...(outcome === 'failed' && { cause: 'declined' }) }]);
    reply.logged = outcome;
  } catch {
    // Losing the log must never turn a confirmed submission into an invitation to retry.
    reply.logged = false;
  }
}

/** @param {import('./link.js').Link} link @param {number} tab @param {Progress} work @param {any} result */
export async function closeSubmitted(link, tab, work, result) {
  if (result.status !== 'submitted' || result.logged !== 'submitted') return;
  if (work.saveFailed || link.jobs.tabs.get(tab) !== work) {
    result.closed = false;
    return;
  }
  const closed = await link.request('tabs.close', { tabs: [tab], submittedJob: work.job.url }).catch(() => null);
  result.closed = closed?.results?.[0]?.status === 'closed';
  if (result.closed && link.jobs.tabs.get(tab) === work) link.jobs.tabs.delete(tab);
}

/** Recover a confirmed job even across separate CLI processes. Never infer success from a log note.
 * @param {any} page @param {any} result */
export function logReceipt(page, result) {
  if (!page?.jobUrl || !page.submitted || !page.evidence) return;
  try {
    if (!recordReceipt(page.jobUrl, page.evidence)) return;
    result.logged = 'submitted';
  } catch {
    result.logged = false;
  }
}
