/**
 * The logins Form has made. Passwords live only in Keychain. Form's folder holds
 * the list of sites, because Keychain can't be searched for them.
 */
import { join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { ensureFormHome, formHome } from '../shared/paths.js';
import { readJson, writeAtomic } from './files.js';
import { readPassword, removePassword, savePassword } from './keychain.js';

/**
 * `origin` is the site's exact address, such as https://acme.wd5.myworkdayjobs.com.
 * `unconfirmed` means the site hasn't accepted the login yet, `created`
 * that it made the account but wants the email address confirmed first, and `refused` that it
 * said the password was wrong. `worked` stays true once a login has been accepted, and `made`
 * once the site let Form create the account, so its password is Form's to reset. It's false if the
 * site had an account before Form's password ever reached it, and missing from older logins.
 *
 * @typedef {{
 *   origin: string, email: string, kind: 'random' | 'shared',
 *   status: 'unconfirmed' | 'created' | 'confirmed' | 'refused', worked: boolean, made?: boolean, createdAt: string,
 * }} Login
 */

const SHARED = 'shared password';
const SHORTEST = 8;
const LONGEST = 64;

const pathIn = (/** @type {string} */ home) => join(home, 'logins.json');
const accountOf = (/** @type {{origin: string, email: string}} */ { origin, email }) => `${origin} ${email}`;
const isSame = (/** @type {Login} */ a, /** @type {{origin: string, email: string}} */ b) =>
  a.origin === b.origin && a.email.toLowerCase() === b.email.toLowerCase();

/** @returns {Login[]} */
export function listLogins(home = formHome()) {
  const list = readJson(pathIn(home))?.logins;
  return Array.isArray(list) ? list : [];
}

/** @param {Login[]} logins */
const writeList = (logins) => writeAtomic(pathIn(ensureFormHome()), JSON.stringify({ logins }, null, 2));

/** The login for a site, for this email if there is one. @param {string} origin @param {string} [email] */
export function findLogin(origin, email) {
  const here = listLogins().filter((login) => login.origin === origin);
  return (email && here.find((login) => isSame(login, { origin, email }))) || here.find((login) => login.worked) || here[0];
}

/**
 * Saves a login the site hasn't accepted yet. The list comes first, so that
 * uninstalling can always find what's in Keychain.
 * @param {{origin: string, email: string, kind: Login['kind'], password: string}} input
 * @returns {Promise<Login>}
 */
export async function saveLogin({ origin, email, kind, password }) {
  /** @type {Login} */
  const login = { origin, email, kind, status: 'unconfirmed', worked: false, createdAt: new Date().toISOString() };
  writeList([...listLogins().filter((other) => !isSame(other, login)), login]);
  await savePassword(accountOf(login), password, `Form: ${new URL(origin).host}`);
  return login;
}

/** @param {{origin: string, email: string}} login @param {Login['status']} status @param {boolean} [made] whether Form created the account, if this settles it */
export function setLoginStatus(login, status, made) {
  writeList(
    listLogins().map((other) =>
      isSame(other, login) ? { ...other, status, worked: other.worked || status === 'confirmed', ...(made !== undefined && { made }) } : other,
    ),
  );
}

/** @param {{origin: string, email: string}} login */
export async function removeLogin(login) {
  // Matched against the list, so nothing else in Keychain can be named here.
  const saved = listLogins().find((other) => isSame(other, login));
  if (!saved) return;
  await removePassword(accountOf(saved));
  writeList(listLogins().filter((other) => !isSame(other, saved)));
}

/** @param {{origin: string, email: string}} login */
export const loginPassword = (login) => readPassword(accountOf(login));

export const sharedPassword = () => readPassword(SHARED);

/** @param {any} password */
export async function saveSharedPassword(password) {
  if (typeof password !== 'string' || password.length < SHORTEST) {
    throw new FormError('bad_password', `Use at least ${SHORTEST} characters.`);
  }
  if (password.length > LONGEST) throw new FormError('bad_password', `Use at most ${LONGEST} characters.`);
  if (/[\u0000-\u001f\u007f]/.test(password)) throw new FormError('bad_password', 'Use only characters you can type.');
  const kinds = [/\p{Lu}/u, /\p{Ll}/u, /\d/, /[^\p{L}\d]/u].filter((kind) => kind.test(password)).length;
  if (kinds < 3) throw new FormError('bad_password', 'Mix capital letters, small letters and numbers, so most sites accept it.');
  await savePassword(SHARED, password, 'Form: shared password');
  // These sites never accepted the old one, so the new one deserves a try.
  for (const login of listLogins()) {
    if (login.kind === 'shared' && login.status === 'refused' && !login.worked) await removeLogin(login);
  }
}

/** Removes every password Form has saved. Call it before Form's folder goes. @param {string} home */
export async function removeAllPasswords(home) {
  for (const login of listLogins(home)) await removePassword(accountOf(login));
  await removePassword(SHARED);
}
