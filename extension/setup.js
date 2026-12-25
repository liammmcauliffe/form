/** Form's setup page: the Applicant's résumé and Saved Facts, saved as they go. */
import { CATALOGUE, DECLINE } from './shared/catalogue.js';
import { ask } from './shared/ask.js';
import { FormError } from './shared/peer.js';

/** @typedef {import('./shared/catalogue.js').CommonFact} CommonFact */

const RETRY_MS = 2000;
const TYPING_PAUSE_MS = 600;
const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const OTHER = 'other:';

/** @template {HTMLElement} [T=HTMLElement] @param {string} selector @param {ParentNode} [within] */
const find = (selector, within = document) => /** @type {T} */ (within.querySelector(selector));

/** @param {string} tag @param {Record<string, any>} [properties] @param {(Node | string)[]} children @returns {any} */
const make = (tag, properties = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
};

// Connection

let connected = false;
let connecting = false;

/** Whether the problem is that Form's connector can't be reached. @param {any} error */
const isOffline = (error) =>
  !(error instanceof FormError) || ['host_not_connected', 'disconnected', 'timeout'].includes(error.code);

/** Loads everything, retrying until the connector answers. */
async function connect() {
  if (connecting) return;
  connecting = true;
  connected = false;
  // Chrome starts the connector with the page, so give it a moment before worrying anyone.
  const warn = setTimeout(() => (find('#offline').hidden = false), 1500);
  for (;;) {
    try {
      await load();
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
  clearTimeout(warn);
  connecting = false;
  connected = true;
  find('#offline').hidden = true;
  find('#sections').toggleAttribute('disabled', false);
  for (const row of rows.values()) if (row.edited) void row.save();
}

async function load() {
  const { facts, resume } = await ask('memory.read');
  const saved = new Map(facts.map((/** @type {any} */ fact) => [fact.key, fact]));
  for (const { key, question } of facts) {
    if (!rows.has(key)) addRow({ key, label: question, question }, find('[data-facts=other]'));
  }
  for (const [key, row] of rows) row.show(saved.get(key)?.value ?? '');
  showResume(resume);
  updateProgress();
}

// Status

/** @param {HTMLElement} state @param {string} text @param {boolean} [problem] */
function showState(state, text, problem = false) {
  state.textContent = text;
  state.classList.toggle('on', Boolean(text));
  state.classList.toggle('problem', problem);
}

/** @param {string} text */
const announce = (text) => (find('#announcer').textContent = text);

// Saved Facts

/** One question, its answer, and whether that answer is saved. */
class Row {
  saved = '';
  edited = false;
  saving = false;
  /** @type {any} */
  timer;

  /** @param {CommonFact | {key: string, label: string, question: string}} fact */
  constructor(fact) {
    this.fact = /** @type {CommonFact} */ (fact);
    const { key, label, optional, choices, custom, hint, example, input, autocomplete } = this.fact;
    const id = `fact-${key}`;
    const isCommon = CATALOGUE.includes(this.fact);

    if (choices) {
      this.select = make('select', { id }, make('option', { value: '', textContent: 'Choose…' }));
      for (const choice of choices) this.select.append(make('option', { value: choice, textContent: choice }));
      if (custom) {
        this.select.append(make('option', { value: OTHER, textContent: 'Something else…' }));
        this.text = make('input', { type: 'text', hidden: true, ariaLabel: `${label}: your own answer` });
      }
    } else {
      this.text = isCommon ? make('input', { id, type: input ?? 'text' }) : make('textarea', { id, rows: 2 });
      if (example) this.text.placeholder = `For example, ${example}`;
      if (autocomplete) this.text.autocomplete = autocomplete;
    }
    this.control = /** @type {HTMLElement} */ (this.select ?? this.text);

    const name = make('label', { htmlFor: id, textContent: label });
    const words = make('div', {}, name);
    if (optional) name.append(make('span', { className: 'optional', textContent: 'Optional' }));
    if (hint) {
      words.append(make('p', { className: 'hint', id: `${id}-hint`, textContent: hint }));
      this.control.setAttribute('aria-describedby', `${id}-hint`);
    }
    this.state = make('span', { className: 'state' });
    this.element = make('div', { className: 'row' }, words, this.state, make('div', { className: 'answer' }, ...[this.select, this.text].filter(Boolean)));

    this.select?.addEventListener('change', () => {
      this.showChoice();
      if (this.select.value === OTHER) this.text.focus();
      this.change(0);
    });
    this.text?.addEventListener('input', () => this.change(TYPING_PAUSE_MS));
    this.text?.addEventListener('change', () => this.change(0));
  }

  get value() {
    const value = this.select && this.select.value !== OTHER ? this.select.value : this.text.value;
    return value.trim();
  }

  set value(value) {
    if (!this.select) {
      this.text.value = value;
      return;
    }
    const isChoice = [...this.select.options].some((option) => option.value === value);
    if (!isChoice && this.text) {
      this.select.value = OTHER;
      this.text.value = value;
    } else {
      // The agent may have saved a fuller answer than the choices here.
      if (!isChoice) this.select.append(make('option', { value, textContent: value }));
      this.select.value = value;
    }
    this.showChoice();
  }

  showChoice() {
    this.select.classList.toggle('empty', !this.select.value);
    if (this.text) this.text.hidden = this.select.value !== OTHER;
  }

  /** Shows what's in Memory, unless the Applicant is in the middle of changing it. @param {string} value */
  show(value) {
    if (this.edited || this.element.contains(document.activeElement)) return;
    this.saved = value;
    if (this.value !== value) this.value = value;
  }

  /** @param {number} pauseMs */
  change(pauseMs) {
    this.edited = this.value !== this.saved;
    if (this.edited) showState(this.state, '');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), pauseMs);
  }

  async save() {
    clearTimeout(this.timer);
    if (this.saving) return;
    this.saving = true;
    try {
      while (this.value !== this.saved) {
        const { value } = this;
        const { key, question } = this.fact;
        await (value ? ask('memory.save', { key, question, value }) : ask('memory.remove', { key }));
        this.saved = value;
        showState(this.state, value ? 'Saved' : 'Removed');
        announce(`${this.fact.label}: ${value ? 'saved' : 'removed'}`);
      }
      this.edited = false;
    } catch (/** @type {any} */ error) {
      this.edited = true;
      if (isOffline(error)) {
        showState(this.state, 'Not saved yet');
        void connect();
      } else {
        showState(this.state, error.message, true);
        announce(error.message);
      }
    } finally {
      this.saving = false;
      updateProgress();
    }
  }
}

