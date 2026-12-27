import { createTab } from '../shared/tabs.js';

/** Opens the memory page, or brings it forward if it's already open. */
export async function openMemory() {
  const url = chrome.runtime.getURL('memory.html');
  const [open] = await chrome.tabs.query({ url });
  const tab = open?.id == null ? await createTab(url, true) : await chrome.tabs.update(open.id, { active: true });
  if (tab) await chrome.windows.update(tab.windowId, { focused: true });
}

export function watchMemory() {
  chrome.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') void openMemory();
  });
}

/** @type {import('./index.js').Commands} */
export const memoryCommands = {
  async 'memory.open'() {
    await openMemory();
    return { opened: true, message: "Form's memory page is open in Chrome. The Applicant can read and change their answers there." };
  },
};
