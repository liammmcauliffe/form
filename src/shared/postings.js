/** Which job an address leads to, and which employer a name means. */

/** Keep job IDs in queries and fragments, ignoring only known referral parameters.
 * @param {string} address */
export function postingKey(address) {
  let url;
  try { url = new URL(address); } catch { return ''; }
  const host = url.hostname.replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(?:application|apply(?:\/applyManually)?)$/i, '');
  const id = path.match(/\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i)?.[1];
  if (id && ['jobs.ashbyhq.com', 'jobs.lever.co', 'jobs.eu.lever.co'].includes(host)) return host + '/' + id.toLowerCase();
  if (host.endsWith('.greenhouse.io')) {
    const job = path.match(/\/jobs\/(\d+)$/)?.[1] || url.searchParams.get('gh_jid');
    if (job) return 'greenhouse/' + job;
  }
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_.*|gh_src|source|referrer|lever-source|ashby_jid_source|gclid|fbclid|trackingId|refSource|trid)$/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  const hash = /^#(?:apply|application|apply-now)$/i.test(url.hash) ? '' : url.hash;
  return host + path + url.search + hash;
}

/** @param {string} value */
export const companyName = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/ (inc|llc|ltd|corp|corporation|incorporated)$/, '');
