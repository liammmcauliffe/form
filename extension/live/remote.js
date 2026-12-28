/** The cards of an agent on another computer, shown here through the Applicant's private link. */
import { Deck, make } from './cards.js';
import { joinRoom } from './room.js';

const NO_ANSWER_MS = 12_000;

/**
 * @param {HTMLElement} root @param {{secret: string, relays?: string[], stun?: boolean, direct?: boolean}} link
 * @param {(state: {connected: boolean, count: number, name: string}) => void} onState
 */
export async function showRemote(root, link, onState) {
  /** @type {Map<string, {resolve: () => void, reject: (error: Error) => void}>} */
  const answers = new Map();
  let name = '';
  let connected = false;
  let count = 0;
  /** What's being looked at. @type {{id: string, picture: (message: any) => void, say: (text: string) => void} | undefined} */
  let looking;
  const tell = () => onState({ connected, count, name });

  const deck = new Deck(root, {
    where: () => name,
    answer: (id, answer) => new Promise((resolve, reject) => {
      answers.set(id, { resolve, reject });
      room.send({ type: 'answer', id, answer });
      setTimeout(() => reject(new Error('Your agent’s computer didn’t answer. Try again in a moment.')), NO_ANSWER_MS);
    }),
    look(id, holder) {
      const picture = make('img', { className: 'picture', alt: 'The site’s check. Tap it to solve it.', draggable: false, hidden: true });
      const state = make('p', { className: 'state quiet' }, 'Getting the check…');
      state.setAttribute('role', 'status');
      const letters = make('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, maxLength: 100, placeholder: 'Type what you see' });
      letters.setAttribute('aria-label', 'Type what you see');
      const typed = make('form', { hidden: true }, letters, make('button', { type: 'submit', className: 'main' }, 'Done'));
      holder.append(picture, typed, state);
      typed.addEventListener('submit', (/** @type {Event} */ event) => {
        event.preventDefault();
        if (letters.value.trim()) room.send({ type: 'text', text: letters.value.trim() });
      });

      let moved = 0;
      const press = (/** @type {string} */ phase, /** @type {PointerEvent} */ event) => {
        const box = picture.getBoundingClientRect();
        room.send({ type: 'pointer', phase, x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
      };
      picture.addEventListener('pointerdown', (/** @type {PointerEvent} */ event) => {
        event.preventDefault();
        picture.setPointerCapture(event.pointerId);
        press('down', event);
      });
      picture.addEventListener('pointermove', (/** @type {PointerEvent} */ event) => {
        if (!picture.hasPointerCapture(event.pointerId) || event.timeStamp - moved < 40) return;
        moved = event.timeStamp;
        press('move', event);
      });
      for (const end of ['pointerup', 'pointercancel']) picture.addEventListener(end, (/** @type {PointerEvent} */ event) => press('up', event));
      picture.addEventListener('contextmenu', (/** @type {Event} */ event) => event.preventDefault());

      looking = {
        id,
        picture({ data, width, height, text }) {
          picture.src = `data:image/webp;base64,${data}`;
          picture.width = Math.round(width);
          picture.height = Math.round(height);
          picture.hidden = false;
          typed.hidden = !text;
          state.textContent = room.isDirect() ? '' : 'The connection is slow, so the picture takes a second or two to change.';
        },
        say(text) {
          state.textContent = text;
        },
      };
      room.send({ type: 'watch', id });
      return () => {
        if (looking?.id === id) looking = undefined;
        room.send({ type: 'unwatch' });
      };
    },
  });

  const room = await joinRoom({
    ...link,
    onState(state) {
      connected = state === 'connected';
      // Its computer may have restarted, so ask for what's there now.
      if (connected && looking) room.send({ type: 'watch', id: looking.id });
      tell();
    },
    onMessage(message) {
      if (message.type === 'cards') {
        name = String(message.computer ?? '');
        count = message.cards.length;
        deck.show(message.cards);
        tell();
      } else if (message.type === 'answered') {
        const waiting = answers.get(message.id);
        answers.delete(message.id);
        if (message.problem) waiting?.reject(new Error(message.problem));
        else waiting?.resolve();
      } else if (message.type === 'picture' && message.id === looking?.id) looking?.picture(message);
      else if (message.type === 'view' && message.id === looking?.id) looking?.say(message.message);
    },
  });

  // A phone stops everything in a page that's put away, so look again when it's back.
  document.addEventListener('visibilitychange', () => {
    if (!looking) return;
    room.send(document.visibilityState === 'visible' ? { type: 'watch', id: looking.id } : { type: 'unwatch' });
  });
  return { close: () => room.close() };
}
