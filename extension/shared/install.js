/** What Form's pages show when the part that runs on the computer isn't there, or is too old for this Extension. */

const MESSAGES = {
  host_missing: 'Install Form for me: https://github.com/liammmcauliffe/form',
  host_outdated: 'Update my existing Form installation by following https://raw.githubusercontent.com/liammmcauliffe/form/main/setup-skill/UPDATE.md',
};

/** @param {any} error @returns {error is {code: keyof typeof MESSAGES}} */
export const needsInstall = (error) => Object.hasOwn(MESSAGES, error?.code ?? '');

/** Shows the notice for this problem, or hides it. @param {any} [error] */
export function showInstall(error) {
  const notice = /** @type {HTMLElement} */ (document.querySelector('#install'));
  if (!needsInstall(error)) {
    notice.hidden = true;
    return;
  }
  if (!notice.hidden && notice.dataset.problem === error.code) return;
  notice.dataset.problem = error.code;
  const update = error.code === 'host_outdated';
  const message = MESSAGES[error.code];
  const title = /** @type {HTMLElement} */ (notice.querySelector('strong'));
  const detail = /** @type {HTMLElement} */ (notice.querySelector('p'));
  const instruction = /** @type {HTMLElement} */ (notice.querySelector('.instruction'));
  const button = /** @type {HTMLButtonElement} */ (notice.querySelector('button'));
  title.textContent = update ? 'Form needs an update' : 'Connect your agent';
  detail.textContent = update
    ? 'Keep the extension installed. Send this message to your agent to update the companion app on this computer.'
    : 'To install Form’s companion app, send this message to an agent that can run commands on this computer.';
  instruction.textContent = message;
  button.textContent = 'Copy message';
  notice.hidden = false;
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(message);
      button.textContent = 'Copied';
      setTimeout(() => (button.textContent = 'Copy message'), 2400);
    } catch {
      window.prompt('Copy this message for your agent', message);
    }
  };
}
