/** Keep only question ids in the tab's session record. Chrome can restart the worker between filling and pressing. */
import { recordOf, updateRecord } from './submission.js';

export const isBlank = (/** @type {any} */ value) => value === '' || value === null || value === false || (Array.isArray(value) && !value.length);

/** @param {any} form */
const answered = (form) => new Set(form.fields.filter((/** @type {any} */ { value }) => value !== undefined && !isBlank(value)).map((/** @type {any} */ { id }) => id));

/** @param {number} tab @param {{field: string, status: string}[]} results @param {any} form @param {{value: any}[]} answers */
export async function noteFilled(tab, results, form, answers) {
  const noted = new Set((await recordOf(tab)).filled);
  const held = answered(form);
  for (const [index, { field, status }] of results.entries()) {
    if (status === 'filled' && held.has(field)) noted.add(field);
    // Only a successful clear cancels an earlier answer. A failed refill shouldn't let a press through.
    else if ((status === 'empty' || status === 'filled') && isBlank(answers[index].value)) noted.delete(field);
  }
  await updateRecord(tab, { filled: [...noted] });
}

/** @param {string[]} labels */
export const warning = (labels) =>
  `Form filled these in, but they've been emptied since: ${labels.map((label) => `"${label.slice(0, 200)}"`).join('; ')}. Fill them in again. If an answer should stay blank, clear it explicitly with fill_form.`;

/** @param {string[]} filled @param {any} form @param {{frame: number, blank: string[]}[]} [frames] */
export function tellEmptied(filled, form, frames) {
  if (!filled.length) return;
  const noted = new Set(filled);
  const blank = new Set(frames?.flatMap(({ frame, blank }) => blank.map((id) => `${frame}-${id}`)));
  const emptied = form.fields.filter((/** @type {any} */ { id, value }) => noted.has(id) && (isBlank(value) || blank.has(id)));
  if (emptied.length) return warning(emptied.map((/** @type {any} */ { label }) => label));
}

/** A button like "Save and add another" can take answers away on purpose. @param {number} tab @param {string[]} filled @param {any} before @param {any} after */
export async function forgetPressed(tab, filled, before, after) {
  const was = answered(before);
  const still = answered(after);
  const keep = filled.filter((id) => !was.has(id) || still.has(id));
  if (keep.length !== filled.length) await updateRecord(tab, { filled: keep });
}
