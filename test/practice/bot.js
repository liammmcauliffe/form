/**
 * A stand-in for ChatGPT that follows the Form Skill. It decides answers from a short
 * list of rules, so it proves that Form's commands add up to a whole run. It says
 * nothing about how good ChatGPT's own judgement is.
 */

/** Saved Facts and résumé facts, matched to questions by meaning. The first match wins. @type {[RegExp, string | string[]][]} */
const MEANING = [
  [/first name/i, 'first_name'],
  [/last name/i, 'last_name'],
  [/preferred name/i, 'preferred_name'],
  [/^(full|legal|your)? ?name$/i, ['first_name', 'last_name']],
  [/newsletter|keep my details/i, ''],
  [/email/i, 'email'],
  [/phone|mobile/i, 'phone'],
  [/^(town|location|current location|where do you plan)/i, 'city'],
  [/^country$/i, 'country'],
  [/state or province/i, 'state_region'],
  [/linkedin/i, 'linkedin'],
  [/github/i, 'github'],
  [/website|own page/i, 'portfolio'],
  [/sponsor/i, 'sponsorship_future'],
  [/authorized to work/i, 'work_authorization'],
  [/clearance|vetted/i, 'security_clearance'],
  [/hear about/i, 'heard_about'],
  [/when could you start|when can you start/i, 'start_date'],
  [/commute/i, 'commute_london'],
  [/offices/i, 'offices'],
  [/language skill/i, 'spoken_languages'],
  [/languages do you use/i, 'code_languages'],
  [/tools/i, 'tools'],
  [/university/i, 'university'],
  [/why/i, 'motivation'],
];

/** How a general answer reads as one of the choices a question offers. @type {Record<string, (value: string) => string | string[] | boolean>} */
const AS_CHOICE = {
  work_authorization: (value) => (/united states/i.test(value) ? 'Yes' : 'No'),
  offices: (value) => value.split(', '),
  spoken_languages: (value) => value.split(', '),
  code_languages: (value) => value.split(', '),
  tools: (value) => value.split(', '),
};

const RETRIES = 3;

/**
 * @param {{
 *   call: (name: string, args?: any) => Promise<any>,
 *   message: (text: {employer: string, job: string, reason: string, question?: string}) => void,
 *   readInbox: (employer: string) => string,
 * }} world what ChatGPT has: Form's commands, a chat with the Applicant, and their inbox
 */
