/** Form's service worker: keeps the host connected and runs the Bot's commands. */
import { FormError } from './shared/peer.js';
import { commands } from './commands/index.js';
import { watchProgress } from './commands/tabs.js';
import { refreshBadge, watchHandoffs } from './commands/handoffs.js';
import { watchLive } from './commands/live.js';
import { watchMemory } from './commands/memory.js';
import { answerFormPages } from './shared/form-pages.js';
import { startHostConnection } from './shared/host.js';
import { watchEmployers } from './shared/employers.js';
import { watchTabs } from './shared/tabs.js';

watchTabs();
watchEmployers();
watchMemory();
watchHandoffs();
watchProgress();
watchLive();
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
answerFormPages();
startHostConnection(
  (method, params) => {
    const command = Object.hasOwn(commands, method) ? commands[method] : undefined;
    if (!command) throw new FormError('unknown_method', `Form has no "${method}".`);
    return command(params);
  },
  () => void refreshBadge().catch(() => {}),
);

// Form's tabs hold a connection open, so they notice when this stops, and start it again.
chrome.runtime.onConnect.addListener(() => {});

// Pages use this to wait: Chrome slows down timers in tabs that aren't visible.
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.type !== 'form.sleep') return false;
  setTimeout(() => reply(true), Math.min(Number(message.ms) || 0, 5000));
  return true;
});
