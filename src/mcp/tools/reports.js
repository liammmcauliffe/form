import { z } from 'zod';

/** @type {import('./index.js').Tool[]} */
export const reportTools = [
  {
    name: 'save_report',
    title: 'Save a problem report',
    description:
      'Saves how the page in a tab is built, when Form itself couldn\'t work it: a field that won\'t take a right answer, a missing or dead button, a page read wrongly. Use it once per problem, while the page still shows it, before you set the job aside or give up on it. Not for closed jobs, sites that are down, or CAPTCHAs. Form takes out the Applicant\'s answers and details first. The report stays on their computer: they look at it on Form\'s memory page and send it from there if they want to. Never send, post or file one yourself. At the end of a run, say how many there are.',
    input: {
      tab: z.number().int().describe('The tab number returned by open_application'),
      what: z.string().trim().min(1).max(1000).describe('What went wrong: what you tried, what you expected and what happened, naming the question or button. Leave out answers and anything personal'),
    },
    run: async (input, link) => ({ ...(await link.request('report.save', input)), message: 'Saved on this computer. The Applicant can check it and send it from Form\'s memory page.' }),
  },
];
