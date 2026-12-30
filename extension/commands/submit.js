/** Presses buttons, and submits only when the host says so. */
import { forgetPressed, tellEmptied, warning } from '../shared/filled.js';
import { askHost } from '../shared/host.js';
import { callPage, inTab } from '../shared/page.js';
import { FormError } from '../shared/peer.js';
import { evidenceIn, progressOf, proofIn, recordOf, refusalIn, updateRecord } from '../shared/submission.js';
import { checkPage, isEmptied, newestTabFrom, notePress, requireTab, waitForLoad } from '../shared/tabs.js';
import { readForm, readNewForm, splitId, withoutPage } from './applications.js';
import { clearHandoff, keepLoaded, readChecks } from './handoffs.js';

const PAGE_ANSWER_MS = 5000;
const NEXT_PAGE_MS = 10_000;
const SMALL_CHANGE_MS = 1500;
/** A page can take an emailed code and say so in nothing but a line of text. */
const VERIFY_MS = 4000;
const RESULT_MS = 30_000;
/** Some checks get a few seconds to pass by themselves before they count. */
const CHECKS_MS = 10_000;
const AFTER_CHECK_MS = 5000;
/** How long an error must stay before Form believes it: some flicker while a page is sending. */
const STEADY_MS = 1000;

const MOVES_ON = /\b(next|continue|proceed|review)\b/i;
const FIXABLE = /\b(unanswered|(not|n['’]t)( been)? (answered|completed?|filled|selected|provided|entered)|required|invalid|incorrect|missing|must|correct the|please (enter|select|choose|fill|fix|check|complete|provide|upload|attach))\b/i;

const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Asks the page something it may never answer: pressing a button can take the
 * page away, and Chrome then drops the script. That isn't an error.
 *
 * @template T @param {() => Promise<T>} ask @param {number} [limitMs] @returns {Promise<T | undefined>}
 */
const ifAnswered = (ask, limitMs = PAGE_ANSWER_MS) => Promise.race([ask().catch(() => undefined), wait(limitMs).then(() => undefined)]);

/** What every frame shows now, or an empty list while the page is changing. @param {number} tab @returns {Promise<any[]>} */
async function look(tab) {
  const frames = await ifAnswered(() => callPage(tab, 'look'));
  return (frames ?? []).flatMap(({ frame, result }) => (result ? [{ frame, ...result }] : []));
}

/** The message for a button whose press accepts a notice. @param {any} button @param {string} tool */
const noticeNeeded = (button, tool) =>
  `Pressing "${button.label}" accepts a notice, which is the Applicant's to decide. Show them its words and ask. If they agree for this job, call ${tool} again with noticeAccepted: true. The notice: "${button.description}"`;

/** An earlier Yes covers only the words it was given for. @param {boolean | string} accepted @param {any} button */
const accepts = (accepted, button) => accepted === true || (typeof accepted === 'string' && accepted === button.description);

/** @param {number} tab @param {any} button @param {boolean} maySend @param {boolean | string} [noticeAccepted] @param {string[]} [filled] @returns {Promise<'pressed' | 'changed' | 'disabled' | 'saving' | string[] | {earlier: string[]}>} */
async function press(tab, button, maySend, noticeAccepted = false, filled = []) {
  const { frame, local } = /** @type {{frame: number, local: string}} */ (splitId(button.id));
  const prefix = frame + '-';
  const checked = filled.filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length));
  notePress(tab);
  const answers = await ifAnswered(() => callPage(tab, 'press', [local, { label: button.label, kind: button.kind, maySend, filled: checked, ...(noticeAccepted && { accepted: button.description }) }], frame));
  // No answer means the page left, which only a press does.
  return answers?.[0]?.result ?? 'pressed';
}

/** @param {string | string[] | {earlier: string[]}} outcome */
function heldMessage(outcome) {
  if (outcome === 'saving') return "Form didn't press the button. The site is still saving answers. Wait for it to finish, then try again.";
  if (Array.isArray(outcome)) return warning(outcome);
  if (typeof outcome === 'object') {
    const labels = outcome.earlier.map((label) => `"${label.slice(0, 200)}"`).join('; ');
    return `The site cleared earlier fields after Next: ${labels}. Nothing was sent. Use the site's Back or Edit button to check and refill them. If you can't return, leave the tab for the Applicant.`;
  }
}

const shape = (/** @type {any[]} */ frames) =>
  JSON.stringify(frames.map(({ frame, loadedAt, address, questions, errors, headings, menu, isApplication }) => [frame, loadedAt, address, questions, errors, headings, menu, isApplication]));

/**
 * Waits for a press to change the page or open another. It stops early if Chrome refused to send the form
 * in the frame `pressedIn` and the page has been still since, because then no change is likely to come.
 * @param {number} tab @param {any[]} before @param {number | undefined} oldTab @param {number} limitMs @param {number} [pressedIn]
 */
async function waitForChange(tab, before, oldTab, limitMs, pressedIn) {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    await wait(150);
    if (newestTabFrom(tab) !== oldTab) return true;
    const frames = await look(tab);
    if (!frames.length) continue;
    if (shape(frames) === shape(before)) {
      if (frames.some(({ frame, refused }) => refused && frame === pressedIn)) return false;
      continue;
    }
    const isLoading = frames.some((frame) => frame.busy) && !frames.some((frame) => frame.questions.length);
    if (!isLoading) return true;
  }
  return false;
}

