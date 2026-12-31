/** The Applicant's setup choices. The Bot can read them; only Form's own pages change them. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { ensureFormHome } from '../shared/paths.js';
import { readJson, writeAtomic } from './files.js';

const SALARY_STRATEGIES = /** @type {const} */ (['saved_target', 'posted_midpoint', 'posted_top', 'ask_every_time']);

/** Every setting, with its value until the Applicant chooses otherwise, and what it accepts. */
const SETTINGS = {
  autoSubmit: { initial: true, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  // Off until they choose it on Form's own page: reading someone's inbox needs their clear yes.
  readEmail: { initial: false, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  // Off until they choose it on Form's own page: it accepts notices they haven't read.
  allowRecording: { initial: false, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  allowAI: { initial: false, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  allowBackground: { initial: false, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  acceptPrivacy: { initial: false, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  // Only links the Applicant's own devices, and only while something waits for them.
  phoneLink: { initial: true, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  inferRelatedSkills: { initial: false, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  salaryStrategy: { initial: 'saved_target', accepts: (/** @type {any} */ value) => SALARY_STRATEGIES.includes(value) },
  coverLetters: { initial: true, accepts: (/** @type {any} */ value) => typeof value === 'boolean' },
  passwords: { initial: 'random', accepts: (/** @type {any} */ value) => value === 'random' || value === 'shared' },
};

/** @typedef {{autoSubmit: boolean, readEmail: boolean, allowRecording: boolean, allowAI: boolean, allowBackground: boolean, acceptPrivacy: boolean, phoneLink: boolean, coverLetters: boolean, inferRelatedSkills: boolean, salaryStrategy: typeof SALARY_STRATEGIES[number], passwords: 'random' | 'shared'}} Settings */

const path = () => join(ensureFormHome(), 'settings.json');

/** Only what the Applicant has chosen, so a default isn't mistaken for a choice. @returns {Partial<Settings>} */
function readChoices() {
  // If the choices were saved but can't be read, don't send anything or open an inbox the Applicant might have said no to.
  const saved = readJson(path()) ?? (existsSync(path()) ? { autoSubmit: false, readEmail: false, acceptPrivacy: false, phoneLink: false, salaryStrategy: 'ask_every_time' } : {});
  for (const name of ['autoSubmit', 'readEmail', 'acceptPrivacy', 'phoneLink']) {
    if (name in saved && typeof saved[name] !== 'boolean') saved[name] = false;
  }
  if ('salaryStrategy' in saved && !SETTINGS.salaryStrategy.accepts(saved.salaryStrategy)) saved.salaryStrategy = 'ask_every_time';
  return Object.fromEntries(Object.entries(SETTINGS).filter(([name, { accepts }]) => accepts(saved[name])).map(([name]) => [name, saved[name]]));
}

/** @returns {Settings} */
export function readSettings() {
  const initial = Object.fromEntries(Object.entries(SETTINGS).map(([name, setting]) => [name, setting.initial]));
  return /** @type {Settings} */ ({ ...initial, ...readChoices() });
}

/** @param {Partial<Settings>} changes @returns {Settings} */
export function saveSettings(changes) {
  for (const [name, value] of Object.entries(changes)) {
    const setting = Object.hasOwn(SETTINGS, name) ? SETTINGS[/** @type {keyof Settings} */ (name)] : undefined;
    if (!setting?.accepts(value)) throw new FormError('bad_setting', `Form can't save that choice for "${name}".`);
  }
  writeAtomic(path(), JSON.stringify({ ...readChoices(), ...changes }, null, 2));
  return readSettings();
}
