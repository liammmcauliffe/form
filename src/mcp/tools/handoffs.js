import { closeSubmitted, keepJob, logOutcome } from '../job-progress.js';
import { z } from 'zod';
import { hasOlderExtension } from '../../shared/older-extension.js';
import { liveLink } from '../../store/live.js';
import { listHandoffs, removeHandoff } from '../../store/handoffs.js';

/** The list has to answer quickly when Chrome is closed. */
const QUICK = { waitMs: 1000, timeoutMs: 20_000 };

/** Some agents give up on a command after three minutes. */
const WAIT_MS = 120_000;

const CHOICES = ['Yes', 'No'];

/** @param {string} id @param {import('../link.js').Link} link */
async function finish(id, link) {
  try {
    removeHandoff(id);
  } catch (/** @type {any} */ error) {
    if (error.code === 'handoff_gone') return false;
    throw error;
  }
  // Only the number on Form's toolbar button depends on this, and it catches up when Chrome connects.
  await link.request('handoff.refresh', {}, QUICK).catch(() => {});
  return true;
}

/** @param {any} saved @param {string} question @param {'Yes' | 'No'} answer */
function agreementReply(saved, question, answer) {
  if (answer === 'Yes') {
    return {
      ...saved,
      question,
      choices: CHOICES,
      answer,
      status: 'yes',
      can_sign: true,
      message:
        'Explicit Yes received for this agreement. Re-read the form, then use known initials or the known name only for this job (or ask if unknown), verify the field holds it, and resume. Respect Auto-submit and never resubmit an unclear submission. Do not save the signature or decision to Memory or reuse it on another job.',
    };
  }
  return {
    ...saved,
    question,
    choices: CHOICES,
    answer,
    status: 'no',
    can_sign: false,
    skipped: true,
    message: 'Explicit No received. Leave the agreement unsigned and skip this application. Its Handoff has been cleared.',
  };
}

/** Every Handoff, with what Chrome can say about its tab. @param {import('../link.js').Link} link */
async function listAll(link) {
  const handoffs = listHandoffs();
  /** @type {Map<string, {tab_open: boolean, captcha_solved: boolean | null, sign_in_done: boolean | null}>} */
  let states = new Map();
  let problem;
  if (handoffs.length) {
    try {
      states = new Map(Object.entries(await link.request('handoff.states', {}, QUICK)));
    } catch (/** @type {any} */ error) {
      problem = error.message;
    }
  }
  return {
    handoffs: handoffs.sort((a, b) => Number(Boolean(b.answer || b.result)) - Number(Boolean(a.answer || a.result))).map(({ id, tab, url, reason, chatOnly, note, question, employer, job, createdAt, answer, result, sendWhenSolved }) => {
      const state = states.get(id);
      return {
        id,
        employer,
        job,
        reason,
        note,
        ...(chatOnly && { chatOnly }),
        ...(question && { question }),
        url,
        tab_open: state?.tab_open ?? null,
        // A number whose tab is gone could belong to something else by now.
        ...(state?.tab_open && { tab }),
        ...(reason === 'captcha' && { captcha_solved: state?.captcha_solved ?? null }),
        ...(reason === 'sign_in' && { sign_in_done: state?.sign_in_done ?? null }),
        ...(answer && (reason === 'agreement' ? { ...agreementReply({}, question ?? '', answer === 'Yes' ? 'Yes' : 'No'), ...(answer === 'No' && { message: 'Explicit No received. Leave the agreement unsigned, skip this application, log it as declined and call finish_handoff.' }) } : { answer })),
        ...(sendWhenSolved && { sendWhenSolved }),
        ...(result && { result }),
        since: createdAt,
      };
    }),
    ...(problem && { problem }),
    ...(handoffs.length && liveLink() && { phoneLink: liveLink() }),
  };
}

/**
 * Only finish confirmed CAPTCHA submissions from jobs this Bot opened. The host
 * normally logged them already. If the log fails, leave the Handoff recoverable.
 * @param {import('../link.js').Link} link @param {any} reply
 */
export async function includeHandoffs(link, reply) {
  try {
    const { handoffs, problem } = await listAll(link);
    reply.handoffs = handoffs;
    if (problem) reply.handoffProblem = problem;
    for (const item of handoffs) {
      if (item.result?.status !== 'submitted' || !item.sendWhenSolved || !item.tab_open) continue;
      const work = link.jobs.tabs.get(item.tab);
      if (!work || work.handoff !== item.id) continue;
      logOutcome(work, item.result, 'submitted');
      if (reply.id === item.id) reply.logged = item.result.logged;
      if (work.saveFailed || !item.result.logged || !(await finish(item.id, link))) continue;
      item.finished = true;
      await closeSubmitted(link, item.tab, work, item.result);
    }
  } catch {
    reply.handoffProblem = 'Check list_handoffs for updates.';
  }
}