/**
 * What kept a page from moving on: the questions it still wants answered. Nothing, if it did move on.
 * @param {any} old the form before the press @param {any} now @param {any[]} before @param {any[]} after what the page showed
 * @returns {string[]}
 */
function heldBy(old, now, before, after) {
  const items = (/** @type {any} */ form) => [...form.fields, ...(form.uploads ?? [])];
  const ids = new Set(items(now).map(({ id }) => id));
  const headings = new Set(after.flatMap((frame) => frame.headings));
  const isSamePage = old.url === now.url && items(old).every(({ id }) => ids.has(id)) && before.every((frame) => frame.headings.every((/** @type {string} */ heading) => headings.has(heading)));
  if (!isSamePage) return [];
  const isEmpty = (/** @type {any} */ value) => value === '' || value === null || value === false || (Array.isArray(value) && !value.length);
  return items(now)
    .filter((item) => item.error || (item.required && isEmpty('file' in item ? item.file : item.value)))
    .map(({ label, error }) => `"${label.slice(0, 200)}"${error ? ` (${error.slice(0, 200)})` : ' (required and still empty)'}`);
}

/** @param {number} tab @param {string} id @param {boolean | string} noticeAccepted the Applicant agreed to the notice beside the button, or to these words */
async function pressButton(tab, id, noticeAccepted) {
  const form = await readForm(tab, true);
  const button = form.buttons.find((/** @type {any} */ candidate) => candidate.id === id);
  if (!button) return { status: 'not_found', message: 'That button is no longer on the page. Choose one from this form.', form };
  if (button.kind === 'submit' || button.kind === 'unknown') {
    return {
      status: 'refused',
      message: button.mayBeLast
        ? `Auto-submit is off, and the page doesn't say whether another step follows "${button.label}", so it may send the application. Fill in everything on this page, then use submit_application, which leaves it for the Applicant.`
        : `"${button.label}" may submit the application, so press_button leaves it alone. Use submit_application when everything is filled in.`,
      form,
    };
  }
  if (button.implicitConsent && !accepts(noticeAccepted, button)) return { status: 'needs_applicant', message: noticeNeeded(button, 'press_button'), notice: button.description, form };
  if (button.disabled) return { status: 'disabled', message: `"${button.label}" is turned off. Fill in what the page still needs first.`, form };

  // Even a “Continue” can send the application without changing the page.
  await updateRecord(tab, { firstAccess: undefined });
  const before = await look(tab);
  const { filled = [] } = await recordOf(tab);
  const checked = button.kind === 'next' ? filled : [];
  const emptied = tellEmptied(checked, form, before);
  if (emptied) return { status: 'rejected', message: `Form didn't press "${button.label}" yet. ${emptied}`, form: await readForm(tab) };
  const oldTab = newestTabFrom(tab);
  const movesOn = ['next', 'back', 'start', 'sign_in'].includes(button.kind);
  const isVerifying = verifiesCode(button);
  const pressedIn = /** @type {number} */ (splitId(button.id)?.frame);
  const outcome = await press(tab, button, movesOn || (button.kind === 'other' && !button.calendar), noticeAccepted, checked);
  const message = heldMessage(outcome);
  if (message) return { status: 'rejected', message, form: await readForm(tab) };
  if (outcome !== 'pressed') return { status: 'not_found', message: 'The page changed before Form could press that. Try again.', form: await readForm(tab) };
  const changed = await waitForChange(tab, before, oldTab, isVerifying ? VERIFY_MS : movesOn ? NEXT_PAGE_MS : SMALL_CHANGE_MS, pressedIn);

  const opened = newestTabFrom(tab);
  if (opened !== undefined && opened !== oldTab) {
    const { jobUrl, openedAt } = await recordOf(tab);
    if (jobUrl) await inTab(opened, () => updateRecord(opened, { jobUrl, openedAt }));
    return { status: 'pressed', message: `This opened tab ${opened}. Use that tab number from now on.`, form: await inTab(opened, () => readForm(opened)) };
  }
  if (button.kind === 'start') {
    // Workday's Apply opens a popup of ways to apply. For someone signed in, it can come to nothing.
    const now = await readForm(tab);
    const starts = (/** @type {any} */ { buttons }) => buttons.filter((/** @type {any} */ { kind }) => kind === 'start').length;
    const address = now.url === form.url && starts(now) === starts(form) ? (await callPage(tab, 'applyAddress', [splitId(button.id)?.local], 0))[0]?.result : null;
    if (address) {
      const job = await look(tab);
      await chrome.tabs.update(tab, { url: address });
      await waitForChange(tab, job, oldTab, NEXT_PAGE_MS);
      await waitForLoad(tab);
      return { status: 'pressed', form: await readForm(tab) };
    }
  }
  let now = await readForm(tab);
  if (movesOn && changed && !now.fields.length && !now.login?.length && !now.submitted &&
      !now.buttons.some((/** @type {any} */ item) => ['start', 'submit', 'sign_in'].includes(item.kind)) &&
      (now.loading || !now.buttons.length || now.uploads?.some((/** @type {any} */ upload) => upload.label === 'File upload') || /\/applyManually\b/i.test(now.url))) {
    now = await readNewForm(tab);
  }
  // Next can hide answered questions until review. Only check them if they show up again.
  if (button.kind !== 'next') await forgetPressed(tab, filled, form, now);
  const after = await look(tab);
  const dialog = changed ? undefined : after.map((/** @type {any} */ frame) => frame.dialog).find(Boolean);
  if (dialog && !dialog.buttons.includes(splitId(button.id)?.local)) {
    return { status: 'pressed', message: `Nothing changed. ${dialog.title ? `The dialog "${dialog.title}"` : 'A dialog'} is open on the page and may be in the way. Answer or close it, then press this again.`, form: now };
  }
  const held = button.kind === 'next' ? heldBy(form, now, before, after) : [];
  if (held.length) {
    // Form can't see everything a page may have under way, so a page that moves on after all has to make sense too.
    const mayMove = after.some(({ frame, refused }) => refused && frame === pressedIn) ? ' If the page has moved on by then, carry on from there instead.' : '';
    return { status: 'rejected', message: `The page didn't move on. The button works, but these need fixing first: ${held.join('; ')}. Answer them, then press it again.${mayMove}`, form: now };
  }
  return {
    status: 'pressed',
    ...(!changed && movesOn && { message: isVerifying
      ? 'The page looks much the same. Unless the form shows an error beside the code, go on with the next button.'
      : form.fields.length === 1 && /e-?mail/i.test(form.fields[0].label)
      ? 'The login page did not advance. Check for a verification email or a sign-in prompt. Do not repeat the press.'
      : 'The page looks the same. Check the form for errors before pressing again.' }),
    form: now,
  };
}

