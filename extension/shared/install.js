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
  notice.hidden = !needsInstall(error);
  if (!needsInstall(error)) return;
  const title = /** @type {HTMLElement} */ (notice.querySelector('strong'));
  const detail = /** @type {HTMLElement} */ (notice.querySelector('p'));
  if (error.code === 'host_outdated') {
    title.textContent = 'Form needs an update';
    detail.textContent = 'The part of Form on your computer is older than this extension. Send this message to your agent and it updates it for you.';
  }
  const button = /** @type {HTMLButtonElement} */ (notice.querySelector('button'));
  button.onclick = async () => {
    const message = MESSAGES[error.code];
    try {
      await navigator.clipboard.writeText(message);
      button.textContent = 'Copied';
      setTimeout(() => (button.textContent = 'Copy message for my agent'), 2400);
    } catch {
      window.prompt('Copy this message for your agent', message);
    }
  };
}
