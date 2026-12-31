import { listHandoffs } from '../../store/handoffs.js';
import { summarize } from '../../store/applications.js';
import { setupStatus } from '../../store/memory.js';
import { readSettings } from '../../store/settings.js';

/** What the Bot has to do differently until Chrome updates Extension 0.9.0. */
const OLDER = 'The Form extension in Chrome is an older version, and Chrome updates Store copies automatically. Applying works. Until then: there is no phone link, side panel or save_report, so skip those. Form does not submit by itself after a CAPTCHA, so ask the Applicant to click Form in Chrome\'s toolbar, choose the job, solve it in its tab and tell you straight away. Questions and agreements can only be answered in chat, so call wait_for_applicant only for a CAPTCHA or sign-in. Mode "recover" isn\'t available: follow what sign_in says instead.';

/** @type {import('./index.js').Tool[]} */
export const statusTools = [
  {
    name: 'form_status',
    title: 'Check Form',
    description:
      'Checks whether Form is connected to Chrome, whether the Applicant has finished setup, and what is still missing. It also says whether Auto-submit is on: only the Applicant can change that, on the memory page or in the side panel. `readEmail` says whether Form may look for emailed codes in Gmail: it starts off, and only the Applicant can turn it on, on the memory page. `acceptPrivacy` says whether the Applicant chose to have Form accept every privacy notice, which starts off and only they can change; it never covers signatures, arbitration or text messages. `applications` counts the Application Log, with `retry_now` for failed jobs worth another try. `coverLetters` says whether they want a cover letter even where one is optional: it starts on, and only they can change it, there too. Check `inferRelatedSkills` and `salaryStrategy` before answering screening and expected pay questions. Only the Applicant can change them on the memory page. phoneAccess says whether phone links are enabled. When asked to apply with autoSubmit off, mention once that Memory → Settings → Submit applications for me can turn it on. Continue filling for review. Call this before starting a run. If resume lists answered handoffs, call list_handoffs and finish those first. If setup is incomplete, follow the form-setup skill: ask the Applicant for what is missing in chat, and save it.',
    input: {},
    readOnly: true,
    async run(_input, link) {
      const setup = setupStatus();
      const { autoSubmit, readEmail, allowRecording, allowAI, allowBackground, acceptPrivacy, coverLetters, inferRelatedSkills, salaryStrategy, phoneLink } = readSettings();
      const resume = listHandoffs().filter(item => item.answer || item.result).map(({ id, employer, job }) => ({ id, employer, job }));
      const settings = { ...(resume.length && { resume }), autoSubmit, readEmail, allowRecording, allowAI, allowBackground, acceptPrivacy, coverLetters, inferRelatedSkills, salaryStrategy, phoneAccess: phoneLink };
      try {
        const { older } = await link.request('extension.ping', {}, { timeoutMs: 5000 });
        return { connected: true, ...(older && { olderExtension: OLDER }), setup, ...settings, applications: summarize() };
      } catch (/** @type {any} */ error) {
        return { connected: false, problem: error.message, setup, ...settings, applications: summarize() };
      }
    },
  },
];
