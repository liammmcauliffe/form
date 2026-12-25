import { createTab } from '../shared/tabs.js';

/** Opens the setup page, or brings it forward if it's already open. */
export async function openSetup() {
  const url = chrome.runtime.getURL('setup.html');
  const [open] = await chrome.tabs.query({ url });
  const tab = open?.id == null ? await createTab(url, true) : await chrome.tabs.update(open.id, { active: true });
  if (tab) await chrome.windows.update(tab.windowId, { focused: true });
}

export function watchSetup() {
  chrome.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') void openSetup();
  });
}

/** @type {import('./index.js').Commands} */
export const setupCommands = {
  async 'setup.open'() {
    await openSetup();
    return { opened: true, message: "Form's setup page is open in Chrome. Ask the Applicant to finish it there." };
  },
};
