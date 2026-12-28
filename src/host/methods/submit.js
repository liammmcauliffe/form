/** Decides whether the Extension may submit. The Bot's request never says; the setting does. */
import { readSettings } from '../../store/settings.js';

/** @type {import('./index.js').HostMethods} */
export const submitMethods = {
  'application.submit': ({ tab, notSent, noticeAccepted }, { extension }) =>
    extension('internal.submit', { tab, maySubmit: readSettings().autoSubmit, notSent: notSent === true, noticeAccepted: noticeAccepted === true }),
};
