import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formHome } from '../shared/paths.js';

/** Keep job IDs in queries and fragments, ignoring only known referral parameters.
 * @param {string} address */
export function postingKey(address) {
  let url;
  try { url = new URL(address); } catch { return ''; }
  const host = url.hostname.replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '').replace(/\/apply(?:\/applyManually)?$/i, '');
  const id = path.match(/\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i)?.[1];
  if (id && ['jobs.ashbyhq.com', 'jobs.lever.co', 'jobs.eu.lever.co'].includes(host)) return host + '/' + id.toLowerCase();
  if (host.endsWith('.greenhouse.io')) {
    const job = path.match(/\/jobs\/(\d+)$/)?.[1] || url.searchParams.get('gh_jid');
    if (job) return 'greenhouse/' + job;
  }
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_.*|gh_src|source|referrer|lever-source|ashby_jid_source)$/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return host + path + url.search + url.hash;
}

/** @param {string} value */
export const companyName = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/ (inc|llc|ltd|corp|corporation|incorporated)$/, '');

/** @param {{url: string, employer?: string, resumePending?: boolean, notSent?: boolean}} input @param {string} log */
export function priorApplication({ url, employer, resumePending, notSent }, log) {
  const key = postingKey(url);
  const name = companyName(employer ?? '');
  let repeatedEmployer = false;
  let pending = false;
  for (const line of log.split('\n')) {
    const [, date, place, , , address, outcome, note] = line.split('|').map((cell) => cell.trim());
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !address || !outcome) continue;
    if (key && postingKey(address) === key) {
      if (notSent && !/^submitted$/i.test(outcome)) {
        pending = true;
        continue;
      }
      if (resumePending && /^(started|waiting on applicant)$/i.test(outcome) && !/unclear|unconfirmed|submit|receipt|confirmation/i.test(note ?? '')) {
        pending = true;
        continue;
      }
      return 'duplicate_job';
    }
    if (name && name === companyName(place) && !/^failed$/i.test(outcome)) repeatedEmployer = true;
  }
  return repeatedEmployer && !pending ? 'repeat_employer' : undefined;
}

/** @param {{url: string, employer?: string, resumePending?: boolean, notSent?: boolean}} input */
export function checkHistory(input) {
  let log;
  try { log = readFileSync(join(formHome(), 'applications.md'), 'utf8'); }
  catch (/** @type {any} */ error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  return priorApplication(input, log);
}
