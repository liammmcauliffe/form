import { inTab } from '../shared/page.js';
import { recordOf } from '../shared/submission.js';
import { ownTabs, requireTab } from '../shared/tabs.js';
import { waitingTabs } from './handoffs.js';

/** @type {import('./index.js').Commands} */
export const tabCommands = {
  async 'tabs.list'() {
    const [ids, waiting] = await Promise.all([ownTabs(), waitingTabs()]);
    const tabs = await Promise.all(
      ids.map(async (id) => {
        const tab = await requireTab(id).catch(() => null);
        if (!tab) return [];
        const { sent, ready } = await recordOf(id);
        return [{
          tab: id,
          title: tab.title ?? '',
          url: tab.url ?? '',
          submitted: sent === 'submitted',
          // Pressed, but Form never saw the site accept it.
          ...(sent && sent !== 'submitted' && { submission_unclear: true }),
          ...(ready && !sent && { ready_to_submit: true }),
          waiting_on_applicant: waiting.has(id),
        }];
      }),
    );
    return { tabs: tabs.flat() };
  },

  async 'tabs.close'({ tabs, submittedJob }) {
    const results = [];
    for (const tab of new Set(/** @type {number[]} */ (tabs))) {
      results.push(await inTab(tab, async () => {
        // Only Form's own tabs: a number could belong to one the Applicant opened.
        if (!(await ownTabs()).includes(tab) || !(await requireTab(tab).catch(() => null))) return { tab, status: 'not_open' };
        if ((await waitingTabs()).has(tab)) {
          return { tab, status: 'kept', message: 'This application is waiting for the Applicant. Finish it, or call finish_handoff first.' };
        }
        const { sent, ready, jobUrl } = await recordOf(tab);
        if (submittedJob && (submittedJob !== jobUrl || sent !== 'submitted')) return { tab, status: 'kept' };
        // The tab remembers that submit was pressed. Without it, the job could be sent twice.
        if (sent && sent !== 'submitted') {
          return { tab, status: 'kept', message: "The site never confirmed this application. Leave the tab for the Applicant to check, and don't apply again." };
        }
        if (ready && !sent) return { tab, status: 'kept', message: 'This application is ready for the Applicant to submit. Only they can close it.' };
        await chrome.tabs.remove(tab);
        return { tab, status: 'closed' };
      }));
    }
    return { results };
  },
};
