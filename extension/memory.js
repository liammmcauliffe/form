/** Form's memory page: the Applicant's résumé, other documents and Saved Facts, which they can read, change and remove. */
import { make } from './live/cards.js';
import { drawBrain } from './brain.js';
import { CATALOGUE, looksSensitive } from './shared/catalogue.js';
import { ask } from './shared/ask.js';
import { DOCUMENT_KINDS } from './shared/documents.js';
import { needsInstall, showInstall } from './shared/install.js';
import { FormError } from './shared/peer.js';

/** @typedef {import('./shared/catalogue.js').CommonFact} CommonFact */

const RETRY_MS = 2000;
const TYPING_PAUSE_MS = 600;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const OTHER = 'other:';

/** @template {HTMLElement} [T=HTMLElement] @param {string} selector @param {ParentNode} [within] */
const find = (selector, within = document) => /** @type {T} */ (within.querySelector(selector));

// Connection

let connected = false;
let connecting = false;

/** Whether the problem is that Form's connector can't be reached. @param {any} error */
const isOffline = (error) =>
  !(error instanceof FormError) || needsInstall(error) || ['host_not_connected', 'disconnected', 'timeout'].includes(error.code);

/** Loads everything, retrying until the connector answers. */
async function connect() {
  if (connecting) return;
  connecting = true;
  connected = false;
  // Chrome starts the connector with the page, so give it a moment before worrying anyone.
  /** @type {any} */
  let problem;
  let isLate = false;
  const show = () => {
    if (!isLate) return;
    showInstall(problem);
    find('#offline').hidden = needsInstall(problem);
  };
  const warn = setTimeout(() => {
    isLate = true;
    show();
  }, 1500);
  for (;;) {
    try {
      await load();
      break;
    } catch (error) {
      problem = error;
      show();
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
  clearTimeout(warn);
  connecting = false;
  connected = true;
  find('#offline').hidden = true;
  showInstall();
  arrange();
  find('#sections').toggleAttribute('disabled', false);
  for (const row of rows.values()) if (row.edited) void row.save();
}

async function load() {
  const { facts, resume, documents } = await ask('memory.read');
  const saved = new Map(facts.map((/** @type {any} */ fact) => [fact.key, fact]));
  for (const { key, question } of facts) {
    if (!rows.has(key)) addRow({ key, label: question, question }, find('[data-facts=other]'));
  }
  for (const [key, row] of rows) row.show(saved.get(key)?.value ?? '');
  showResume(resume);
  showDocuments(documents);
  arrange();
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
  /** Whether the Applicant is in the middle of this one, so it stays even with no answer. */
  opened = false;
  saving = false;
  /** @type {any} */
  timer;

  /** @param {CommonFact | {key: string, label: string, question: string}} fact */
  constructor(fact) {
    this.fact = /** @type {CommonFact} */ (fact);
    const { key, label, choices, custom, hint, example, input, autocomplete } = this.fact;
    const id = `fact-${key}`;
    const isCommon = CATALOGUE.includes(this.fact);
    const isShort = isCommon && Boolean(input || autocomplete);

    if (choices) {
      this.select = make('select', { id }, make('option', { value: '', textContent: 'Choose…' }));
      for (const choice of choices) this.select.append(make('option', { value: choice, textContent: choice }));
      if (custom) {
        this.select.append(make('option', { value: OTHER, textContent: 'Something else…' }));
        this.text = make('input', { type: 'text', hidden: true, ariaLabel: `${label}: your own answer` });
      }
    } else {
      this.text = isShort ? make('input', { id, type: input ?? 'text' }) : make('textarea', { id, rows: 1 });
      if (example) this.text.placeholder = `For example, ${example}`;
      if (autocomplete) this.text.autocomplete = autocomplete;
    }
    this.control = /** @type {HTMLElement} */ (this.select ?? this.text);

    const name = make('label', { htmlFor: id, textContent: label });
    const words = make('div', {}, name);
    if (hint) {
      words.append(make('p', { className: 'hint', id: `${id}-hint`, textContent: hint }));
      this.control.setAttribute('aria-describedby', `${id}-hint`);
    }
    this.state = make('span', { className: 'state' });
    this.forget = make('button', { type: 'button', className: 'forget', textContent: 'Forget' });
    this.forget.setAttribute('aria-label', `Forget: ${label}`);
    this.element = make('div', { className: 'row' }, words, make('div', { className: 'answer' }, ...[this.select, this.text].filter(Boolean)), this.state, make('div', { className: 'end' }, this.forget));

    this.select?.addEventListener('change', () => {
      this.showChoice();
      if (this.select.value === OTHER) this.text.focus();
      this.change(0);
    });
    this.text?.addEventListener('input', () => this.change(TYPING_PAUSE_MS));
    this.text?.addEventListener('change', () => this.change(0));
    // The answers to common questions are one line long.
    if (isCommon) this.text?.addEventListener('keydown', (/** @type {KeyboardEvent} */ event) => event.key === 'Enter' && !event.isComposing && this.text.blur());
    this.forget.addEventListener('click', () => forget(this));
    this.element.addEventListener('pointerenter', () => brain.light({ key }));
    this.element.addEventListener('pointerleave', () => brain.light({}));
    this.element.addEventListener('focusin', () => {
      this.opened = true;
      brain.light({ key });
    });
    this.element.addEventListener('focusout', (/** @type {FocusEvent} */ event) => {
      brain.light({});
      if (this.element.contains(/** @type {Node | null} */ (event.relatedTarget))) return;
      this.opened = false;
      arrange();
    });
  }

  /** Whether there's something to show here. Questions without an answer are listed together instead. */
  get isKnown() {
    return Boolean(this.saved || this.value || this.edited || this.opened);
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
        showState(this.state, value ? 'Saved' : '');
        announce(`${this.fact.label}: ${value ? 'saved' : 'forgotten'}`);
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
      arrange();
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
  row.element.dataset.groupName = list.closest('section')?.dataset.group;
  list.append(row.element);
}

for (const fact of CATALOGUE) addRow(fact, find(`[data-facts~=${fact.section}]`));

/** Forgets an answer, with a way back. @param {Row} row */
function forget(row) {
  const { value } = row;
  row.value = '';
  row.opened = false;
  row.change(0);
  find('#forgot span').textContent = `Forgot “${row.fact.label}”`;
  find('#forgot').hidden = false;
  const undo = find('#forgot button');
  undo.onclick = () => {
    find('#forgot').hidden = true;
    row.value = value;
    row.change(0);
    arrange();
    row.control.focus();
  };
  arrange();
  undo.focus();
}
// It goes away once the Applicant moves on.
find('#forgot').addEventListener('focusout', () => setTimeout(() => (find('#forgot').hidden = !find('#forgot').contains(document.activeElement) && document.hasFocus()), 150));

// Résumé and other documents

/** @param {File} file @returns {Promise<string>} */
const asBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new FormError('bad_file', "Chrome couldn't read that file. Choose it again."));
    reader.readAsDataURL(file);
  });

