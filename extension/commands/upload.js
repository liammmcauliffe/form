import { callPage, inTab } from '../shared/page.js';
import { FormError } from '../shared/peer.js';
import { requireTab, waitForLoad } from '../shared/tabs.js';
import { readForm, splitId } from './applications.js';
import { keepLoaded } from './handoffs.js';

const ABANDONED_AFTER_MS = 120_000;

/** Files on their way from the host to a page. @type {Map<string, string[]>} */
const transfers = new Map();

/** @type {import('./index.js').Commands} */
export const uploadCommands = {
  'internal.file.chunk'({ transfer, chunk }) {
    let chunks = transfers.get(transfer);
    if (!chunks) {
      transfers.set(transfer, (chunks = []));
      setTimeout(() => transfers.delete(transfer), ABANDONED_AFTER_MS);
    }
    chunks.push(chunk);
    return true;
  },

  'internal.file.attach'({ transfer, tab, field, name, type, beside }) {
    const chunks = transfers.get(transfer);
    transfers.delete(transfer);
    if (!chunks) throw new FormError('file_lost', "The file didn't reach Chrome. Try again.");
    return inTab(tab, async () => {
      await requireTab(tab);
      await waitForLoad(tab);
      await keepLoaded(tab);
      const id = splitId(field);
      const send = async (/** @type {string} */ method, /** @type {any[]} */ args) =>
        (await callPage(tab, method, args, id?.frame))[0]?.result;

      let outcome;
      if (id && (await send('startFile', [id.local]).catch(() => false))) {
        for (const chunk of chunks) await send('addToFile', [chunk]);
        outcome = await send('attachFile', [id.local, name, type, beside]);
      }
      const form = await readForm(tab);
      const previous = form.uploads?.find((/** @type {any} */ item) => item.id === field && item.file);
      return {
        ...(outcome ?? { status: 'not_found', message: previous
          ? 'This upload already has a file. To replace it, remove only that file on the page, then read the form again for the new upload.'
          : 'That upload is no longer on the page. Read the form again.' }),
        form,
      };
    });
  },
};
