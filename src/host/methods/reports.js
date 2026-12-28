/** Problem reports. The Bot can ask for one, but only the Applicant can read, send or delete them. */
import { listReports, readReport, removeReport, saveReport } from '../../store/reports.js';
import { applicantOnly } from '../applicant-only.js';

/** @type {import('./index.js').HostMethods} */
export const reportMethods = {
  async 'report.save'({ tab, what }, { extension }) {
    const { id } = saveReport({ ...(await extension('internal.report.copy', { tab })), what });
    return { id };
  },
  'reports.list': applicantOnly(() => listReports()),
  'reports.read': applicantOnly(({ id, start }) => readReport(id, start)),
  'reports.remove': applicantOnly(({ id }) => removeReport(id)),
};