/** @type {Map<string, Row>} */
const rows = new Map();

/** @param {CommonFact | {key: string, label: string, question: string}} fact @param {HTMLElement} list */
function addRow(fact, list) {
  const row = new Row(fact);
  if (row.select) row.showChoice();
  rows.set(fact.key, row);
  list.append(row.element);
  /** @type {HTMLElement} */ (list.closest('section')).hidden = false;
}

for (const fact of CATALOGUE) addRow(fact, find(`[data-facts=${fact.section}]`));

find('#decline').addEventListener('click', () => {
  for (const row of rows.values()) {
    if (row.fact.section !== 'demographics' || row.value || !row.fact.choices?.includes(DECLINE)) continue;
    row.value = DECLINE;
    row.change(0);
  }
});

find('#usual').addEventListener('click', () => {
  for (const row of rows.values()) {
    if (!row.fact.usual || row.value) continue;
    row.value = row.fact.usual;
    row.change(0);
  }
});

// Résumé

let hasResume = false;

/** @param {{name: string, size: number, updatedAt: string} | null} resume */
function showResume(resume) {
  hasResume = Boolean(resume);
  if (!resume) return;
  const size = resume.size < 1_000_000 ? `${Math.max(1, Math.round(resume.size / 1000))} KB` : `${(resume.size / 1_000_000).toFixed(1)} MB`;
  const day = new Date(resume.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  find('#resume-name').textContent = resume.name;
  find('#resume-detail').textContent = `${size}, added ${day}`;
  find('#resume-choose').textContent = 'Replace…';
}

/** @param {File} file @returns {Promise<string>} */
const asBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new FormError('bad_file', "Chrome couldn't read that file. Choose it again."));
    reader.readAsDataURL(file);
  });

/** @param {File | undefined} file */
async function saveResume(file) {
  if (!file) return;
  const state = find('#resume-state');
  try {
    if (file.size > MAX_RESUME_BYTES) throw new FormError('file_too_large', 'That file is over 10 MB. Choose a smaller one.');
    showState(state, 'Saving…');
    showResume(await ask('resume.save', { name: file.name, data: await asBase64(file) }));
    showState(state, 'Saved');
    announce('Résumé saved');
  } catch (/** @type {any} */ error) {
    const offline = isOffline(error);
    showState(state, offline ? "Your résumé wasn't saved. Choose it again once Form is connected." : error.message, true);
    announce(state.textContent ?? '');
    if (offline) void connect();
  }
  updateProgress();
}

const picker = /** @type {HTMLInputElement} */ (find('#resume-file'));
find('#resume-choose').addEventListener('click', () => picker.click());
picker.addEventListener('change', () => {
  void saveResume(picker.files?.[0]);
  picker.value = '';
});

const resumeRow = find('#resume');
// A file dropped anywhere else would replace this page with the file.
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => event.preventDefault());
resumeRow.addEventListener('dragover', () => resumeRow.classList.add('dropping'));
resumeRow.addEventListener('dragleave', () => resumeRow.classList.remove('dropping'));
resumeRow.addEventListener('drop', (event) => {
  resumeRow.classList.remove('dropping');
  if (connected) void saveResume(event.dataTransfer?.files[0]);
});

// Progress

/** Everything setup still needs, in page order. @returns {HTMLElement[]} */
function stillNeeded() {
  const unanswered = [...rows.values()].filter((row) => !row.saved && !row.fact.optional && CATALOGUE.includes(row.fact));
  return [...(hasResume ? [] : [find('#resume-choose')]), ...unanswered.map((row) => row.control)];
}

function updateProgress() {
  const needed = stillNeeded();
  const answers = needed.length - (hasResume ? 0 : 1);
  const left = [...(hasResume ? [] : ['your résumé']), ...(answers ? [`${answers} ${answers === 1 ? 'answer' : 'answers'}`] : [])];
  find('#progress').textContent = left.length ? `Still needed: ${left.join(' and ')}` : 'You’re all set. Come back any time to change an answer.';
  find('#next').hidden = !needed.length;

  find('#resume-left').textContent = hasResume ? '' : 'Needed';
  for (const list of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-facts]'))) {
    const count = needed.filter((control) => list.contains(control)).length;
    const label = list.closest('section')?.querySelector('.left');
    if (label) label.textContent = count ? `${count} left` : '';
  }
  find('#usual').hidden = ![...rows.values()].some((row) => row.fact.usual && !row.value);
  find('#decline').hidden = ![...rows.values()].some((row) => row.fact.section === 'demographics' && !row.value);
}

find('#next').addEventListener('click', () => {
  const [next] = stillNeeded();
  next?.scrollIntoView({ block: 'center' });
  next?.focus();
});

// The agent may save answers while this page is in the background.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    for (const row of rows.values()) if (row.edited) void row.save();
  } else if (connected) {
    load().catch(() => connect());
  }
});

void connect();
