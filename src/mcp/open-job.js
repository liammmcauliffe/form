import { listApplications, recordApplications } from '../store/applications.js';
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
  /** @type {import('../store/applications.js').Application | undefined} */
  let opened;
  /** @type {any} */
  const reply = { form };
  const inTime = () => Date.now() - started < 20_000;
  try {
    const [record] = recordApplications([{ ...job, outcome: 'started', note: 'Opening the application.' }]);
    opened = record;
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
  } finally {
    if (opened) {
      try {
        const current = listApplications().find(row => row.id === opened?.id);
        if (current?.outcome === 'started' && current.updatedAt === opened.updatedAt) {
          recordApplications([{ ...job, outcome: 'started', note: openingReason(reply) || 'Ready for final review.' }]);
        }
      } catch {
        reply.logNoteFailed = true;
      }
    }
  }
  return reply;
}

/** Why an opening still needs attention. No answers or employer text in the log.
 * @param {any} reply */
export function openingReason(reply) {
  const { form, attachment } = reply;
  if (reply.problem || reply.nextAction || !reply.logged) return 'Opening stopped. Check the tab.';
  if (form.submitted || form.submission_unclear) return 'Check the submission receipt.';
  if (form.pageProblem || form.loading) return 'Check whether the application loaded.';
  if (form.login?.length) return 'Sign in to continue.';
  if (reply.checkResume || (attachment && attachment.status !== 'attached')) return 'Check the résumé upload.';
  if (form.uploads?.some((/** @type {any} */ slot) => !slot.file && slot.id !== attachment?.field)) return 'Review the requested files.';
  if (form.fields?.length || reply.results?.length) return 'Review unanswered questions or conflicting answers.';
  if (form.buttons?.some((/** @type {any} */ button) => button.kind === 'next')) return 'Continue to the next step.';
  const buttons = form.buttons?.filter((/** @type {any} */ button) => button.kind === 'submit');
  if (buttons?.length !== 1 || buttons[0].disabled || buttons[0].implicitConsent || form.dialog || form.captcha || form.checks?.length ||
      !Array.isArray(form.fields) || !Array.isArray(reply.results) || !(reply.filled?.length || attachment?.status === 'attached')) return 'Review the application in Chrome.';
  return '';
}
