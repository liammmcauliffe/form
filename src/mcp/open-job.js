import { recordApplications } from '../store/applications.js';
import { FormError } from '../../extension/shared/peer.js';
import { autofill } from './autofill.js';

// Leave anything but an unambiguous résumé slot to the Bot.
const RESUME = /^(?:(?:upload|attach) (?:your )?)?(?:r[eé]sum[eé]|cv|curriculum vitae)(?:\s*\/\s*(?:cv|r[eé]sum[eé]))?[ *:]*$/i;

/** @param {any} form */
const ready = (form) => Array.isArray(form?.fields) && !form.pageProblem && !form.loading && !form.submitted && !form.login?.length;

/**
 * Keep the tab and the last page in the reply even if a later step fails.
 * @param {{url: string, employer: string, job: string}} job
 * @param {any} form @param {import('./link.js').Link} link @param {number} started
 */
export async function openJob(job, form, link, started) {
  const { tab } = form;
  /** @type {any} */
  const reply = { form };
  const inTime = () => Date.now() - started < 20_000;
  try {
    recordApplications([{ ...job, outcome: 'started' }]);
    reply.logged = 'started';
    link.jobs.start(tab, job);
    if (!ready(form) || !inTime() || !(form.fields.length || form.uploads?.length)) return reply;
    Object.assign(reply, await autofill(tab, link));
    if (!ready(reply.form) || !inTime()) return reply;
    const slots = reply.form.uploads?.filter((/** @type {any} */ item) => RESUME.test(item.label.trim()));
    if (slots?.length !== 1 || slots[0].file || slots[0].disabled) return reply;
    const { form: after, status, message } = await link.request('resume.attach', { tab, field: slots[0].id });
    reply.attachment = { status, message, field: slots[0].id };
    reply.form = after ?? reply.form;
    if (status !== 'attached') return reply;
    reply.checkResume = true;
    if (!ready(after) || !inTime()) return reply;
    // Keep the first answers visible even if the site has since replaced them.
    const checked = await autofill(tab, link);
    reply.beforeAttachment = reply.filled;
    reply.filled = checked.filled;
    reply.results = checked.results;
    reply.form = checked.form;
    delete reply.checkResume;
  } catch (error) {
    if (error instanceof FormError) reply.problem = { code: error.code, message: error.message };
    reply.nextAction = 'Opening stopped early. Keep this tab, read_form and check the answers and uploads before continuing. Log started if missing.';
  }
  return reply;
}
