import { z } from 'zod';

/** @type {import('./index.js').Tool[]} */
export const tabTools = [
  {
    name: 'list_tabs',
    title: 'List open tabs',
    description:
      "Lists the tabs Form opened that are still open: tab number, title, address, whether the application in it was submitted, and whether it is waiting for the Applicant. submission_unclear means a submit button was pressed but the site never confirmed it. ready_to_submit means it is filled in for the Applicant to submit. The Applicant's own tabs are never listed.",
    input: {},
    readOnly: true,
    run: (_input, link) => link.request('tabs.list', {}),
  },
  {
    name: 'close_tabs',
    title: 'Close tabs',
    description:
      "Closes tabs Form opened. Use it for applications that were submitted, that failed, or that are open twice. Closing a tab loses any answers in it, so never close one that is still being filled in. Tabs that are waiting for the Applicant, ready to submit or have submission_unclear are kept.",
    input: { tabs: z.array(z.number().int()).min(1).describe('Tab numbers from list_tabs or open_application') },
    run: async (input, link) => {
      const reply = await link.request('tabs.close', input);
      for (const { tab, status } of reply.results) if (status !== 'kept') link.jobs?.tabs.delete(tab);
      return reply;
    },
  },
];