/** @typedef {{name: string, size: number, updatedAt: string}} KeptFile */

/** @param {KeptFile} file */
const about = ({ size, updatedAt }) => {
  const amount = size < 1_000_000 ? `${Math.max(1, Math.round(size / 1000))} KB` : `${(size / 1_000_000).toFixed(1)} MB`;
  return `${amount}, added ${new Date(updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`;
};

/** Sends a file to be saved. @param {string} method @param {File} file */
async function upload(method, file) {
  if (file.size > MAX_FILE_BYTES) throw new FormError('file_too_large', 'That file is over 10 MB. Choose a smaller one.');
  return ask(method, { name: file.name, data: await asBase64(file) });
}

/** Lets the Applicant choose files or drop them on a box. @param {string} id @param {(files: File[]) => Promise<void>} save */
function takeFiles(id, save) {
  const box = find(`#${id}`);
  const picker = /** @type {HTMLInputElement} */ (find(`#${id}-file`));
  find(`#${id}-choose`).addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    if (files.length) void save(files);
  });
  box.addEventListener('dragover', () => box.classList.add('dropping'));
  box.addEventListener('dragleave', () => box.classList.remove('dropping'));
  box.addEventListener('drop', (event) => {
    box.classList.remove('dropping');
    const files = [...(event.dataTransfer?.files ?? [])];
    if (connected && files.length) void save(files);
  });
}

/** Says why something wasn't saved. @param {HTMLElement} state @param {any} error @param {string} offline */
function showProblem(state, error, offline) {
  showState(state, isOffline(error) ? offline : error.message, true);
  announce(state.textContent ?? '');
  if (isOffline(error)) void connect();
}

let hasResume = false;

/** @param {KeptFile | null} file */
function showResume(file) {
  hasResume = Boolean(file);
  if (!file) return;
  find('#resume-name').textContent = file.name;
  find('#resume-detail').textContent = about(file);
  find('#resume-choose').textContent = 'Replace';
}

