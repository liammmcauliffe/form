/** The Passwords section of Form's memory page. */
import { ask } from './shared/ask.js';

const RETRY_MS = 2000;

/** @template {HTMLElement} [T=HTMLElement] @param {string} selector @returns {T} */
const find = (selector) => /** @type {T} */ (document.querySelector(selector));

const choices = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[name=passwords]'));
const shared = /** @type {HTMLFormElement} */ (find('#shared'));
const box = /** @type {HTMLInputElement} */ (find('#shared-password'));

/** What this computer calls the place Form keeps passwords. */
const storeName = () => (/Win/i.test(navigator.platform) ? 'Windows secure storage' : /Linux/i.test(navigator.platform) ? 'your keyring' : 'Keychain');

/** @param {string} selector @param {string} text @param {boolean} [problem] */
function say(selector, text, problem = false) {
  const state = find(selector);
  state.textContent = text;
  state.classList.toggle('on', Boolean(text));
  state.classList.toggle('problem', problem);
  if (text) find('#announcer').textContent = text;
}

/** @param {string} choice */
function showChoice(choice) {
  for (const option of choices) option.checked = option.value === choice;
  shared.hidden = choice !== 'shared';
}

/** @param {boolean} saved */
function showShared(saved) {
  find('#shared-label').textContent = saved ? 'Change your password' : 'Your password';
  find('#shared-detail').textContent = saved
    ? 'One is saved, but can’t be shown. A new one is used for new accounts only; accounts you already have keep theirs.'
    : 'At least 8 characters, with capital letters, small letters and numbers.';
}

/** @typedef {{origin: string, email: string, status: string}} Login */

/** @param {Login} login */
function loginRow(login) {
  const row = document.createElement('li');
  row.className = 'login';
  const words = document.createElement('div');
  const site = document.createElement('p');
  const address = new URL(login.origin);
  const company = address.searchParams.get('company');
  site.textContent = company ? address.host + ' · ' + company : address.host;
  const detail = document.createElement('p');
  detail.className = 'hint';
  const actions = document.createElement('div');
  actions.className = 'actions';
  words.append(site, detail);
  row.append(words, actions);

  const button = (/** @type {string} */ text, /** @type {() => void} */ onClick) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'soft';
    element.textContent = text;
    element.setAttribute('aria-label', `${text}: ${site.textContent}`);
    element.addEventListener('click', onClick);
    return element;
  };
  const rest = () => {
    const notes = /** @type {Record<string, string>} */ ({ unconfirmed: ' · Not used successfully yet', created: ' · Waiting for its email link to be opened', refused: ' · The site refused this password' });
    detail.textContent = login.email + (notes[login.status] ?? '');
    actions.replaceChildren(button('Remove', confirm));
  };
  const confirm = () => {
    detail.textContent = 'Form will delete this password for good. Your account on the site stays open.';
    const remove = button('Delete password', async () => {
      try {
        await ask('passwords.remove', { origin: login.origin, email: login.email });
        find('#announcer').textContent = `${site.textContent}: password deleted`;
        await load();
      } catch (/** @type {any} */ error) {
        detail.textContent = error.message;
      }
    });
    const keep = button('Keep', () => {
      rest();
      /** @type {HTMLElement} */ (actions.firstElementChild).focus();
    });
    actions.replaceChildren(keep, remove);
    keep.focus();
  };
  rest();
  return row;
}

let choiceVersion = 0;
let savingChoice = false;

async function load() {
  // A read started before or during a save can still report the previous choice.
  const version = savingChoice ? null : choiceVersion;
  const { choice, sharedSaved, logins } = await ask('passwords.read');
  if (version === choiceVersion) showChoice(choice);
  showShared(sharedSaved);
  find('#logins').hidden = !logins.length;
  // A login that stopped working needs to be seen.
  if (logins.some((/** @type {Login} */ { status }) => status === 'refused')) find('#logins').toggleAttribute('open', true);
  find('#logins ul').replaceChildren(...logins.map(loginRow));
}

for (const option of choices) {
  option.addEventListener('change', async () => {
    const version = ++choiceVersion;
    savingChoice = true;
    showChoice(option.value);
    say('#passwords-state', '');
    try {
      await ask('settings.save', { passwords: option.value });
      if (version === choiceVersion && option.value === 'shared') box.focus();
    } catch (/** @type {any} */ error) {
      if (version !== choiceVersion) return;
      showChoice(option.value === 'shared' ? 'random' : 'shared');
      say('#passwords-state', `Your choice wasn’t saved. ${error.message}`, true);
    } finally {
      if (version === choiceVersion) savingChoice = false;
    }
  });
}

shared.addEventListener('submit', async (event) => {
  event.preventDefault();
  say('#shared-state', '');
  try {
    await ask('passwords.saveShared', { password: box.value });
    box.value = '';
    showShared(true);
    say('#shared-state', `Saved in ${storeName()}`);
  } catch (/** @type {any} */ error) {
    say('#shared-state', error.message, true);
  }
});

document.addEventListener('visibilitychange', () => {
  // The agent may have added logins while this page was in the background.
  if (document.visibilityState === 'visible' && !box.value && !document.activeElement?.closest('#logins')) load().catch(() => {});
});

for (;;) {
  try {
    await load();
    break;
  } catch {
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
}
