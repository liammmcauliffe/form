/**
 * Lets the rest of Form work with Extension 0.9.0, which the Chrome Web Store can go on serving
 * after the host has moved on. What that Extension doesn't keep about a tab is kept here, for as
 * long as the host runs, and what it can't do is answered in a way the Bot can act on.
 */
import { FormError } from '../../extension/shared/peer.js';
import { listHandoffs, removeHandoff } from '../store/handoffs.js';

/** @typedef {(method: string, params?: any) => Promise<any>} Ask */
/**
 * @typedef {{
 *   jobUrl?: string, openedAt?: number, pressedAt?: number, addresses: string[], evidence?: string,
 * }} TabRecord `evidence` is the employer's emailed confirmation, which the Extension can't record
 */

/** Whether the connected Extension is the older one. */
let older = false;
export const isOlderExtension = () => older;

/**
 * Finds out from the answer to `host.ready`. Probe for a missing command only when the version is absent.
 * @param {any} ready @param {Ask} ask
 */
export async function meetExtension(ready, ask) {
  older = false;
  if (ready?.version) {
    older = ready.version === '0.9.0';
    return older;
  }
  // Tab -1 is never open, so a newer Extension refuses this without doing anything.
  older = await ask('internal.report.copy', { tab: -1 }).then(() => false, (error) => error?.code === 'unknown_method');
  return older;
}

const NOTICE = / with noticeAccepted: true\. The notice: "([^]*)"$/;
/** @param {any} reply */
const noticeIn = (reply) => (reply?.status === 'needs_applicant' ? NOTICE.exec(reply.message ?? '')?.[1] : undefined);

const OLDER = 'The Form extension in Chrome is an older version, and Chrome updates Store copies automatically.';

/** What the Applicant does about a Handoff in 0.9.0, which has a list in the toolbar and nothing more. @param {any} handoff */
function howToHelp({ reason, sendWhenSolved }) {
  const saved = 'Saved. Tell the Applicant what you need, then carry on with the next job.';
  if (reason === 'captcha') {
    return `${saved} ${OLDER} It has no side panel or phone link. Ask them to click Form in Chrome's toolbar, choose this job, solve the CAPTCHA in its tab and tell you straight away, because it can expire in about two minutes.${sendWhenSolved ? ' Form will not submit it by itself: once it is solved, call read_form and then submit_application.' : ''}`;
  }
  if (reason === 'question' || reason === 'agreement') {
    return `${saved} ${OLDER} They can only answer in this chat, so ask here. Don't call wait_for_applicant for it.`;
  }
  return saved;
}

