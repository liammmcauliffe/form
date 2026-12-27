import { rmSync } from 'node:fs';
import { storeName } from '../store/keychain.js';
import { removeAllPasswords } from '../store/logins.js';

/** What the Applicant is told they'll lose. Keep this in step with deleteData. */
export const dataDescription = `your résumé and other documents, your answers, your Application Log, copies of what you sent and the passwords Form saved in ${storeName()}`;

/**
 * Deletes everything Form keeps about the Applicant. Only runs when they ask for it.
 * Passwords go first, while Form's folder still has the list of them.
 *
 * @param {import('./places.js').Places} places
 */
export async function deleteData(places) {
  await removeAllPasswords(places.formFolder);
  rmSync(places.formFolder, { recursive: true, force: true });
}
