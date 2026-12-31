import { autofill } from '../autofill.js';
import { includeHandoffs } from './handoffs.js';
import { logReceipt, closeSubmitted, keepJob, logOutcome } from '../job-progress.js';
import { z } from 'zod';
import { pressWithNotice } from '../decisions.js';

const noticeAccepted = z.boolean().optional().describe('Only after this button came back as "needs_applicant" for its notice, the Applicant has seen the notice\'s words and said Yes to it for this job. Never reuse a Yes from another job, and never decide it yourself. Form remembers a Yes for this job, and accepts privacy notices by itself if the Applicant chose that on the memory page.');
const tab = z.number().int().describe('The tab number returned by open_application');

/** @type {import('./index.js').Tool[]} */
export const submitTools = [
  {
    name: 'press_button',
    title: 'Press a button',
    description:
      'Presses a button from the form\'s "buttons" list and returns the page that follows. Use it to start an application, go to the next page, go back or add another entry. Buttons of kind "submit" or "unknown" are refused, so use submit_application for those. "Verify" beside an emailed code is of kind "sign_in" and yours to press, before going on with "Continue". "mayBeLast" on a button means the page doesn\'t say whether another step follows, so pressing it may send the application: with Auto-submit off Form refuses it, and if the Applicant asked you not to submit this one, leave it to them. A button with "implicitConsent": true accepts the notice in its description: pressing it returns "needs_applicant" until the Applicant agrees. "rejected" means the page refused to move on: the message names the questions it still wants, so answer them and press again. If the message names a new tab number, use that one from then on.',
    input: { tab, autofillNext: z.boolean().optional().describe('Fill known answers after Next advances to a new step.'), button: z.string().describe('The id from the form\'s "buttons" list'), noticeAccepted },
    run: async (input, link) => {
      const { autofillNext, ...press } = input;
      const reply = await pressWithNotice(link, 'form.press', press);
      if (autofillNext && reply.advanced && !reply.form.loading && !reply.form.pageProblem && !reply.form.submitted && !reply.form.login?.length && reply.form.fields?.length) {
        try {
          Object.assign(reply, await autofill(reply.form.tab, link));
        } catch {
          reply.message = 'The page advanced. Check the new step before continuing.';
        }
      }
      const work = link.jobs?.forTab(input.tab, reply.form?.jobUrl);
      if (work && reply.form.tab !== input.tab) {
        link.jobs.tabs.delete(input.tab);
        link.jobs.tabs.set(reply.form.tab, work);
      }
      return reply;
    },
  },
  {
    name: 'submit_application',
    title: 'Submit the application',
    description:
      'Submits a finished application, unless the Applicant has turned Auto-submit off. Call it once every answer is right. For a job opened with goOn in this session, saves the posting and written answers, logs the outcome and closes only a confirmed submission. Check saved, logged and closed, and handoffs for updates. A finished Handoff has already been logged and removed. The status says what happened. "wait_turn" means nothing was pressed. Finish the other code request from this site first, then retry. "submitted": the site confirmed it, with the evidence. "ready_to_submit": Auto-submit is off, so nothing was pressed and the tab is waiting for the Applicant; if they press a button and another page follows, fill that in too. "rejected": nothing was sent; the site may have gone back to an earlier page. Don\'t stop or set it aside: fix what the returned form shows, press through the pages that follow and call this again. "code_needed": the site emailed the Applicant a code and hasn\'t taken the application; get it from their email yourself, use enter_code, then call this again. "another_page": there is another page to fill in. "needs_applicant": the site wants to see a person, or submitting accepts a notice only the Applicant can agree to. The message says which, so ask the Applicant. "unclear": the site didn\'t say, so read_form once more: if it now names something missing, fix it and call this again. Otherwise look for the employer\'s confirmation with check_email, and never apply to this job again until one turns up or the Applicant has checked. Only "submitted" means the employer has it.',
    input: {
      tab,
      posting: z.string().max(20_000).optional().describe('Posting if check_jobs could not read it'),
      letter: z.string().max(10_000).optional().describe('The cover letter sent for this job'),
      notSent: z.boolean().optional().describe('Only after an "unclear" result, once the Applicant has said in this conversation that they checked and the employer does not have this application. Never your own guess.'),
      noticeAccepted,
    },
    run: async (input, link) => {
      const { posting, letter, ...request } = input;
      const result = await pressWithNotice(link, 'application.submit', request);
      const work = link.jobs?.forTab(input.tab, result.form?.jobUrl);
      if (work) {
        keepJob(work, result, { posting, letter });
        if (result.status === 'submitted') {
          logOutcome(work, result, 'submitted');
          await closeSubmitted(link, input.tab, work, result);
        } else if (result.status === 'ready_to_submit') logOutcome(work, result, 'ready to submit');
        else if (['unclear', 'needs_applicant'].includes(result.status)) logOutcome(work, result, 'waiting on applicant');
        await includeHandoffs(link, result);
      }
      if (result.status === 'submitted' && !result.logged) logReceipt(result.form, result);
      if (result.status === 'unclear') {
        result.nextAction = 'Call read_form on this tab once. If the page names something missing, fix it and submit again. Otherwise look for the employer\'s confirmation email: call check_email with this tab and the employer\'s name, or search with your own email access. If one says they got the application, log it as submitted. If none has come within two minutes, leave the tab open, log it, ask the Applicant whether they got a confirmation, and start the next eligible job now. If they say it was not sent, finish it with notSent: true.';
      } else if (['needs_applicant', 'ready_to_submit'].includes(result.status)) {
        result.nextAction = 'Leave this tab open. Log the outcome if missing and immediately work on the next eligible job in the current batch.';
      }
      return result;
    },
  },
];