/** "Verify" is only of this kind beside an emailed code. @param {any} button */
const verifiesCode = ({ kind, label }) => kind === 'sign_in' && /^(?:verify|validate|confirm)\b/i.test(label);

/** The button that submits, if this page has one. @param {number} tab @param {any[]} buttons */
async function submitButton(tab, buttons) {
  let best;
  // Section headers on SAP are type=submit, but they only open a part of the form.
  const named = (/** @type {{kind: string, label: string}} */ button) =>
    button.kind === 'submit' || (button.kind === 'unknown' && /\b(apply|submit|send|finish|complete)\b/i.test(button.label));
  const pool = buttons.some(named) ? buttons.filter(named) : buttons.filter((button) => button.kind === 'submit' || button.kind === 'unknown');
  for (const button of pool) {
    if (button.kind !== 'submit' && button.kind !== 'unknown') continue;
    const { frame, local } = /** @type {{frame: number, local: string}} */ (splitId(button.id));
    const rank = (await callPage(tab, 'rank', [local], frame))[0]?.result ?? -1;
    // A page can repeat its submit button; the last one is the one below the questions.
    if (rank > 0 && rank >= (best?.rank ?? 0)) best = { button, rank };
  }
  return best?.button;
}

/** Puts each problem on its own field, as if the page had shown it. @param {any} form @param {number} frame @param {any[]} problems */
function withErrors(form, frame, problems) {
  const errorOf = new Map(problems.filter(({ id }) => id).map(({ id, message }) => [`${frame}-${id}`, message]));
  const mark = (/** @type {any} */ item) => (errorOf.has(item.id) ? { ...item, error: item.error ?? errorOf.get(item.id) } : item);
  return { ...form, fields: form.fields.map(mark), ...(form.uploads && { uploads: form.uploads.map(mark) }) };
}

