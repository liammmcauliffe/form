/**
 * Some recruiting services host unrelated employers at one origin. Scope
 * password storage to a stable employer identifier, never a redirect or token.
 * The actual browser origin is checked separately before typing.
 * @param {string} address
 * @param {string} [employer] whose jobs this tab came from, for a page that doesn't say
 */
export function loginSite(address, employer) {
  const url = new URL(address);
  if (/^wd\d+\.myworkdaysite\.com$/i.test(url.hostname)) {
    // The origin alone is shared. Never use a legacy origin-only credential here.
    const route = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?recruiting\/([a-z0-9_-]{1,100})\/([a-z0-9_.-]{1,150})(?:\/|$)/i.exec(url.pathname);
    if (!route || /\/recruiting\//i.test(url.pathname.slice(route[0].length - 1))) return null;
    return url.origin + '/recruiting/' + route[1] + '/' + route[2];
  }
  const sap = /(?:^|\.)(?:successfactors|sapsf)\.(?:com|eu)$/i.test(url.hostname);
  const ukg = /^signin(?:-[a-z]+)?\.(?:ultipro\.com|ukg\.net)$/i.test(url.hostname);
  if (!sap && !ukg) return url.origin;
  const names = sap ? ['company', 'companyid'] : ['tenantid', 'tenant', 'companyid', 'company'];
  for (const name of names) {
    const values = [...url.searchParams].filter(([key]) => key.toLowerCase() === name).map(([, value]) => value);
    if (!values.length) continue;
    if (new Set(values).size !== 1 || !/^[a-z0-9_.-]{1,100}$/i.test(values[0])) return null;
    return url.origin + '?company=' + values[0];
  }
  return ukg && employer ? url.origin + '?employer=' + employer : null;
}

/**
 * The employer a tab came from, after it reaches another page. UKG names the employer in the
 * address of its job pages, such as recruiting.ultipro.com/ABC1000ABCD/JobBoard, and then
 * sends everyone to one sign-in page. Any other site ends the trail.
 * @param {string | undefined} before @param {string} address @returns {string | undefined}
 */
export function employerAfter(before, address) {
  if (!URL.canParse(address)) return undefined;
  const { protocol, hostname, pathname } = new URL(address);
  if (protocol !== 'https:' || !/(?:^|\.)(?:ultipro\.(?:com|ca)|ukg\.(?:net|com))$/i.test(hostname)) return undefined;
  if (!/^recruiting\d*\.|\.rec\./i.test(hostname)) return before;
  const [, code = '', next = ''] = pathname.split('/');
  return /^[a-z0-9_-]{3,40}$/i.test(code) && (/^jobboard$/i.test(next) || /^[a-z]{3}\d{4}/i.test(code)) ? code.toUpperCase() : undefined;
}
