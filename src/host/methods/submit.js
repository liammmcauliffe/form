/** Decides whether the Extension may submit. The Bot's request never says; the setting does. */
import { applicantOnly } from '../applicant-only.js';
import { recordReceipt } from '../../store/applications.js';
import { readSettings } from '../../store/settings.js';

/** @type {import('./index.js').HostMethods} */
export const submitMethods = {
  'application.receipt': applicantOnly(({ jobUrl, evidence }) => ({ logged: recordReceipt(jobUrl, evidence) })),
  'application.submit': ({ tab, notSent, noticeAccepted }, { extension }) =>
    extension('internal.submit', { tab, maySubmit: readSettings().autoSubmit, notSent: notSent === true, noticeAccepted }),
};
