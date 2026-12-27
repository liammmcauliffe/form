/**
 * Some recruiting services host unrelated employers at one origin. Scope
 * password storage to a stable employer identifier, never a redirect or token.
 * The actual browser origin is checked separately before typing.
 * @param {string} address
 */
export function loginSite(address) {
  const url = new URL(address);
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
  return null;
}
