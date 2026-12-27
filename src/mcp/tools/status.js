import { setupStatus } from '../../store/memory.js';
import { readSettings } from '../../store/settings.js';

/** @type {import('./index.js').Tool[]} */
export const statusTools = [
  {
    name: 'form_status',
    title: 'Check Form',
    description:
      'Checks whether Form is connected to Chrome, whether the Applicant has finished setup, and what is still missing. It also says whether Auto-submit is on: only the Applicant can change that, on the memory page or in the toolbar popup. `readEmail` says whether Form may look for emailed codes in Gmail: it starts on, and only the Applicant can change it, on the memory page. Call this before starting a run. If setup is incomplete, follow the form-setup skill: ask the Applicant for what is missing in chat, and save it.',
    input: {},
    readOnly: true,
    async run(_input, link) {
      const setup = setupStatus();
      const { autoSubmit, readEmail } = readSettings();
      try {
        await link.request('extension.ping', {}, { timeoutMs: 5000 });
        return { connected: true, setup, autoSubmit, readEmail };
      } catch (/** @type {any} */ error) {
        return { connected: false, problem: error.message, setup, autoSubmit, readEmail };
      }
    },
  },
];
