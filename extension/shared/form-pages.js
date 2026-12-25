import { askHost } from './host.js';

/**
 * Whether a message came from a page of the Extension itself. Scripts running in
 * a website share the message channel. @param {chrome.runtime.MessageSender} sender
 */
export const fromFormPage = (sender) =>
  sender.id === chrome.runtime.id && sender.origin === new URL(chrome.runtime.getURL('')).origin;

/**
 * Lets Form's own pages ask the host for what it keeps.
 */
export function answerFormPages() {
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== 'form.ask' || !fromFormPage(sender)) return false;
    Promise.resolve()
      .then(() => askHost(message.method, message.params))
      .then(
        (result) => reply({ result }),
        (error) => reply({ error: { code: error.code ?? 'internal', message: error.message } }),
      );
    return true;
  });
}
