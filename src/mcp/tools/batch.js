import { z } from 'zod';
import { applicationTools } from './applications.js';
import { submitTools } from './submit.js';
import { openingReason } from '../open-job.js';

const open = applicationTools.find(tool => tool.name === 'open_application');
const send = submitTools.find(tool => tool.name === 'submit_application');

/** @type {import('./index.js').Tool[]} */
export const batchTools = [{
  name: 'apply_batch',
  title: 'Apply to several jobs',
  description: 'Open and fill up to five eligible jobs in order. Use only after checking each job and its requirements. Set submit only when the Applicant requested submission. Only fully answered single-page applications can be sent. Review each unfinished tab separately. Never retry an uncertain submission.',
  input: {
    jobs: z.array(z.object({
      url: z.string().max(4000).url(),
      employer: z.string().trim().min(1).max(200),
      job: z.string().trim().min(1).max(300),
    })).min(1).max(5),
    submit: z.boolean().optional(),
  },
  async run({ jobs, submit }, link) {
    if (!open || !send) throw new Error('Application tools unavailable.');
    const results = [];
    for (const { url, employer, job } of jobs) {
      const item = { url, employer, job };
      let tab;
      let sending = false;
      try {
        const opened = /** @type {any} */ (await open.run({ ...item, goOn: true }, link));
        if (!opened.form) {
          results.push({ ...item, status: opened.status, message: opened.message });
          continue;
        }
        tab = opened.form.tab;
        const reason = openingReason(opened);
        if (!submit || reason || !link.jobs.forTab(tab, opened.form.jobUrl)) {
          results.push({ ...item, tab, status: 'review', message: reason || 'Review the completed form.' });
          continue;
        }
        sending = true;
        const { status, message, evidence, logged, closed, nextAction } = /** @type {any} */ (await send.run({ tab }, link));
        results.push({ ...item, tab, status, message, evidence, logged, closed, nextAction });
      } catch (/** @type {any} */ error) {
        results.push({ ...item, tab, status: sending ? 'unclear' : 'error', message: sending ? 'Check for confirmation before retrying.' : error.message });
      }
    }
    return { results };
  },
}];
