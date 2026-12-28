/**
 * One thing at a time: what the Applicant has to answer or solve, with the rest waiting underneath.
 * Form's side panel uses it, and so does the page the private link opens on a phone.
 */

/** @typedef {Pick<import('../../src/store/handoffs.js').Handoff, 'id' | 'reason' | 'note' | 'question' | 'choices' | 'employer' | 'job' | 'check' | 'sendWhenSolved'>} Card */
/**
 * What a place can do with a card. `go` opens its tab, which only works where the agent's browser is.
 * `look` shows its CAPTCHA instead, and returns what stops showing it.
 * @typedef {{
 *   answer: (id: string, answer: string) => Promise<void>,
 *   go?: (id: string) => Promise<void>,
 *   remove?: (id: string) => Promise<void>,
 *   look?: (id: string, holder: HTMLElement) => () => void,
 *   where?: () => string,
 * }} Actions
 */

/** @param {string} tag @param {Record<string, any>} [properties] @param {(Node | string | false | null | undefined)[]} children @returns {any} */
export const make = (tag, properties = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children.filter((child) => child !== false && child !== null && child !== undefined));
  return element;
};

/** @param {Card} card */
const reasonOf = ({ reason, question, note }) =>
  reason === 'captcha' ? 'Solve a CAPTCHA' : reason === 'sign_in' ? 'Press the sign-in button' : (question ?? note);

export class Deck {
  /** @param {HTMLElement} root @param {Actions} actions */
  constructor(root, actions) {
    this.root = root;
    this.actions = actions;
    /** @type {Card[]} */
    this.cards = [];
    /** Put off for now, in the order that happened. @type {string[]} */
    this.later = [];
    /** @type {string | undefined} */
    this.current = undefined;
    this.shown = '';
    this.stopLooking = () => {};
    this.title = make('h1', { tabIndex: -1 });
    this.focus = make('article', { className: 'focus' });
    this.next = make('h2', { className: 'next' }, 'Up next');
    this.list = make('ul', { className: 'list' });
    this.problem = make('p', { className: 'problem', hidden: true });
    this.problem.setAttribute('role', 'alert');
    root.replaceChildren(this.title, this.problem, this.focus, this.next, this.list);
    root.hidden = true;
  }

  /** @param {string} [text] */
  say(text = '') {
    this.problem.textContent = text;
    this.problem.hidden = !text;
  }

  /** @param {Card[]} cards */
  show(cards) {
    this.cards = cards;
    this.later = this.later.filter((id) => cards.some((card) => card.id === id));
    if (!cards.some(({ id }) => id === this.current)) this.current = undefined;
    this.draw();
  }

  draw() {
    const ordered = [...this.cards].sort((a, b) => this.later.indexOf(a.id) - this.later.indexOf(b.id));
    const card = ordered.find(({ id }) => id === this.current) ?? ordered[0];
    const others = ordered.filter((other) => other !== card);
    this.root.hidden = !card;
    // Redrawing only what changed keeps half a typed answer, and the keyboard's place.
    const text = JSON.stringify([card, others.length > 0]);
    const isNew = Boolean(card) && card.id !== this.current;
    const hadFocus = this.focus.contains(document.activeElement);
    this.current = card?.id;
    this.title.textContent = this.cards.length === 1 ? '1 job needs you' : `${this.cards.length} jobs need you`;
    if (text !== this.shown) {
      this.shown = text;
      this.stopLooking();
      this.stopLooking = () => {};
      this.focus.replaceChildren(...(card ? this.face(card, others.length > 0) : []));
      if (isNew && hadFocus) this.title.focus();
    }
    this.next.hidden = this.list.hidden = !others.length;
    const names = JSON.stringify(others);
    if (this.list.dataset.names === names) return;
    this.list.dataset.names = names;
    this.list.replaceChildren(...others.map((other) => {
      const open = make('button', { type: 'button', className: 'open' },
        make('span', { className: 'job' }, other.job), make('span', { className: 'employer' }, other.employer), make('span', { className: 'reason' }, reasonOf(other)));
      open.addEventListener('click', () => {
        this.current = other.id;
        this.say();
        this.draw();
        this.title.focus();
      });
      return make('li', {}, open);
    }));
  }

