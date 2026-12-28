/** Keeps Handoffs for the Extension, which knows about the tabs they wait in. */
import { FormError } from '../../../extension/shared/peer.js';
import { pressWithNotice } from '../../mcp/decisions.js';
import { recordApplications } from '../../store/applications.js';
import { applicantOnly } from '../applicant-only.js';
import { answerHandoff, finishHandoff, listHandoffs, moveHandoff, removeHandoff, saveHandoff } from '../../store/handoffs.js';
import { submitMethods } from './submit.js';

/**
 * Sends an application that only waited for its CAPTCHA, by the same rules as when the Bot asks:
 * Auto-submit has to be on, and a notice has to have been settled already.
 * @param {string} id @param {import('./index.js').HostContext} context
 */
async function send(id, context) {
  const handoff = listHandoffs().find((candidate) => candidate.id === id);
  if (!handoff?.sendWhenSolved || handoff.result) throw new FormError('not_allowed', "This application isn't waiting to be sent.");
  /** @type {any} */
  let result;
  try {
    const link = /** @type {any} */ ({ request: (/** @type {string} */ method, /** @type {any} */ input) => submitMethods[method](input, context) });
    result = await pressWithNotice(link, 'application.submit', { tab: handoff.tab });
  } catch (/** @type {any} */ error) {
    result = { status: 'not_sent', message: error.message };
  }
  const { status, message, evidence, form } = result;
  finishHandoff(id, { status, ...(message && { message }), ...(evidence && { evidence }) });
  if (status === 'submitted' || status === 'unclear') {
    // The Bot may have stopped by now, and nobody should apply to this job twice.
    try {
      recordApplications([{
        url: form?.jobUrl ?? handoff.url, employer: handoff.employer, job: handoff.job, evidence,
        outcome: status === 'submitted' ? 'submitted' : 'waiting on applicant',
        note: status === 'submitted' ? 'Sent once the CAPTCHA was solved.' : 'Sent once the CAPTCHA was solved, but the site did not confirm it.',
      }]);
    } catch (error) {
      console.error("Form couldn't log an application", error);
    }
  }
  return { status };
}

/** @type {import('./index.js').HostMethods} */
export const handoffMethods = {
  'handoffs.list': () => listHandoffs(),
  'handoffs.save': (handoff) => saveHandoff(handoff),
  'handoffs.move': ({ id, tab, session }) => moveHandoff(id, { tab, session }),
  async 'handoffs.answer'(params, context) {
    const { id } = applicantOnly(({ id, answer }) => answerHandoff(id, answer))(params, context);
    await context.extension('handoff.refresh').catch(() => {});
    return { id };
  },
  'handoffs.send': (params, context) => applicantOnly(({ id }) => send(id, context))(params, context),
  'handoffs.result': applicantOnly(({ id, result }) => finishHandoff(id, result)),
  async 'handoffs.remove'({ id }, { extension }) {
    removeHandoff(id);
    await extension('handoff.refresh').catch(() => {});
    return { removed: true };
  },
};