export function startBot({ call, message, readInbox }) {
  /** The Application Log. @type {Map<string, {outcome: string, note?: string}>} */
  const log = new Map();
  /** Questions the Applicant has been asked, by the fact they're about. @type {Map<string, string>} */
  const asked = new Map();
  /** Which fact each Handoff waits for. @type {Map<string, string>} */
  const waitingFor = new Map();
  /** @type {Map<string, any>} */
  const jobs = new Map();
  /** The tab each job is open in. @type {Map<string, number>} */
  const tabs = new Map();

  const facts = async () => new Map((await call('get_memory')).facts.map((/** @type {any} */ { key, value }) => [key, value]));

  const isBlank = (/** @type {any} */ value) => value === undefined || value === null || value === '' || value === false || (Array.isArray(value) && !value.length);

  /** @param {any} field @param {Map<string, string>} known @returns {{value?: any, missing?: string}} */
  const answerFor = (field, known) => {
    if (field.type === 'checkbox' && field.required && /agree|terms|privacy/i.test(field.label)) return { value: true };
    const rule = MEANING.find(([wording]) => wording.test(field.label));
    if (!rule || !rule[1]) return {};
    const keys = [rule[1]].flat();
    if (keys.some((key) => !known.has(key))) return { missing: keys.find((key) => !known.has(key)) };
    const value = keys.map((key) => known.get(key)).join(' ');
    return { value: AS_CHOICE[keys[0]]?.(value) ?? value };
  };

  /** @param {any} job @param {number} tab @param {'captcha' | 'question' | 'other'} reason @param {any} [details] */
  async function setAside(job, tab, reason, { question, key, note = 'Look at this page' } = {}) {
    const { id } = await call('set_aside', { tab, reason, note, question, employer: job.employer, job: job.title });
    if (reason === 'question' && !key) throw new Error(`No rule covers "${question}"`);
    if (key) waitingFor.set(id, key);
    if (!key || !asked.has(key)) message({ employer: job.employer, job: job.title, reason, question });
    if (key && !asked.has(key)) asked.set(key, question);
    log.set(job.title, { outcome: 'waiting on applicant', note: `${reason}: ${note}` });
  }

  /** Fills in everything the Bot knows. Returns the form, and what it had to give up on. @param {any} form */
  async function fill(form) {
    const known = await facts();
    const tried = new Set();
    for (;;) {
      const answers = form.fields
        .filter((/** @type {any} */ field) => !tried.has(field.id) && isBlank(field.value))
        .flatMap((/** @type {any} */ field) => {
          const { value } = answerFor(field, known);
          tried.add(field.id);
          return value === undefined ? [] : [{ field: field.id, value }];
        });
      if (!answers.length) break;
      const filled = await call('fill_form', { tab: form.tab, answers });
      form = filled.form;
      for (const { field, status, options = [] } of filled.results) {
        if (status === 'filled') continue;
        const asking = form.fields.find((/** @type {any} */ item) => item.id === field);
        if (!asking) continue;
        const wanted = String(answers.find((/** @type {any} */ answer) => answer.field === field).value);
        const isLong = asking.type === 'search' || asking.optionsTotal;
        const search = async (/** @type {string} */ query) => (await call('search_options', { tab: form.tab, field, query })).options;
        const offered = isLong ? await search(wanted) : options.length ? options : asking.options ?? [];
        const choice = offered.find((/** @type {string} */ option) => option.startsWith(wanted))
          ?? (isLong && asking.type !== 'search' ? await search('Other') : offered).find((/** @type {string} */ option) => /^other/i.test(option));
        if (choice) form = (await call('fill_form', { tab: form.tab, answers: [{ field, value: choice }] })).form;
      }
    }
    for (const upload of form.uploads ?? []) {
      if (!upload.file && /resume|résumé|cv/i.test(upload.label)) {
        const { status, form: after } = await call('attach_resume', { tab: form.tab, field: upload.id });
        if (status !== 'attached') throw new Error(`The résumé was ${status}`);
        form = after;
      }
    }
    const stuck = form.fields.find((/** @type {any} */ field) => field.required && isBlank(field.value));
    return { form, stuck, key: stuck && answerFor(stuck, known).missing };
  }

  /** @param {any} job @param {any} form */
  async function signIn(job, form) {
    for (let step = 0; step < 4 && form.login?.length; step++) {
      const [login] = form.login;
      if (login.kind === 'code') {
        form = (await call('enter_code', { tab: form.tab, code: readInbox(job.employer) })).form;
        continue;
      }
      const result = await call('sign_in', { tab: form.tab, mode: login.saved ? 'existing' : 'create' });
      form = result.form;
      if (result.status === 'fields_needed') form = (await fill(form)).form;
      else if (!['signed_in', 'code_needed'].includes(result.status)) throw new Error(`Signing in: ${JSON.stringify(result)}`);
    }
    return form;
  }

  /** A page that breaks is logged, and the run carries on. @param {any} job @param {() => Promise<any>} open */
  async function finish(job, open) {
    try {
      await complete(job, await open());
    } catch (/** @type {any} */ error) {
      log.set(job.title, { outcome: 'failed', note: error.stack });
    }
  }

  /** Takes one Application as far as it can go. @param {any} job @param {any} form */
  async function complete(job, form) {
    form = await signIn(job, form);
    tabs.set(job.title, form.tab);
    for (let tries = 0; tries < RETRIES + 5; tries++) {
      const filled = await fill(form);
      form = filled.form;
      if (filled.stuck) return setAside(job, form.tab, 'question', { question: filled.stuck.label, key: filled.key, note: 'Answer a question' });
      if (form.checks.some((/** @type {any} */ check) => !check.solved)) return setAside(job, form.tab, 'captcha', { note: 'Solve the CAPTCHA' });

      const next = form.buttons.find((/** @type {any} */ button) => button.kind === 'next' || button.kind === 'start');
      if (next && !form.buttons.some((/** @type {any} */ button) => button.kind === 'submit')) {
        form = (await call('press_button', { tab: form.tab, button: next.id })).form;
        continue;
      }
      const result = await call('submit_application', { tab: form.tab });
      form = result.form;
      if (result.status === 'submitted') return void log.set(job.title, { outcome: 'submitted' });
      if (result.status === 'ready_to_submit') return void log.set(job.title, { outcome: 'ready to submit' });
      if (result.status === 'needs_applicant') return setAside(job, form.tab, 'captcha', { note: 'Solve the CAPTCHA' });
      if (result.status === 'unclear') return setAside(job, form.tab, 'other', { note: result.message });
      if (result.status === 'rejected') {
        const phone = form.fields.find((/** @type {any} */ field) => field.error && /phone/i.test(field.label));
        if (!phone) throw new Error(`${job.title} was rejected: ${result.message}`);
        const number = (await facts()).get('phone').replace(/\D/g, '');
        await call('fill_form', { tab: form.tab, answers: [{ field: phone.id, value: `+1${number}` }] });
        form = await call('read_form', { tab: form.tab });
      }
    }
    log.set(job.title, { outcome: 'failed', note: 'Too many tries' });
  }

  return {
    log,
    tabs,

    /** @param {any} job */
    async apply(job) {
      if (log.has(job.title)) return;
      log.set(job.title, { outcome: 'started' });
      jobs.set(job.title, job);
      await finish(job, () => call('open_application', { url: job.url }));
    },

    /** The Applicant replied in chat. @param {string} question @param {string} value */
    async hear(question, value) {
      const [key] = [...asked].find(([, wording]) => wording === question) ?? [];
      if (!key) throw new Error(`Nobody asked "${question}"`);
      await call('save_fact', { key, question, value, source: 'applicant' });
    },

    /** Finishes every Handoff that's ready. */
    async catchUp() {
      const known = await facts();
      for (const handoff of (await call('list_handoffs')).handoffs) {
        const key = waitingFor.get(handoff.id);
        if (handoff.reason === 'captcha' ? handoff.captcha_solved !== true : !key || !known.has(key)) continue;
        const { id } = handoff;
        await finish(jobs.get(handoff.job), () => (handoff.tab_open
          ? call('read_form', { tab: handoff.tab })
          : call('open_application', { url: handoff.url })));
        if (log.get(handoff.job)?.outcome !== 'waiting on applicant') await call('finish_handoff', { id });
      }
    },
  };
}