/**
 * Watches the page after submit was pressed until it's clear what happened.
 * @param {number} tab @param {any} button @param {any[]} before @param {import('../shared/submission.js').TabRecord} record @param {number} [limitMs]
 * @returns {Promise<{status: string, message?: string, evidence?: string}>}
 */
async function watchResult(tab, button, before, record, limitMs = RESULT_MS) {
  const deadline = Date.now() + limitMs;
  const all = (/** @type {any[]} */ frames, /** @type {string} */ name) => frames.flatMap((frame) => frame[name].map((/** @type {string} */ item) => (name === 'empty' || name === 'wantsCode' ? `${frame.frame}-${item}` : item)));
  const labels = (/** @type {any[]} */ frames) => JSON.stringify(frames.flatMap((frame) => [...frame.questions.map((/** @type {string} */ item) => item.replace(/^\S+ /, '')), ...frame.headings]));
  const loads = new Map(before.map((frame) => [frame.frame, frame.loadedAt]));
  const pressedIn = button.id && splitId(button.id)?.frame;
  const mayOnlyMoveOn = button.kind === 'unknown' || MOVES_ON.test(button.label);

  let oldErrors = all(before, 'errors');
  let oldMessages = all(before, 'messages');
  const oldQuestions = all(before, 'questions');
  /** @type {{status: string, since: number} | undefined} */
  let leaning;
  /** @type {string[]} */
  let errors = [];
  /** @type {string[]} */
  let messages = [];
  let isSending = false;
  let needsPerson = false;
  let refused = false;
  const wasAt = progressOf(before);
  /** Runs beside the loop, so a slow check never hides a confirmation. @type {Promise<void> | undefined} */
  let checking;

  while (Date.now() < deadline) {
    await wait(250);
    if (!(await chrome.tabs.get(tab).catch(() => null))) {
      return { status: 'unclear', message: 'The tab was closed before the site answered. Ask the Applicant whether they got a confirmation email.' };
    }
    const frames = await look(tab);
    if (!frames.length) continue;

    // An embedded application can finish while the page around it still has a form of its own.
    const embedded = pressedIn ? evidenceIn(frames.filter(({ frame }) => frame === pressedIn), record) : undefined;
    const evidence = embedded ?? evidenceIn(frames, record) ?? proofIn(frames, record);
    if (evidence) return { status: 'submitted', evidence };

    checking ??= ifAnswered(() => readChecks(tab), CHECKS_MS).then((checks) => {
      needsPerson = Boolean(checks?.some((check) => !check.solved));
      checking = undefined;
    });

    const isNewPage = frames.some((frame) => frame.isApplication && loads.get(frame.frame) !== frame.loadedAt);
    const stillAsking = frames.some((frame) => frame.isApplication);
    // Errors from an earlier try count again once the page has cleared them.
    if (isNewPage || !all(frames, 'errors').length) oldErrors = [];
    if (isNewPage || !all(frames, 'messages').length) oldMessages = [];
    errors = all(frames, 'errors');
    messages = all(frames, 'messages').filter((message) => !oldMessages.includes(message));

    const asksForCode = all(frames, 'wantsCode').some((id) => isNewPage || !all(before, 'wantsCode').includes(id));
    const hasNewQuestion = !isNewPage && all(frames, 'questions').some((item) => !oldQuestions.includes(item)) && all(frames, 'empty').length > 0
      && oldQuestions.every((item) => all(frames, 'questions').includes(item));
    const isRejected = errors.some((error) => !oldErrors.includes(error)) || messages.some((message) => FIXABLE.test(message)) || hasNewQuestion;
    refused = stillAsking && Boolean(refusalIn(frames, isNewPage ? { ...wasAt, refusals: [] } : wasAt));
    const movedOn = mayOnlyMoveOn && labels(frames) !== labels(before) && (isNewPage || !oldQuestions.some((item) => all(frames, 'questions').includes(item)));

    const lean = needsPerson ? 'needs_applicant'
      : stillAsking && asksForCode ? 'code_needed'
      : stillAsking && (isRejected || refused) ? 'rejected'
      : stillAsking && movedOn ? 'another_page'
      : undefined;
    isSending = frames.some((frame) => frame.busy || frame.sending);
    // A page often looks busy, or keeps its button off, for as long as it's waiting for a check or a code.
    if (!lean || (isSending && !['needs_applicant', 'code_needed'].includes(lean))) leaning = undefined;
    else if (leaning?.status !== lean) leaning = { status: lean, since: Date.now() };
    else if (Date.now() - leaning.since >= STEADY_MS) break;
  }

  const said = messages.length ? ` The page said: "${messages[0]}"` : '';
  // An error left over from an earlier try says nothing if the page may still be sending.
  const isRefused = refused || errors.some((error) => !isSending || !oldErrors.includes(error));
  switch (leaning?.status ?? (isRefused ? 'rejected' : 'unclear')) {
    case 'needs_applicant':
      return { status: 'needs_applicant', message: 'The site is checking that a person is there. Ask the Applicant to deal with it in the tab, then submit again.' };
    case 'code_needed':
      return CODE_NEEDED;
    case 'rejected':
      return { status: 'rejected', message: `The site didn't accept the application, so nothing was sent. Fix what the form shows now, go through any pages that follow, then submit again.${said}` };
    case 'another_page':
      return { status: 'another_page', message: "That wasn't the last page. Fill in this one and carry on." };
    default:
      return { status: 'unclear', message: `Form pressed "${button.label}", but the site didn't say whether it worked. Form won't press it again. Ask the Applicant to check the tab.${said}` };
  }
}