takeFiles('resume', async ([file]) => {
  const state = find('#resume-state');
  showState(state, 'Saving…');
  try {
    showResume(await upload('resume.save', file));
    showState(state, 'Saved');
    announce('Résumé saved');
  } catch (error) {
    showProblem(state, error, "Your résumé wasn't saved. Choose it again once Form is connected.");
  }
  arrange();
});

/** Each document's row, by its name. @type {Map<string, {item: HTMLElement, detail: HTMLElement, kind: HTMLSelectElement}>} */
const documentRows = new Map();

/** @param {string} name */
function addDocument(name) {
  const detail = make('p', { className: 'hint' });
  const state = make('span', { className: 'state' });
  const kind = make('select', { ariaLabel: `What ${name} is` }, ...DOCUMENT_KINDS.map(({ kind: value, label }) => make('option', { value, textContent: label })));
  const remove = make('button', { type: 'button', className: 'soft', textContent: 'Remove', ariaLabel: `Remove ${name}` });
  const item = make('li', {}, make('div', {}, make('p', { className: 'name', textContent: name }), detail, state), make('div', { className: 'actions' }, make('div', { className: 'kind' }, kind), remove));

  let saved = '';
  kind.addEventListener('focus', () => (saved = kind.value));
  kind.addEventListener('change', async () => {
    try {
      await ask('document.sort', { name, kind: kind.value });
      saved = kind.value;
      showState(state, 'Saved');
      announce(`${name}: saved`);
    } catch (error) {
      if (saved) kind.value = saved;
      showProblem(state, error, "That wasn't saved. Try again once Form is connected.");
    }
  });
  remove.addEventListener('click', async () => {
    try {
      const next = item.nextElementSibling ?? item.previousElementSibling;
      showDocuments(await ask('document.remove', { name }));
      /** @type {HTMLElement} */ (next?.querySelector('button') ?? find('#more-choose')).focus();
      announce(`${name} removed`);
    } catch (error) {
      showProblem(state, error, "It wasn't removed. Try again once Form is connected.");
    }
    arrange();
  });
  const row = { item, detail, kind };
  documentRows.set(name, row);
  return row;
}

/** @param {(KeptFile & {kind: string})[]} documents */
function showDocuments(documents) {
  const names = new Set(documents.map(({ name }) => name));
  for (const [name, { item }] of documentRows) {
    if (names.has(name)) continue;
    item.remove();
    documentRows.delete(name);
  }
  documents.forEach((file, index) => {
    const row = documentRows.get(file.name) ?? addDocument(file.name);
    row.detail.textContent = about(file);
    if (document.activeElement !== row.kind) row.kind.value = file.kind;
    // Moving a row takes the focus out of it, so only new ones are placed.
    if (!row.item.isConnected) find('#documents').insertBefore(row.item, find('#documents').children[index] ?? null);
  });
}

takeFiles('more', async (files) => {
  const state = find('#more-state');
  const problems = [];
  let lost;
  showState(state, 'Saving…');
  for (const file of files) {
    try {
      await upload('document.save', file);
    } catch (/** @type {any} */ error) {
      if (isOffline(error)) {
        lost = error;
        break;
      }
      problems.push(`${file.name}: ${error.message}`);
    }
  }
  try {
    if (lost) throw lost;
    showDocuments((await ask('memory.read')).documents);
    showState(state, problems.join(' ') || 'Saved', problems.length > 0);
    announce(state.textContent ?? '');
  } catch (error) {
    showProblem(state, error, 'Some files may not be saved. Check the list once Form is connected.');
  }
  arrange();
});

// A file dropped anywhere else would replace this page with the file.
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => event.preventDefault());

// The page: what Form knows, what it doesn't yet, and the brain

const brain = drawBrain(/** @type {HTMLCanvasElement} */ (/** @type {unknown} */ (find('#brain'))), (key, group) => {
  const row = key ? rows.get(key) : undefined;
  if (search.value) {
    search.value = '';
    arrange();
  }
  if (row?.element.closest('#unknown')) unanswered.open = true;
  if (row) row.element.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  else find(`[data-group=${group}]`).scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
  if (row) row.control.focus({ preventScroll: true });
});
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const search = /** @type {HTMLInputElement} */ (find('#search'));

let isSorted = false;
const unanswered = /** @type {HTMLDetailsElement} */ (find('#unknown details'));
const list = find('#unknown ul');