  /** Runs what a button does, with every control off meanwhile. @param {() => Promise<void> | void} work */
  async run(work) {
    const controls = /** @type {HTMLButtonElement[]} */ ([...this.focus.querySelectorAll('button, textarea')]);
    this.say();
    for (const control of controls) control.disabled = true;
    try {
      await work();
    } catch (/** @type {any} */ error) {
      this.say(error.message);
      for (const control of controls) control.disabled = false;
      return;
    }
    // The card normally goes away once it's dealt with. This is for when it doesn't.
    setTimeout(() => {
      for (const control of controls) control.disabled = false;
    }, 1500);
  }

  /** @param {string} label @param {() => Promise<void> | void} work @param {string} [className] */
  button(label, work, className = '') {
    const button = make('button', { type: 'button', className }, label);
    button.addEventListener('click', () => this.run(work));
    return button;
  }

  /** @param {Card} card @param {boolean} hasOthers @returns {Node[]} */
  face(card, hasOthers) {
    const { id, reason, job, employer, note, question } = card;
    const { answer, go, remove, look, where } = this.actions;
    const parts = [make('p', { className: 'employer' }, employer), make('h2', { className: 'job' }, job)];
    const words = (/** @type {string} */ text, className = 'words') => parts.push(make('p', { className }, text));

    if (reason === 'question' || reason === 'agreement') {
      words(question ?? note);
      if (note && note !== question) words(note, 'quiet');
    }
    if (reason === 'agreement') {
      words('Yes lets your agent sign this for this job only.', 'quiet');
      parts.push(make('div', { className: 'answers' }, this.button('Yes', () => answer(id, 'Yes'), 'answer'), this.button('No', () => answer(id, 'No'), 'answer')));
    } else if (reason === 'question') {
      if (card.choices) parts.push(make('div', { className: 'answers' }, ...card.choices.map((choice) => this.button(choice, () => answer(id, choice), 'answer'))));
      const box = make('textarea', { rows: 2, maxLength: 4000, placeholder: card.choices ? 'Or type your own answer' : 'Type your answer' });
      box.setAttribute('aria-label', question ?? 'Your answer');
      const send = make('button', { type: 'submit', className: 'main' }, 'Send answer');
      const form = make('form', {}, box, send);
      form.addEventListener('submit', (/** @type {Event} */ event) => {
        event.preventDefault();
        if (box.value.trim()) void this.run(() => answer(id, box.value.trim()));
        else box.focus();
      });
      box.addEventListener('keydown', (/** @type {KeyboardEvent} */ event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        form.requestSubmit();
      });
      parts.push(form);
    } else if (reason === 'captcha' && look) {
      const holder = make('div', { className: 'check' });
      words('This site wants a person to pass its check. Tap it right here.');
      parts.push(holder);
      this.stopLooking = look(id, holder);
    } else {
      words(reason === 'captcha' ? 'This site wants a person to pass its check.' : reason === 'sign_in' ? 'Form filled in the sign-in. Press its button.' : note);
      if (go) parts.push(this.button(reason === 'captcha' ? 'Solve it' : reason === 'sign_in' ? 'Go to the sign-in' : 'Go to the page', () => go(id), 'main'));
      else words(`Do this one in Chrome on ${where?.() || 'the computer your agent uses'}.`, 'quiet');
    }
    if (reason === 'captcha') words(card.sendWhenSolved ? 'Form sends the application as soon as you’re done.' : 'Your agent carries on as soon as you’re done.', 'quiet');

    const later = hasOthers && this.button('Skip for now', () => {
      this.later = [...this.later.filter((other) => other !== id), id];
      this.current = undefined;
      this.draw();
    }, 'plain');
    const dismiss = remove && this.button('Dismiss', () => remove(id), 'plain');
    dismiss?.setAttribute('aria-label', `Dismiss ${job} at ${employer}`);
    if (later || dismiss) parts.push(make('div', { className: 'more' }, later, dismiss));
    return parts;
  }
}
