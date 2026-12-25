import { setupStatus } from '../../store/memory.js';
import { readSettings } from '../../store/settings.js';

/** @type {import('./index.js').Tool[]} */
export const statusTools = [
  {
    name: 'form_status',
    title: 'Check Form',
    description:
      'Checks whether Form is connected to Chrome, whether the Applicant has finished setup, and what is still missing. It also says whether Auto-submit is on: only the Applicant can change that, on the setup page. Call this before starting a run. If setup is incomplete, call open_setup and tell the Applicant what is missing.',
    input: {},
    readOnly: true,
    async run(_input, link) {
      const setup = setupStatus();
      const { autoSubmit } = readSettings();
      try {
        await link.request('extension.ping', {}, { timeoutMs: 5000 });
        return { connected: true, setup, autoSubmit };
      } catch (/** @type {any} */ error) {
        return { connected: false, problem: error.message, setup, autoSubmit };
      }
    },
  },
];
