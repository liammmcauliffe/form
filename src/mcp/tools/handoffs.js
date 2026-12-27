import { z } from 'zod';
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
    handoffs: handoffs.map(({ id, tab, url, reason, note, question, employer, job, createdAt }) => {
      const state = states.get(id);
      return {
        id,
        employer,
        job,
        reason,
        note,
        ...(question && { question }),
        url,
        tab_open: state?.tab_open ?? null,
        // A number whose tab is gone could belong to something else by now.
        ...(state?.tab_open && { tab }),
        ...(reason === 'captcha' && { captcha_solved: state?.captcha_solved ?? null }),
        ...(reason === 'sign_in' && { sign_in_done: state?.sign_in_done ?? null }),
        since: createdAt,
      };
    }),
    ...(problem && { problem }),
  };
}

/** @type {import('./index.js').Tool[]} */
export const handoffTools = [
  {
    name: 'set_aside',
    title: 'Set an application aside',
    description:
      "Saves a Handoff: this application waits for the Applicant while you carry on with the next job. The tab stays open with its answers, and the Applicant sees it in Form's list in Chrome. Use it when a form's `checks` has one with solved false, when only the Applicant can answer a question, when a field has `agreement: true`, or when something else needs them. Never try to solve or get past a check yourself. For a field marked `agreement: true`, or anything else that clearly signs something, use reason \"agreement\" and ask a concrete, neutral, job-specific Yes/No question that states the exact signing action and the relevant terms as available. If the terms are unreadable, explicitly confirm the Applicant has already read and agrees to those specific terms. Never recommend an answer and never tell them to open Chrome or sign in there; use this chat path. When the client supports form elicitation, this tool offers native Yes/No choices; otherwise it returns the exact question, choices and instruction to offer tappable choices or plain Yes / No in chat. If the Applicant already said yes in chat to signing this one, don't ask again. Only an explicit Yes permits signing that agreement for that job: re-read the form, use known initials or name (or ask if unknown), verify, and resume respecting Auto-submit and unclear submissions. No leaves it unsigned and skips the application. Ambiguous, missing, dismissed, cancelled or failed answers leave the Handoff pending. Never save the signature or decision to Memory or reuse it for another job, and never fill or submit in this tool. For any other question, ask it in chat as multiple choice, with a few ready answers to pick from. When they answer, save it with save_fact, go back to the tab with read_form, fill it in, finish the application and call finish_handoff. For a CAPTCHA, ask them to choose Form in Chrome's toolbar, solve it and tell you straight away, because a solved CAPTCHA can expire within a couple of minutes. For a sign-in, ask them to choose Form in Chrome's toolbar and press the button; Form notices by itself. Setting the same tab aside again updates its Handoff.",
    input: {
      tab: z.number().int().describe('The tab number returned by open_application'),
      deferPrompt: z.boolean().optional().describe('Set true during a batch with other jobs left. Save the question without blocking on a native dialog.'),
      reason: z.enum(['captcha', 'sign_in', 'question', 'agreement', 'other']).describe('"captcha" covers any check that wants a person. "sign_in" is for a login where sign_in returned "press_needed". "agreement" is for a signing/agreement field marked agreement: true'),
      note: z.string().describe('What the Applicant needs to do, in one short, plain sentence'),
      question: z.string().optional().describe('The question to ask the Applicant. Needed when the reason is "question" or "agreement". For an agreement, make it concrete, neutral and job-specific: state the exact signing action, relevant terms as available, and if terms are unreadable explicitly confirm the Applicant has already read and agrees to those specific terms'),
      employer: z.string().describe("The employer's name"),
      job: z.string().describe('The job title'),
    },
    async run(input, link, confirmAgreement) {
      const { deferPrompt, ...handoff } = input;
      const saved = await link.request('handoff.set_aside', handoff);
      const nextAction = 'Keep this tab open. Continue with the next eligible job now. Revisit this one when the Applicant answers.';
      if (input.reason !== 'agreement') return { ...saved, nextAction };
      const question = String(input.question).trim();
      let answer;
      if (confirmAgreement && !deferPrompt) {
        try {
          answer = await confirmAgreement(question);
        } catch {
          answer = undefined;
        }
      }
      if (answer === 'Yes') return agreementReply(saved, question, 'Yes');
      if (answer === 'No') {
        await finish(saved.id, link);
        return agreementReply(saved, question, 'No');
      }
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
      "Lists every application waiting for the Applicant. An \"agreement\" item is a pending Yes/No question to ask in the Applicant's agent chat, never to open Chrome for. An agreement's question is concrete and specific to that employer, job and terms; only an explicit Yes for it permits signing. tab_open true means the tab is still there with its answers: carry on with read_form. tab_open false means the tab is gone: open the application again with open_application and its url, then fill it in again. captcha_solved true means you can finish that application now, before the CAPTCHA expires; null means Form can't tell, so read the form. sign_in_done true means the Applicant pressed the button: read the form and carry on. Works even when Chrome is closed; then tab_open is null and `problem` says what to do.",
    input: {},
    readOnly: true,
    run: (_input, link) => listAll(link),
  },
  {
    name: 'wait_for_applicant',
    title: 'Wait for the Applicant',
    description:
      'Waits up to two minutes for the Applicant to press a sign-in button or solve a CAPTCHA, and answers as soon as one is done. Call it once you have nothing else to do and list_handoffs still has a "sign_in" or "captcha". `ready` lists what you can finish now. If `ready` is empty, call it again, up to five times in a row, then end with your summary. It returns straight away when nothing on the list can be watched.',
    input: {},
    readOnly: true,
    async run(_input, link) {
      const started = Date.now();
      for (;;) {
        const { handoffs, problem } = await listAll(link);
        const ready = handoffs.filter((/** @type {any} */ handoff) => handoff.captcha_solved || handoff.sign_in_done);
        const canWatch = handoffs.some((/** @type {any} */ handoff) => handoff.captcha_solved === false || handoff.sign_in_done === false)
          // A page that's still loading can't tell yet.
          || (Date.now() - started < 10_000 && handoffs.some((/** @type {any} */ handoff) => handoff.tab_open && (handoff.captcha_solved === null || handoff.sign_in_done === null)));
        if (ready.length || problem || !canWatch || Date.now() - started > WAIT_MS) {
          return { ready, still_waiting: handoffs.length - ready.length, ...(problem && { problem }) };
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
