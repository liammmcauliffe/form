/** The Auto-submit switch, on the memory page and in the toolbar popup. */
import { ask } from './shared/ask.js';

const RETRY_MS = 2000;

const control = /** @type {HTMLInputElement} */ (document.querySelector('#auto-submit'));
const state = /** @type {HTMLElement} */ (document.querySelector('#auto-submit-state'));

/** @param {string} text @param {boolean} [problem] */
function show(text, problem = false) {
  state.textContent = text;
  state.classList.toggle('on', Boolean(text));
  state.classList.toggle('problem', problem);
}

/** Shows the saved choice. The switch can't be used until it's known. */
async function load() {
  for (;;) {
    try {
      control.checked = (await ask('settings.read')).autoSubmit;
      control.disabled = false;
      return;
    } catch {
      control.disabled = true;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

control.addEventListener('change', async () => {
  const wanted = control.checked;
  control.disabled = true;
  show('');
  const saved = await ask('settings.save', { autoSubmit: wanted }).then(() => true, () => false);
  // Always end on what's really saved: this switch decides what gets sent.
  await load();
  // Said only once the switch works again, so a quick second press isn't lost.
  if (saved) show('Saved');
  else show("Your choice wasn't saved. Try again in a moment.", true);
  control.focus();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !control.disabled) void load();
});

void load();
