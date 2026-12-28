/** The phone link, for the Extension and Form's own pages. */
import { applicantOnly } from '../applicant-only.js';
import { liveDetails, replaceLiveLink } from '../../store/live.js';

/** @type {import('./index.js').HostMethods} */
export const liveMethods = {
  'live.read': applicantOnly(() => liveDetails()),
  async 'live.replace'(params, context) {
    const details = applicantOnly(() => replaceLiveLink())(params, context);
    // Said to be done only once the old link is shut.
    await context.extension('live.settle').catch(() => {});
    return details;
  },
};
