import { z } from 'zod';

const tab = z.number().int().describe('The tab number returned by open_application');

/** @type {import('./index.js').Tool[]} */
export const submitTools = [
  {
    name: 'press_button',
    title: 'Press a button',
    description:
      'Presses a button from the form\'s "buttons" list and returns the page that follows. Use it to start an application, go to the next page, go back or add another entry. It never submits: buttons of kind "submit" or "unknown" are refused, so use submit_application for those. If the message names a new tab number, use that one from then on.',
    input: { tab, button: z.string().describe('The id from the form\'s "buttons" list') },
    run: (input, link) => link.request('form.press', input),
  },
  {
    name: 'submit_application',
    title: 'Submit the application',
    description:
      'Submits a finished application, unless the Applicant has turned Auto-submit off. Call it once every answer is right. The status says what happened. "submitted": the site confirmed it, with the evidence. "ready_to_submit": Auto-submit is off, so nothing was pressed and the tab is waiting for the Applicant. "rejected": it isn\'t accepted yet; fix each error in the returned form and call this again. "code_needed": the site emailed the Applicant a code and hasn\'t taken the application; get it from their email yourself, use enter_code, then call this again. "another_page": there is another page to fill in. "needs_applicant": the site wants to see a person, so ask the Applicant. "unclear": the site didn\'t say, so never apply to this job again until the Applicant has checked. Only "submitted" means the employer has it.',
    input: { tab },
    run: (input, link) => link.request('application.submit', input),
  },
];