// Keep the actual editor here until the list closes. Saving or moving to the
// next question must not rebuild the list or move focus to another section.
const questions = CATALOGUE.map(({ key, label }) => {
  const row = /** @type {Row} */ (rows.get(key));
  const add = make('button', { type: 'button', className: 'add', textContent: label });
  const item = make('li', {}, add);
  const place = document.createComment(key);
  row.element.before(place);
  list.append(item);
  add.addEventListener('click', () => {
    add.hidden = true;
    item.append(row.element);
    row.element.hidden = false;
    row.control.focus({ preventScroll: true });
    row.element.scrollIntoView({ block: 'nearest' });
  });
  return { row, item, add, place };
});

unanswered.addEventListener('toggle', () => {
  if (unanswered.open) return;
  for (const { row, add, place } of questions) {
    if (!add.hidden) continue;
    place.after(row.element);
    add.hidden = false;
  }
  arrange();
});

/** Puts each question where it belongs now: with its answer, or on the list of what Form doesn't know. */
function arrange() {
  const known = [...rows.values()].filter((row) => row.saved);
  if (!known.length) search.value = '';
  const wanted = search.value.trim().toLowerCase();
  const matches = (/** @type {string[]} */ ...texts) => texts.join(' ').toLowerCase().includes(wanted);

  for (const row of rows.values()) {
    if (row.element.parentElement?.tagName === 'LI') continue;
    row.element.hidden = !row.isKnown || !(row.opened || matches(row.fact.label, row.fact.question, row.value));
  }
  for (const section of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-group]'))) {
    section.hidden = !section.querySelector('.row:not([hidden])');
  }

  for (const { row, item, add } of questions) {
    if (add.hidden) {
      item.hidden = row.element.hidden = !row.opened && !matches(row.fact.label, row.fact.question, row.value);
    } else {
      item.hidden = row.isKnown || !matches(row.fact.label, row.fact.question);
    }
  }
  find('#unknown').hidden = !list.querySelector('li:not([hidden])');
  find('[data-jump=unknown]').hidden = questions.every(({ row, add }) => row.isKnown && !add.hidden);
  find('#nothing').hidden = !find('#unknown').hidden || Boolean(document.querySelector('.row:not([hidden])'));
  for (const part of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-file], #settings, #more-settings'))) part.hidden = Boolean(wanted);

  // Someone new has a long list here, and their agent is the easier way through it.
  if (connected && !isSorted) {
    isSorted = true;
    find('#unknown details').toggleAttribute('open', known.length > 0);
  }
  if (wanted) find('#unknown details').toggleAttribute('open', true);

  find('#blank').hidden = !connected || known.length > 0;
  search.hidden = !known.length;
  const count = known.length + (hasResume ? 1 : 0) + documentRows.size;
  find('#count b').textContent = String(count);
  find('#count span').textContent = count === 1 ? 'thing it remembers about you' : 'things it remembers about you';
  brain.show(known.map(({ fact, saved, element }) => ({
    key: fact.key,
    group: /** @type {import('./brain.js').Group} */ (element.dataset.groupName),
    // Anyone could glance at the brain, so personal answers aren't written in it.
    text: fact.sensitive || looksSensitive(`${fact.key} . ${fact.question}`) ? fact.label : saved,
  })));
}
search.addEventListener('input', arrange);

for (const button of document.querySelectorAll('nav button')) {
  button.addEventListener('click', () => {
    if (search.value) {
      search.value = '';
      arrange();
    }
    const section = find('#' + button.getAttribute('data-jump'));
    if (section.id === 'unknown') unanswered.open = true;
    section.focus({ preventScroll: true });
    section.scrollIntoView();
  });
}

find('#repair').addEventListener('click', async () => {
  const message = "Form can’t save my answers. Keep my Memory tab open and preserve unsaved edits. Run Form’s check command from my installed Form folder (./form check or .\\form.cmd check on Windows). Repair the connector with setup if needed. If you can control Chrome, open chrome://extensions and turn Form on if it’s off. Only if it’s missing, run Form’s extension command (./form extension) and follow the steps it prints. Don’t reload the extension or close the tab while edits are pending. If you can’t control Chrome, walk me through that step. Run check again, verify Memory reconnects and pending edits save, then continue Set up Form if needed. Never ask for my password or submit applications.";
  try {
    await navigator.clipboard.writeText(message);
    find('#repair').textContent = 'Copied';
    announce('Copied');
    setTimeout(() => (find('#repair').textContent = 'Copy message for my agent'), 2400);
  } catch {
    window.prompt('Copy this message for your agent', message);
  }
});

find('#copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText('Set up Form');
  find('#copy span').textContent = 'Copied';
  announce('Copied');
  setTimeout(() => (find('#copy span').textContent = 'Copy'), 2400);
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
