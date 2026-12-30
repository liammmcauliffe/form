/** The cards of an agent on another computer, shown here through the Applicant's private link. */
import { Deck, make } from './cards.js';
import { ShownPicture } from './picture-shown.js';
import { joinRoom } from './room.js';

const NO_ANSWER_MS = 12_000;

/**
 * @param {HTMLElement} root @param {{secret: string, relays?: string[], stun?: boolean, direct?: boolean}} link
 * @param {(state: {connected: boolean, count: number, name: string}) => void} onState
 */
export async function showRemote(root, link, onState) {
  /** @type {Map<string, {request: string, resolve: () => void, reject: (error: Error) => void}>} */
  const answers = new Map();
  let name = '';
  let connected = false;
  let count = 0;
  /** What's being looked at. @type {{id: string, shown: ShownPicture, picture: (message: any) => Promise<void>, say: (text: string) => void} | undefined} */
  let looking;
  const tell = () => onState({ connected, count, name });
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let retry;
  const watch = () => {
    if (!looking) return;
    clearTimeout(retry);
    const request = { type: 'watch', id: looking.id, parts: looking.shown.ask() };
    room.send(request);
    // If the request itself was lost there's no sender yet to notice the missing picture.
    retry = setTimeout(() => {
      if (connected && !document.hidden && looking?.shown.view === request.parts) room.send({ ...request, retry: true });
    }, NO_ANSWER_MS);
  };

  const deck = new Deck(root, {
    where: () => name,
    answer: (id, answer) => new Promise((resolve, reject) => {
      const request = crypto.randomUUID();
      answers.set(id, { request, resolve, reject });
      room.send({ type: 'answer', id, answer, request });
      setTimeout(() => {
        if (answers.get(id)?.request !== request) return;
        answers.delete(id);
        reject(new Error('Your agent’s computer didn’t answer. Try again in a moment.'));
      }, NO_ANSWER_MS);
    }),
    look(id, holder) {
      const picture = make('canvas', { className: 'picture', hidden: true });
      picture.setAttribute('role', 'img');
      picture.setAttribute('aria-label', 'The site’s check. Tap it to solve it.');
      const shown = new ShownPicture(picture);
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
        // The number says which picture this press is meant for.
        room.send({ type: 'pointer', phase, x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height, view: shown.view, number: shown.number });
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
        shown,
        async picture(message) {
          if (!(await shown.add(message))) return;
          if (shown.number) room.send({ type: 'seen', view: shown.view, number: shown.number });
          picture.hidden = false;
          typed.hidden = !message.text;
          state.textContent = room.isDirect() ? '' : 'The connection is slow, so the picture takes a second or two to change.';
        },
        say(text) {
          state.textContent = text;
        },
      };
      watch();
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
      if (connected) watch();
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
        if (message.request && waiting?.request !== message.request) return;
        answers.delete(message.id);
        if (message.problem) waiting?.reject(new Error(message.problem));
        else waiting?.resolve();
      } else if (looking && message.id === looking.id) {
        if (message.type === 'picture') {
          if (!message.parts || message.view === looking.shown.view) clearTimeout(retry);
          void looking.picture(message).catch(() => {}); // One that can't be read is sent again.
        } else if (message.type === 'view') {
          clearTimeout(retry);
          looking.say(message.message);
        }
      }
    },
  });

  // A phone stops everything in a page that's put away, so look again when it's back.
  const visibility = () => {
    if (!looking) return;
    if (document.visibilityState === 'visible') watch();
    else room.send({ type: 'unwatch' });
  };
  document.addEventListener('visibilitychange', visibility);
  return { close: () => {
    document.removeEventListener('visibilitychange', visibility);
    clearTimeout(retry);
    room.close();
  } };
}
