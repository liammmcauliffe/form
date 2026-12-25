/** Keeps Handoffs for the Extension, which knows about the tabs they wait in. */
import { listHandoffs, moveHandoff, removeHandoff, saveHandoff } from '../../store/handoffs.js';

/** @type {import('./index.js').HostMethods} */
export const handoffMethods = {
  'handoffs.list': () => listHandoffs(),
  'handoffs.save': (handoff) => saveHandoff(handoff),
  'handoffs.move': ({ id, tab, session }) => moveHandoff(id, { tab, session }),
  async 'handoffs.remove'({ id }, { extension }) {
    removeHandoff(id);
    await extension('handoff.refresh').catch(() => {});
    return { removed: true };
  },
};
