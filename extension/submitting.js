/** Choices on the memory page. Auto-submit also appears in the side panel. */
import { ask } from './shared/ask.js';

const RETRY_MS = 2000;
const tools = /** @type {HTMLElement | null} */ (document.querySelector('#link-tools'));

/** @param {string} id @param {'autoSubmit' | 'inferRelatedSkills' | 'salaryStrategy' | 'coverLetters' | 'readEmail' | 'allowRecording' | 'allowAI' | 'allowBackground' | 'acceptPrivacy' | 'phoneLink'} name */
function connect(id, name) {
  const element = /** @type {HTMLInputElement | HTMLSelectElement | null} */ (document.querySelector(`#${id}`));
  const state = /** @type {HTMLElement} */ (document.querySelector(`#${id}-state`));
  if (!element) return;
  const control = element;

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
        if (control instanceof HTMLSelectElement) {
          if (![...control.options].some((option) => option.value === saved)) throw new Error('Unknown setting');
          control.value = saved;
        } else {
          if (typeof saved !== 'boolean') throw new Error('Unknown setting');
          control.checked = saved;
        }
        if (name === 'phoneLink' && tools) tools.hidden = !saved;
        control.disabled = false;
        return;
      } catch {
        control.disabled = true;
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    }
  }

  control.addEventListener('change', async () => {
    const wanted = control instanceof HTMLSelectElement ? control.value : control.checked;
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
connect('infer-related-skills', 'inferRelatedSkills');
connect('salary-strategy', 'salaryStrategy');
connect('read-email', 'readEmail');
connect('allow-recording', 'allowRecording');
connect('allow-ai', 'allowAI');
connect('allow-background', 'allowBackground');
connect('accept-privacy', 'acceptPrivacy');
connect('phone-link', 'phoneLink');

/** The private link's own buttons, on the memory page. */
if (tools) {
  const said = /** @type {HTMLElement} */ (document.querySelector('#link-state'));
  const qr = /** @type {HTMLElement} */ (document.querySelector('#qr'));
  const show = /** @type {HTMLButtonElement} */ (document.querySelector('#show-qr'));
  const canvas = /** @type {HTMLCanvasElement} */ (qr.querySelector('canvas'));
  let generation = 0;
  function hideCode() {
    generation++;
    qr.hidden = true;
    canvas.width = 0;
    show.setAttribute('aria-expanded', 'false');
    show.textContent = 'Show QR code';
  }
  show.addEventListener('click', async () => {
    if (!qr.hidden) return hideCode();
    const request = ++generation;
    said.textContent = '';
    try {
      // Encode the private URL locally. Never send it to a QR service.
      const [{ link }, { default: encode }] = await Promise.all([ask('live.read'), import('./vendor/qr.js')]);
      if (request !== generation) return;
      if (!link) throw new Error();
      const cells = encode(link, 'raw', { border: 4 });
      canvas.width = canvas.height = cells.length * 12;
      const context = canvas.getContext('2d');
      if (!context) throw new Error();
      // Round only exposed corners so adjacent dark modules stay joined.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#0d1030';
      cells.forEach((row, y) => row.forEach((dark, x) => {
        if (!dark) return;
        const above = cells[y - 1]?.[x];
        const below = cells[y + 1]?.[x];
        const left = row[x - 1];
        const right = row[x + 1];
        context.beginPath();
        context.roundRect(x * 12, y * 12, 12, 12, [
          above || left ? 0 : 4, above || right ? 0 : 4,
          below || right ? 0 : 4, below || left ? 0 : 4,
        ]);
        context.fill();
      }));
      qr.hidden = false;
      show.setAttribute('aria-expanded', 'true');
      show.textContent = 'Hide QR code';
      qr.scrollIntoView({ block: 'nearest' });
    } catch {
      if (request === generation) said.textContent = 'Couldn’t show the code. Try Copy my link.';
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hideCode();
  });
  document.querySelector('#link-copy')?.addEventListener('click', async () => {
    const { link } = await ask('live.read').catch(() => ({}));
    if (!link) {
      said.textContent = 'Couldn’t copy your link. Check that phone access is on and try again.';
      return;
    }
    await navigator.clipboard.writeText(link).then(() => (said.textContent = 'Copied'), () => window.prompt('Copy your link', link));
  });
  document.querySelector('#link-new')?.addEventListener('click', async () => {
    hideCode();
    said.textContent = await ask('live.replace').then(() => 'The old link no longer works. Scan or copy the new one.', () => 'Couldn’t confirm the new link. Try again in a moment.');
  });
  document.querySelector('#phone-link')?.addEventListener('change', () => {
    hideCode();
    tools.hidden = true;
    said.textContent = '';
  });
}