/** @type {import('./index.js').Tool[]} */
export const handoffTools = [
  {
    name: 'set_aside',
    title: 'Set an application aside',
    description:
      "Saves a Handoff: this application waits for the Applicant while you carry on with the next job. The tab stays open with its answers, and agreements stay out of the Chrome sidebar. Use it when a form's `checks` has one with solved false, when only the Applicant can answer a question, when a field has `agreement: true`, or when something else needs them. Never try to solve or get past a check yourself. For a field marked `agreement: true`, or anything else that clearly signs something, use reason \"agreement\" and ask a concrete, neutral, job-specific Yes/No question that states the exact signing action and the relevant terms as available. If the terms are unreadable, explicitly confirm the Applicant has already read and agrees to those specific terms. Never recommend an answer; ask in chat. Group decisions in chat and link terms only when the site supplies a URL. When the client supports form elicitation, this tool offers native Yes/No choices; otherwise it returns the exact question, choices and instruction to offer tappable choices or plain Yes / No in chat. If the Applicant already said yes in chat to signing this one, don't ask again. Only an explicit Yes permits signing that agreement for that job: re-read the form, use known initials or name (or ask if unknown), verify, and resume respecting Auto-submit and unclear submissions. No leaves it unsigned and skips the application. Ambiguous, missing, dismissed, cancelled or failed answers leave the Handoff pending. Never save the signature or decision to Memory or reuse it for another job, and never fill or submit in this tool. For any other question, ask it in chat as multiple choice, with a few ready answers to pick from. When they answer, save lasting facts only with save_fact (never a one-time salary answer), go back to the tab with read_form, fill it in, finish the application and call finish_handoff. For a CAPTCHA, tell them it's in Form's side panel, which opens from Chrome's toolbar, and set sendWhenSolved if nothing else is left. For a sign-in, ask them to choose Form in Chrome's toolbar and press the button; Form notices by itself. Except for agreements and chat-only questions, the Applicant can also answer or solve it in Form's side panel, or from any phone or computer with `phoneLink`: give them that link once per run, as it is. It's private to them, so never open it yourself or put it anywhere else. Setting the same tab aside again updates its Handoff. For a job opened with goOn, check saved and logged for the job copy and outcome, and handoffs for updates. A finished Handoff has already been logged and removed.",
    input: {
      tab: z.number().int().describe('The tab number returned by open_application'),
      posting: z.string().max(20_000).optional().describe('Posting if check_jobs could not read it'),
      letter: z.string().max(10_000).optional().describe('The cover letter sent for this job'),
      chatOnly: z.boolean().optional().describe('Set true for privacy questions. Ask in chat and keep the question off the sidebar. Agreements already work this way.'),
      deferPrompt: z.boolean().optional().describe('Set true during a batch with other jobs left. Save the question without blocking on a native dialog.'),
      reason: z.enum(['captcha', 'sign_in', 'question', 'agreement', 'other']).describe('"captcha" covers any check that wants a person. "sign_in" is for a login where sign_in returned "press_needed". "agreement" is for a signing/agreement field marked agreement: true'),
      sendWhenSolved: z.boolean().optional().describe('For a CAPTCHA. True when everything on the page is filled in and checked, and only the CAPTCHA and the submit button are left. Form then submits as soon as the Applicant solves it, so it can\'t expire while you work on another job. With Auto-submit off, it waits for them instead.'),
      choices: z.array(z.string().trim().min(1).max(200)).max(12).optional().describe('For a question: the ready answers to pick from, in the site\'s own words. The Applicant can tap one. Leave it out if any answer is possible.'),
      note: z.string().describe('One short action. Omit the job, employer and any repeated question.'),
      question: z.string().optional().describe('The question to ask the Applicant. Needed when the reason is "question" or "agreement". For an agreement, make it concrete, neutral and job-specific: state the exact signing action, relevant terms as available, and if terms are unreadable explicitly confirm the Applicant has already read and agrees to those specific terms'),
      employer: z.string().describe("The employer's name"),
      job: z.string().describe('The job title'),
    },
    async run(input, link, confirmAgreement) {
      const { deferPrompt, posting, letter, ...handoff } = input;
      const saved = await link.request('handoff.set_aside', handoff);
      const work = link.jobs?.forTab(input.tab, saved.jobUrl);
      delete saved.jobUrl;
      if (work) {
        work.handoff = saved.id;
        keepJob(work, saved, { posting, letter });
        logOutcome(work, saved, 'waiting on applicant');
      }
      // Something only a person can get past is often something Form should have managed.
      if (input.reason === 'other') saved.report = await link.request('report.save', { tab: input.tab, what: input.note }).then(({ id }) => id, () => undefined);
      const phone = liveLink();
      if (phone) saved.phoneLink = phone;
      const nextAction = 'Keep this tab open. Continue with the next eligible job now. Revisit this one when the Applicant answers.';
      if (input.reason !== 'agreement') {
        if (work) await includeHandoffs(link, saved);
        if (saved.logged === 'submitted') {
          return { ...saved, nextAction: saved.saved === false
            ? 'Already submitted. Save the missing copy with save_job and finish the Handoff. Do not submit again.'
            : 'Already submitted. Continue with the next eligible job.' };
        }
        return { ...saved, nextAction };
      }
      const question = String(input.question).trim();
      let answer;
      if (confirmAgreement && !deferPrompt) {
        try {
          answer = await confirmAgreement(question);
        } catch {
          answer = undefined;
        }
      }

      if (answer === 'No') {
        await finish(saved.id, link);
        if (work) logOutcome(work, saved, 'failed');
      }
      if (work) await includeHandoffs(link, saved);
      if (answer === 'Yes' || answer === 'No') return agreementReply(saved, question, answer);
      return {
        ...saved,
        question,
        choices: CHOICES,
        status: 'pending',
        nextAction,
        can_sign: false,
        message: `Ask the Applicant this exact question in chat, offering tappable choices Yes and No or plain Yes / No: ${question} Only an explicit Yes permits signing for this job. No leaves it unsigned and skips the application; no answer, a dismissal, cancellation or error leaves it pending. Do not fill or submit this job until confirmed.`,
      };
    },
  },
  {
    name: 'list_handoffs',
    title: 'List what is waiting for the Applicant',
    description:
      "Lists every application waiting for the Applicant. An \"agreement\" item is a pending Yes/No question to ask in the Applicant's agent chat. An agreement's question is concrete and specific to that employer, job and terms; only an explicit Yes for it permits signing. tab_open true means the tab is still there with its answers: carry on with read_form. tab_open false means the tab is gone: open the application again with open_application and its url, then fill it in again. captcha_solved true means you can finish that application now, before the CAPTCHA expires; null means Form can't tell, so read the form. sign_in_done true means the Applicant pressed the button: read the form and carry on. An `answer` is what the Applicant said on Form's own pages: save it if it's a lasting fact, use it and finish the application. For an agreement, can_sign true is their explicit Yes. A `result` means Form pressed submit by itself after the CAPTCHA: \"submitted\" only needs logging and finish_handoff, and anything else is what submit_application would have said. Works even when Chrome is closed; then tab_open is null and `problem` says what to do.",
    input: {},
    readOnly: true,
    run: (_input, link) => listAll(link),
  },
  {
    name: 'wait_for_applicant',
    title: 'Wait for the Applicant',
    description:
      'Waits up to two minutes for the Applicant to answer a question, solve a CAPTCHA or press a sign-in button, in Chrome or from their phone, and answers as soon as one is done. Call it once you have nothing else to do and list_handoffs isn\'t empty. `ready` lists what you can finish now: an `answer` to use and save, or a `result` for an application Form already sent once its CAPTCHA was solved. If `ready` is empty, call it again, up to five times in a row, then end with your summary. It returns straight away when nothing on the list can be watched.',
    input: {},
    readOnly: true,
    async run(_input, link) {
      const started = Date.now();
      for (;;) {
        const { handoffs, problem } = await listAll(link);
        const ready = handoffs.filter((/** @type {any} */ handoff) => handoff.answer || handoff.result || (handoff.captcha_solved && !handoff.sendWhenSolved) || handoff.sign_in_done);
        // An older Extension takes answers only in chat.
        const chatOnly = hasOlderExtension();
        const canWatch = handoffs.some((/** @type {any} */ handoff) => handoff.captcha_solved === false || handoff.sign_in_done === false || (!chatOnly && !handoff.chatOnly && handoff.reason === 'question') || (handoff.sendWhenSolved && !handoff.result && handoff.captcha_solved !== null))
          // A page that's still loading can't tell yet.
          || (Date.now() - started < 10_000 && handoffs.some((/** @type {any} */ handoff) => handoff.tab_open && (handoff.captcha_solved === null || handoff.sign_in_done === null)));
        if (ready.length || problem || !canWatch || Date.now() - started > WAIT_MS) {
          const nothingToWatch = (chatOnly || handoffs.every((/** @type {any} */ item) => item.chatOnly || item.reason === 'agreement')) && !ready.length && !problem && !canWatch && handoffs.length > 0;
          return { ready, still_waiting: handoffs.length - ready.length, ...(problem && { problem }),
            ...(nothingToWatch && { message: "Nothing here can be watched, so don't call this again. End with your summary and ask the Applicant to message you once they've done their part." }) };
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    },
  },
  {
    name: 'finish_handoff',
    title: 'Finish a Handoff',
    description:
      "Takes an application off the Applicant's list. Call it once the application is finished, or if it no longer needs them. A chat No to an agreement also clears it, while a pending agreement stays listed until explicitly answered or finished. Submitting an application clears its Handoff by itself. The tab stays as it is.",
    input: { id: z.string().describe('The id from set_aside or list_handoffs') },
    async run({ id }, link) {
      // Submitting, or the Applicant, may have taken it off already.
      if (!(await finish(id, link))) return { finished: true, message: "It wasn't on the list, so there was nothing to take off." };
      return { finished: true };
    },
  },
];
