/** Open Handoffs, one file each. A Handoff is removed once it's dealt with. */
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { folder, readJson, writeAtomic } from './files.js';

/**
 * `tab` only means something together with `session`, because Chrome reuses tab
 * numbers after a restart. `check` names the CAPTCHA Form saw, if it saw one, or the
 * kind of login that's filled in and waiting to be pressed.
 *
 * @typedef {{
 *   id: string, tab: number, session: string, url: string,
 *   reason: 'captcha' | 'sign_in' | 'question' | 'agreement' | 'other', note: string, question: string | null,
 *   employer: string, job: string, check: string | null, createdAt: string, updatedAt: string,
 * }} Handoff
 */

const ID = /^[0-9a-f]{8}$/;
const REASONS = ['captcha', 'sign_in', 'question', 'agreement', 'other'];

/** Ids become file names, so nothing else is let through. @param {any} id */
function pathOf(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw gone();
  return join(folder('handoffs'), `${id}.json`);
}

const gone = () => new FormError('handoff_gone', "That Handoff isn't on the list any more. Call list_handoffs to see what's open.");

/** @param {any} value @param {string} name @param {number} limit */
function text(value, name, limit) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) throw new FormError('bad_handoff', `Include the ${name}.`);
  if (clean.length > limit) throw new FormError('bad_handoff', `Shorten the ${name} to ${limit} characters.`);
  return clean;
}

/** Oldest first. @returns {Handoff[]} */
export function listHandoffs() {
  const path = folder('handoffs');
  return readdirSync(path)
    .filter((name) => name.endsWith('.json') && ID.test(name.slice(0, -5)))
    .flatMap((name) => readJson(join(path, name)) ?? [])
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** @param {Handoff} handoff */
function write(handoff) {
  writeAtomic(pathOf(handoff.id), JSON.stringify(handoff, null, 2));
  return handoff;
}

/** Saves a Handoff. A tab has at most one, so setting it aside again updates it. @param {any} input @returns {Handoff} */
export function saveHandoff({ tab, session, url, reason, note, question, employer, job, check }) {
  if (!REASONS.includes(reason)) throw new FormError('bad_handoff', 'Give the reason as "captcha", "sign_in", "question", "agreement" or "other".');
  const now = new Date().toISOString();
  const existing = listHandoffs().find((handoff) => handoff.tab === tab && handoff.session === session);
  return write({
    id: existing?.id ?? randomUUID().slice(0, 8),
    tab,
    session,
    url,
    reason,
    note: text(note, 'note', 1000),
    question: reason === 'question' || reason === 'agreement' ? text(question, 'question', 1000) : null,
    employer: text(employer, 'employer', 200),
    job: text(job, 'job', 200),
    check: check ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
}

/** Points a Handoff at the tab its application was reopened in. @param {string} id @param {{tab: number, session: string}} place */
export function moveHandoff(id, { tab, session }) {
  const handoff = /** @type {Handoff | null} */ (readJson(pathOf(id)));
  if (!handoff) throw gone();
  return write({ ...handoff, tab, session, updatedAt: new Date().toISOString() });
}

/** @param {string} id */
export function removeHandoff(id) {
  const path = pathOf(id);
  if (!existsSync(path)) throw gone();
  rmSync(path, { force: true });
}
