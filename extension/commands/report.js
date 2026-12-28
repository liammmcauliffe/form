/** Copies a page for a problem report. Only the host may ask, because it still has to be cleaned. */
import { callPage, inTab } from '../shared/page.js';
import { requireTab } from '../shared/tabs.js';
import { readForm } from './applications.js';

const MOST_FRAMES = 8;

/** @type {import('./index.js').Commands} */
export const reportCommands = {
  'internal.report.copy': ({ tab }) => inTab(tab, async () => {
    await requireTab(tab);
    const frames = (await callPage(tab, 'copyPage')).map(({ result }) => result).filter((page) => page?.html);
    const form = await readForm(tab).catch(() => null);
    return {
      browser: navigator.userAgent,
      frames: frames.slice(0, MOST_FRAMES),
      // What Form understood, without a single answer.
      saw: form && {
        fields: form.fields.map((/** @type {any} */ { label, type, required, error, options }) => ({ label, type, required, ...(error && { error }), ...(options && { options: options.length }) })),
        buttons: form.buttons.map((/** @type {any} */ { label, kind, disabled }) => ({ label, kind, ...(disabled && { disabled }) })),
      },
    };
  }),
};
