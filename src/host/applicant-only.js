import { FormError } from '../../extension/shared/peer.js';

/**
 * Keeps a method for the Applicant, who uses it through Form's own pages.
 * @param {(params: any) => any} run
 * @returns {import('./methods/index.js').HostMethods[string]}
 */
export const applicantOnly = (run) => (params, { from }) => {
  if (from !== 'extension') {
    throw new FormError('not_allowed', "Only the Applicant can do this, on Form's memory page.");
  }
  return run(params);
};