const ALREADY_SENT = "This tab's application was already submitted, so Form didn't send anything now. Open another job with open_application.";

const CODE_NEEDED = {
  status: 'code_needed',
  message: "Not sent yet: the site emailed the Applicant a code. Find it in their email, put it in with enter_code, then call submit_application again.",
};

/** Which document a tab shows. Every page that loads is a new one. @param {number} tab */
const documentIn = async (tab) => (await chrome.webNavigation.getFrame({ tabId: tab, frameId: 0 }).catch(() => null))?.documentId;

/** @param {number} tab @param {boolean} maySubmit @param {boolean} [notSent] the Applicant checked, and the employer doesn't have it @param {boolean | string} [noticeAccepted] the Applicant agreed to the notice beside the button, or to these words @param {boolean} [isRetry] @returns {Promise<any>} */
async function submit(tab, maySubmit, notSent = false, noticeAccepted = false, isRetry = false) {
  // Whatever happens, the Applicant may need this tab, and Chrome empties forms it unloads.
  const now = await requireTab(tab);
  const lost = isEmptied(now) ? await withoutPage(tab) : undefined;
  if (lost?.submitted) return { status: 'submitted', evidence: lost.evidence, message: ALREADY_SENT, form: lost };
  if (lost) return { status: 'unclear', message: lost.message, form: lost };
  checkPage(now);
  await keepLoaded(tab);
  let asked = await documentIn(tab);
  let form = await readForm(tab);
  let record = await recordOf(tab);
  if (record.sent === 'checking') {
    // Passing the check may already have sent the application, so give that time to show.
    const result = await watchResult(tab, { kind: 'submit', label: 'Submit' }, await look(tab), record, AFTER_CHECK_MS);
    if (result.status === 'submitted' || result.status === 'needs_applicant') return finish(tab, result);
    asked = await documentIn(tab);
    form = await readForm(tab);
    record = await recordOf(tab);
  }
  if (record.sent === 'submitted') {
    return { status: 'submitted', evidence: record.evidence, message: ALREADY_SENT, form };
  }
  // The site asking for its code means it hasn't taken the application, even if the box came late. That's believed once.
  const hasCode = Boolean(form.login?.some((/** @type {any} */ item) => item.kind === 'code'));
  if (hasCode && (await look(tab)).some((frame) => frame.wantsCode.length)) return finish(tab, CODE_NEEDED);
  if (notSent && record.sent === 'unclear') record = await updateRecord(tab, { sent: undefined });
  if (record.sent && record.sent !== 'checking' && !(record.sent === 'unclear' && hasCode && !record.codeSent)) {
    return { status: 'unclear', message: "Form already pressed submit in this tab and couldn't tell whether it worked, so it won't press again. Ask the Applicant to check the tab.", form };
  }

  const button = await submitButton(tab, form.buttons);
  if (button?.disabled && !isRetry) {
    // Pages often turn the button on a moment after the last answer.
    await wait(SMALL_CHANGE_MS);
    return submit(tab, maySubmit, notSent, noticeAccepted, true);
  }
  if (!button && record.sent === 'checking') {
    return finish(tab, { status: 'unclear', message: "The site didn't say whether it took the application after its check. Form won't submit it again. Ask the Applicant to look at the tab." });
  }
  if (!button) {
    const next = form.buttons.find((/** @type {any} */ candidate) => candidate.kind === 'next' || candidate.kind === 'start');
    const verify = form.buttons.find(verifiesCode);
    if (verify) throw new FormError('no_submit_button', `This isn't the last page. The site wants its emailed code first: put it in with enter_code, press "${verify.label}" with press_button if it's still there${next ? `, then press "${next.label}"` : ''}.`);
    throw new FormError('no_submit_button', next ? `This isn't the last page. Press "${next.label}" with press_button first.` : "Form can't find a submit button on this page. Read the form again, or ask the Applicant to look at the tab.");
  }

  const { frame, local } = /** @type {{frame: number, local: string}} */ (splitId(button.id));
  const problems = (await callPage(tab, 'problems', [local], frame))[0]?.result ?? [];
  // This comes before anything is recorded or pressed, and before the Applicant is told it's ready.
  const { filled = [] } = record;
  const emptied = tellEmptied(filled, form);
  if (problems.length || emptied) {
    const list = [...problems.map((/** @type {any} */ { label, message }) => `${label}: ${message}`), ...(emptied ? [emptied] : [])].join(' ');
    return { status: 'rejected', message: `Form didn't press submit because the application isn't finished. ${list}`, form: withErrors(form, frame, problems) };
  }

  // Some sites need an answer they never mark as required, and only show it by keeping the button off.
  const isEmpty = (/** @type {any} */ value) => value === '' || value === null || (Array.isArray(value) && !value.length);
  const empty = [...form.fields.filter((/** @type {any} */ { value }) => isEmpty(value)), ...(form.uploads ?? []).filter((/** @type {any} */ { file }) => !file)].map(({ label }) => `"${label.slice(0, 200)}"`);
  const hint = empty.length ? ` Still empty: ${empty.join('; ')}. The site may need one of these without marking it as required.` : '';
  const turnedOff = { status: 'rejected', message: `The page has turned "${button.label}" off. Fill in or fix what it still needs, then submit again.${hint}`, form };
  if (button.disabled) return turnedOff;

  const ready = { status: 'ready_to_submit', message: button.mayBeLast
    ? `Auto-submit is off, and "${button.label}" may send the application, so Form left it. Ask the Applicant to check the page and press it themselves. If another page follows, read the form and carry on.`
    : 'Auto-submit is off, so the application is filled in and waiting in its tab. Ask the Applicant to check it and submit it.', form };
  const leaveReady = async () => {
    await updateRecord(tab, { ready: true });
    return ready;
  };
  if (!maySubmit) return leaveReady();
  if (button.implicitConsent && !accepts(noticeAccepted, button)) return { status: 'needs_applicant', message: noticeNeeded(button, 'submit_application'), notice: button.description, form };

  if (form.checks?.some((/** @type {any} */ check) => !check.solved)) {
    return { status: 'needs_applicant', message: "The site is checking that a person is there, so Form didn't press submit. Ask the Applicant to deal with it in the tab, then submit again.", form };
  }
  // The Applicant may have turned Auto-submit off while this was waiting its turn.
  if (!(await askHost('settings.read')).autoSubmit) return leaveReady();

  const before = await look(tab);
  const changed = new FormError('page_changed', 'The page changed before Form could submit, so nothing was sent. Read the form again, then retry.');
  // Without knowing how the page looked, an old error could pass for a new one.
  if (!before.length) throw changed;
  // The page can leave by itself while Form reads it. Nobody has filled in the one that came instead.
  if ((await documentIn(tab)) !== asked) throw changed;
  const cleared = tellEmptied(filled, form, before);
  if (cleared) return { status: 'rejected', message: cleared, form: await readForm(tab) };
  await updateRecord(tab, { sent: 'pressing', pressedAt: Date.now(), ...progressOf(before), ...(hasCode ? { codeSent: true } : {}) });
  const outcome = await press(tab, button, true, noticeAccepted, filled);
  if (outcome !== 'pressed') {
    await updateRecord(tab, { sent: record.sent, pressedAt: record.pressedAt, refusals: record.refusals, step: record.step, codeSent: record.codeSent });
    const message = heldMessage(outcome);
    if (message) return { status: 'rejected', message, form: await readForm(tab) };
    if (outcome === 'disabled') return turnedOff;
    throw changed;
  }
  return finish(tab, await watchResult(tab, button, before, record));
}

