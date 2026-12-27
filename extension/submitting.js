/** The Applicant's on and off choices: Auto-submit, here and in the toolbar popup, optional cover letters and reading Gmail. */
import { ask } from './shared/ask.js';

const RETRY_MS = 2000;

/** @param {string} id @param {'autoSubmit' | 'coverLetters' | 'readEmail'} name */
function connect(id, name) {
  const control = /** @type {HTMLInputElement | null} */ (document.querySelector(`#${id}`));
  const state = /** @type {HTMLElement} */ (document.querySelector(`#${id}-state`));
  if (!control) return;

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
        const saved = (await ask('settings.read'))[name];
        // The connector from before an update doesn't know a new choice until Chrome restarts it.
        if (typeof saved !== 'boolean') throw new Error('Unknown setting');
        /** @type {HTMLInputElement} */ (control).checked = saved;
        /** @type {HTMLInputElement} */ (control).disabled = false;
        return;
      } catch {
        /** @type {HTMLInputElement} */ (control).disabled = true;
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    }
  }

  control.addEventListener('change', async () => {
    const wanted = control.checked;
    control.disabled = true;
    show('');
    const saved = await ask('settings.save', { [name]: wanted }).then(() => true, () => false);
    // Always end on what's really saved: these switches decide what Form may do.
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
}

connect('auto-submit', 'autoSubmit');
connect('cover-letters', 'coverLetters');
connect('read-email', 'readEmail');
