/** Passwords in this Mac's Keychain, through Apple's own `security` command. */
import { spawn } from 'node:child_process';
import { FormError } from '../../extension/shared/peer.js';

const SECURITY = '/usr/bin/security';
const NOT_FOUND = 44;
/** Long enough for the Applicant to answer if the Mac asks to unlock Keychain. */
const LIMIT_MS = 60_000;

/** Tests set FORM_KEYCHAIN_SERVICE so they never touch the Applicant's real entries. */
const service = () => process.env.FORM_KEYCHAIN_SERVICE || 'Form';

const problem = () =>
  new FormError('keychain_unavailable', "Form couldn't use Keychain. Ask the Applicant to unlock their Mac's Keychain, then try again.");

/**
 * Other programs can see a command's arguments, so a password only ever goes through `input`.
 * @param {string[]} args @param {string} [input]
 * @returns {Promise<{code: number | null, errors: string}>}
 */
function security(args, input = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(SECURITY, args, { stdio: ['pipe', 'ignore', 'pipe'], timeout: LIMIT_MS });
    /** @type {Buffer[]} */
    const errors = [];
    child.stderr.on('data', (/** @type {Buffer} */ chunk) => errors.push(chunk));
    child.stdin.on('error', () => {});
    child.on('error', () => reject(problem()));
    child.on('close', (code) => resolve({ code, errors: Buffer.concat(errors).toString('utf8') }));
    child.stdin.end(input);
  });
}

/** Quotes text for `security -i`, which reads one command per line. @param {string} text */
function quote(text) {
  if (/[\u0000-\u001f\u007f]/.test(text)) throw problem();
  return `"${text.replace(/["\\]/g, '\\$&')}"`;
}

/** @param {string} account @param {string} password @param {string} label what Keychain Access shows */
export async function savePassword(account, password, label) {
  const hex = Buffer.from(password, 'utf8').toString('hex');
  const command = `add-generic-password -U -a ${quote(account)} -s ${quote(service())} -l ${quote(label)} -X ${hex}\n`;
  await security(['-i'], command);
  // Reading it back is the only sure sign that it was saved.
  if ((await readPassword(account)) !== password) throw problem();
}

/** @param {string} account @returns {Promise<string | null>} */
export async function readPassword(account) {
  const { code, errors } = await security(['find-generic-password', '-a', account, '-s', service(), '-g']);
  if (code === NOT_FOUND) return null;
  // Plain passwords are printed in quotes. Anything else is printed as 0x and hex, then a copy in quotes.
  const [, hex, plain] = /^password: (?:0x([0-9A-F]+) .*|"(.*)")$/m.exec(errors) ?? [];
  if (code !== 0 || (hex === undefined && plain === undefined)) throw problem();
  return hex === undefined ? plain : Buffer.from(hex, 'hex').toString('utf8');
}

/** @param {string} account */
export async function removePassword(account) {
  const { code } = await security(['delete-generic-password', '-a', account, '-s', service()]);
  if (code !== 0 && code !== NOT_FOUND) throw problem();
}