/** Wraps the way to an older Extension. @param {Ask} ask @returns {Ask} */
export function adaptOlderExtension(ask) {
  /** @type {Map<number, TabRecord>} */
  const tabs = new Map();
  /** @param {number} tab */
  const recordOf = (tab) => {
    let record = tabs.get(tab);
    if (!record) tabs.set(tab, (record = { addresses: [] }));
    return record;
  };
  /** @param {number} tab */
  const listed = async (tab) => (await ask('tabs.list')).tabs.find((/** @type {any} */ item) => item.tab === tab);

  /** Adds what a newer Extension would have said about the tab. @param {any} form @param {number} [from] */
  const complete = (form, from) => {
    if (!form || typeof form !== 'object') return form;
    const tab = form.tab ?? from;
    if (tab === undefined) return form;
    const source = from === undefined ? undefined : tabs.get(from);
    if (source && tab !== from && !tabs.get(tab)?.jobUrl) tabs.set(tab, { jobUrl: source.jobUrl, openedAt: source.openedAt, addresses: [] });
    const record = recordOf(tab);
    if (form.url && !record.addresses.includes(form.url)) record.addresses = [...record.addresses, form.url].slice(-10);
    return {
      ...form,
      ...(record.jobUrl && { jobUrl: record.jobUrl }),
      ...(record.evidence && { submitted: true, evidence: record.evidence }),
    };
  };
  /** @param {any} reply @param {number} tab */
  const completeReply = (reply, tab) => {
    if (!reply || typeof reply !== 'object') return reply;
    const notice = noticeIn(reply);
    return { ...reply, ...(notice && { notice }), ...(reply.form && { form: complete(reply.form, tab) }) };
  };

  /**
   * The older Extension takes only yes or no. An earlier Yes for certain words is given only if
   * the button still shows those words. @param {string} method @param {any} params
   */
  const press = async (method, params) => {
    if (typeof params.noticeAccepted !== 'string') return ask(method, params);
    const first = await ask(method, { ...params, noticeAccepted: false });
    return noticeIn(first) === params.noticeAccepted ? ask(method, { ...params, noticeAccepted: true }) : first;
  };

  /** @type {Record<string, (params: any) => Promise<any>>} */
  const commands = {
    'extension.ping': async (params) => ({ ...(await ask('extension.ping', params)), older: true }),

    async 'application.open'(params) {
      const openedAt = Date.now();
      const form = await ask('application.open', params);
      tabs.set(form.tab, { jobUrl: params.url, openedAt, addresses: [] });
      return complete(form);
    },
    'form.read': async ({ tab }) => complete(await ask('form.read', { tab }), tab),
    'form.fill': async ({ tab, answers }) => completeReply(await ask('form.fill', { tab, answers }), tab),
    'internal.file.attach': async (params) => completeReply(await ask('internal.file.attach', params), params.tab),
    'form.press': async (params) => completeReply(await press('form.press', params), params.tab),

    async 'internal.submit'(params) {
      const { tab } = params;
      const record = recordOf(tab);
      if (record.evidence) {
        return {
          status: 'submitted', evidence: record.evidence,
          message: "This tab's application was already submitted, so Form didn't send anything now. Open another job with open_application.",
          form: complete(await ask('form.read', { tab }), tab),
        };
      }
      const before = record.pressedAt;
      const again = before !== undefined && !params.notSent && (await listed(tab))?.submission_unclear;
      const started = Date.now();
      const reply = completeReply(await press('internal.submit', params), tab);
      if (!again && !['ready_to_submit', 'rejected'].includes(reply.status) && !reply.notice) record.pressedAt = started;
      // The code may have been sent by an earlier press.
      return reply.status === 'code_needed' ? { ...reply, codeRequestedAt: before ?? started } : reply;
    },

    async 'internal.email.list'(params) {
      const found = await ask('internal.email.list', params);
      const record = tabs.get(params.tab);
      if (!record) return found;
      const unsettled = record.pressedAt && !record.evidence && (await listed(params.tab))?.submission_unclear
        ? { pressedAt: record.pressedAt, addresses: [...new Set([...(record.jobUrl ? [record.jobUrl] : []), ...record.addresses])] }
        : undefined;
      return { ...found, unsettled, askedAt: record.pressedAt ?? record.openedAt };
    },

    async 'internal.email.open'({ waitingTab, ...params }) {
      if (waitingTab !== undefined && !(await listed(waitingTab))) return null;
      return ask('internal.email.open', params);
    },

    async 'internal.submission.confirm'({ tab, evidence }) {
      const record = recordOf(tab);
      record.evidence = evidence;
      try {
        const states = await ask('handoff.states');
        for (const handoff of listHandoffs()) if (handoff.tab === tab && states[handoff.id]?.tab_open) removeHandoff(handoff.id);
        await ask('handoff.refresh');
      } catch {
        // The application went through whether or not the list could be updated.
      }
      return { confirmed: true };
    },

    async 'tabs.list'(params) {
      const reply = await ask('tabs.list', params);
      return {
        ...reply,
        tabs: reply.tabs.map((/** @type {any} */ { submission_unclear, ...item }) =>
          tabs.get(item.tab)?.evidence ? { ...item, submitted: true } : { ...item, ...(submission_unclear && { submission_unclear }) }),
      };
    },

    async 'tabs.close'({ tabs: wanted, submittedJob }) {
      const results = [];
      for (const tab of new Set(/** @type {number[]} */ (wanted))) {
        const record = tabs.get(tab);
        if (submittedJob && (record?.jobUrl !== submittedJob || !(record?.evidence || (await listed(tab))?.submitted))) {
          results.push({ tab, status: 'kept' });
          continue;
        }
        const [result] = (await ask('tabs.close', { tabs: [tab] })).results;
        if (result.status === 'kept' && record?.evidence) {
          results.push({ tab, status: 'kept', message: "The employer's email confirmed this application, but this older Form extension keeps the tab open. Don't apply again. The Applicant can close it." });
          continue;
        }
        if (result.status !== 'kept') tabs.delete(tab);
        results.push(result);
      }
      return { results };
    },

    async 'handoff.set_aside'({ choices: _, sendWhenSolved, ...handoff }) {
      const saved = await ask('handoff.set_aside', handoff);
      return { ...saved, jobUrl: tabs.get(handoff.tab)?.jobUrl, message: howToHelp({ ...handoff, sendWhenSolved }) };
    },

    async 'internal.report.copy'() {
      throw new FormError('older_extension', `${OLDER} It can't save problem reports yet, so nothing was saved. Carry on without one, and don't call save_report again in this run.`);
    },
  };

  return (method, params = {}) => (Object.hasOwn(commands, method) ? commands[method](params) : ask(method, params));
}
