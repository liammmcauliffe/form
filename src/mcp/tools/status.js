import { summarize } from '../../store/applications.js';
import { setupStatus } from '../../store/memory.js';
import { readSettings } from '../../store/settings.js';

/** @type {import('./index.js').Tool[]} */
export const statusTools = [
  {
    name: 'form_status',
    title: 'Check Form',
    description:
      'Checks whether Form is connected to Chrome, whether the Applicant has finished setup, and what is still missing. It also says whether Auto-submit is on: only the Applicant can change that, on the memory page or in the side panel. `readEmail` says whether Form may look for emailed codes in Gmail: it starts off, and only the Applicant can turn it on, on the memory page. `acceptPrivacy` says whether the Applicant chose to have Form accept every privacy notice, which starts off and only they can change; it never covers signatures, arbitration or text messages. `applications` counts the Application Log, with `retry_now` for failed jobs worth another try. `coverLetters` says whether they want a cover letter even where one is optional: it starts on, and only they can change it, there too. Call this before starting a run. If setup is incomplete, follow the form-setup skill: ask the Applicant for what is missing in chat, and save it.',
    input: {},
    readOnly: true,
    async run(_input, link) {
      const setup = setupStatus();
      const { autoSubmit, readEmail, acceptPrivacy, coverLetters } = readSettings();
      try {
        await link.request('extension.ping', {}, { timeoutMs: 5000 });
        return { connected: true, setup, autoSubmit, readEmail, acceptPrivacy, coverLetters, applications: summarize() };
      } catch (/** @type {any} */ error) {
        return { connected: false, problem: error.message, setup, autoSubmit, readEmail, acceptPrivacy, coverLetters, applications: summarize() };
      }
    },
  },
];
