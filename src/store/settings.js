/** The Applicant's setup choices. The Bot can read them; only Form's own pages change them. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { ensureFormHome } from '../shared/paths.js';
import { readJson, writeAtomic } from './files.js';

/** Every setting, with its value until the Applicant chooses otherwise, and what it accepts. */
const SETTINGS = {
  autoSubmit: { initial: true, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  readEmail: { initial: false, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  passwords: { initial: 'random', accepts: (/** @type {any} */ value) => value === 'random' || value === 'shared' },
};

/** @typedef {{autoSubmit: boolean, readEmail: boolean, passwords: 'random' | 'shared'}} Settings */

const path = () => join(ensureFormHome(), 'settings.json');

/** @returns {Settings} */
export function readSettings() {
  // If the choice was saved but can't be read, don't send anything the Applicant might have wanted to check.
  const saved = readJson(path()) ?? (existsSync(path()) ? { autoSubmit: false } : {});
  if ('autoSubmit' in saved && typeof saved.autoSubmit !== 'boolean') saved.autoSubmit = false;
  return /** @type {Settings} */ (
    Object.fromEntries(
      Object.entries(SETTINGS).map(([name, { initial, accepts }]) => [name, accepts(saved[name]) ? saved[name] : initial]),
    )
  );
}

/** @param {Partial<Settings>} changes @returns {Settings} */
export function saveSettings(changes) {
  for (const [name, value] of Object.entries(changes)) {
    const setting = Object.hasOwn(SETTINGS, name) ? SETTINGS[/** @type {keyof Settings} */ (name)] : undefined;
    if (!setting?.accepts(value)) throw new FormError('bad_setting', `Form can't save that choice for "${name}".`);
  }
  const next = { ...readSettings(), ...changes };
  writeAtomic(path(), JSON.stringify(next, null, 2));
  return next;
}
