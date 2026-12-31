import { fromFormPage } from '../shared/form-pages.js';
import { askHost } from '../shared/host.js';
import { callPage, inTab } from '../shared/page.js';
import { recordOf, evidenceIn, proofIn, updateRecord } from '../shared/submission.js';
import { ownTabs, requireTab } from '../shared/tabs.js';
import { clearHandoff, waitingByTab, waitingTabs } from './handoffs.js';

// Recheck only outstanding submissions. Never reload a page to find a receipt.
/** @param {number} tab */
async function refreshReceipt(tab) {
  const record = await recordOf(tab);
  if (record.sent !== 'unclear' || !record.addresses) return record;
  const frames = (await callPage(tab, 'look').catch(() => [])).map(({ result }) => result).filter(Boolean);
  const evidence = proofIn(frames, record) || evidenceIn(frames, record);
  if (!evidence) return record;
  const updated = await updateRecord(tab, { sent: 'submitted', evidence });
  if (record.jobUrl) await askHost('application.receipt', { jobUrl: record.jobUrl, evidence }).catch(() => {});
  await clearHandoff(tab);
  return updated;
}

/** @type {import('./index.js').Commands} */
export const tabCommands = {
  async 'tabs.list'() {
    const [ids, waiting] = await Promise.all([ownTabs(), waitingByTab()]);
    const tabs = await Promise.all(
      ids.map(async (id) => {
        const tab = await requireTab(id).catch(() => null);
        if (!tab) return [];
        const saved = await recordOf(id);
        const { sent, ready, jobUrl, evidence } = saved.sent === 'unclear' && !tab.discarded
          ? await inTab(id, () => refreshReceipt(id)).catch(() => saved) : saved;
        const pending = waiting.get(id);
        const state = sent === 'submitted' ? 'submitted' : sent === 'unclear' ? 'unclear' :
          pending?.answer || pending?.result ? 'resume' : pending?.reason === 'agreement' || pending?.chatOnly ? 'consent' :
          pending ? 'paused' : ready ? 'ready' : sent ? 'checking' : 'filling';
        return [{
          tab: id, state, jobUrl, ...(evidence && { evidence }),
          title: tab.title ?? '',
          url: tab.url ?? '',
          submitted: sent === 'submitted',
          // Pressed, but Form never saw the site accept it.
          ...(sent && sent !== 'submitted' && { submission_unclear: true }),
          ...(ready && !sent && { ready_to_submit: true }),
          waiting_on_applicant: Boolean(pending && !pending.answer && !pending.result && sent !== 'submitted'),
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
        const { sent, ready, jobUrl, evidence } = await refreshReceipt(tab);
        if ((await waitingTabs()).has(tab)) {
          return { tab, status: 'kept', message: 'This application is waiting for the Applicant. Finish it, or call finish_handoff first.' };
        }
        if (submittedJob && (submittedJob !== jobUrl || sent !== 'submitted')) return { tab, status: 'kept' };
        // The tab remembers that submit was pressed. Without it, the job could be sent twice.
        if (sent && sent !== 'submitted') {
          return { tab, status: 'kept', message: "The site never confirmed this application. Leave the tab for the Applicant to check, and don't apply again." };
        }
        if (ready && !sent) return { tab, status: 'kept', message: 'This application is ready for the Applicant to submit. Only they can close it.' };
        await chrome.tabs.remove(tab);
        return { tab, status: 'closed', ...(sent === 'submitted' && evidence && { submitted: true, jobUrl, evidence }) };
      }));
    }
    return { results };
  },
};

export function watchProgress() {
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === 'form.progress' && fromFormPage(sender)) {
      Promise.resolve(tabCommands['tabs.list']({})).then(
        result => reply({ result }), () => reply({ error: 'Couldn’t load open tabs.' }));
      return true;
    }
    return false;
  });
}
