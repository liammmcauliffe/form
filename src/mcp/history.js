/** Keeps the Bot from applying to the same job twice. */
import { listApplications, mayRetry, readLog } from '../store/applications.js';
import { companyName, postingKey } from '../shared/postings.js';

/**
 * @param {{url: string, employer?: string, resumePending?: boolean, notSent?: boolean}} input
 * @param {string | import('../store/applications.js').Application[]} log records, or a log written as a table
 */
export function priorApplication({ url, employer, resumePending, notSent }, log) {
  const key = postingKey(url);
  const name = companyName(employer ?? '');
  let repeatedEmployer = false;
  let pending = false;
  for (const record of typeof log === 'string' ? readLog(log) : log) {
    const { outcome, note } = record;
    if (key && postingKey(record.url) === key) {
      if (notSent && outcome !== 'submitted') {
        pending = true;
        continue;
      }
      if (resumePending && /^(started|waiting on applicant)$/.test(outcome) && !/unclear|unconfirmed|submit|receipt|confirmation/i.test(note)) {
        pending = true;
        continue;
      }
      // The site was down, or an older Form couldn't manage it. Nothing was sent.
      if (mayRetry(record)) {
        pending = true;
        continue;
      }
      return outcome === 'failed' && record.retryAt ? 'retry_later' : 'duplicate_job';
    }
    if (name && name === companyName(record.employer) && outcome !== 'failed') repeatedEmployer = true;
  }
  return repeatedEmployer && !pending ? 'repeat_employer' : undefined;
}

/** @param {{url: string, employer?: string, resumePending?: boolean, notSent?: boolean}} input */
export const checkHistory = (input) => priorApplication(input, listApplications());