/** @type {Record<string, 'submitted' | 'unclear' | 'checking'>} */
const SENT_AFTER = { submitted: 'submitted', unclear: 'unclear', needs_applicant: 'checking' };

/** Remembers how a submission ended and adds the page as it is now. @param {number} tab @param {{status: string, message?: string, evidence?: string}} result */
async function finish(tab, result) {
  // Only a press can lead the site to ask for a code to send the application with.
  const codeAsked = result.status === 'code_needed' && Boolean((await recordOf(tab)).sent);
  await updateRecord(tab, { sent: SENT_AFTER[result.status], evidence: result.evidence, ...(codeAsked && { codeAsked }) });
  if (result.status === 'submitted') await clearHandoff(tab);
  const form = (await ifAnswered(() => readForm(tab), 15_000)) ?? null;
  // The confirmation can arrive just after Form stopped waiting for it.
  if (form?.submitted) return { status: 'submitted', evidence: form.evidence, form };
  // So can the reason it was refused.
  if (result.status === 'unclear' && form && !(await recordOf(tab)).sent) {
    return { status: 'rejected', message: "The site didn't accept the application, so nothing was sent. Fix what the form shows now, go through any pages that follow, then submit again.", form };
  }
  return { ...result, form };
}

/** @type {import('./index.js').Commands} */
export const submitCommands = {
  'form.press': ({ tab, button, noticeAccepted }) => inTab(tab, async () => {
    await requireTab(tab);
    return pressButton(tab, button, noticeAccepted);
  }),

  /** The host found the employer's confirmation in the Applicant's email. The site itself never said. */
  'internal.submission.confirm': ({ tab, evidence }) => inTab(tab, async () => {
    const { sent } = await recordOf(tab);
    if (!sent || sent === 'submitted') return { confirmed: sent === 'submitted' };
    await updateRecord(tab, { sent: 'submitted', evidence });
    await clearHandoff(tab);
    return { confirmed: true };
  }),

  // The Bot can't reach this. The host sends it, after reading Auto-submit itself.
  'internal.submit': ({ tab, maySubmit, notSent, noticeAccepted }) => inTab(tab, async () => {
    const answer = await submit(tab, maySubmit === true, notSent === true, noticeAccepted);
    // The code box may have appeared long after an earlier press.
    if (answer.status === 'code_needed') return { ...answer, codeRequestedAt: (await recordOf(tab)).pressedAt ?? null };
    return answer;
  }),
};
