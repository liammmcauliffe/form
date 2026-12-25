/** The Applicant's résumé: one file, kept in its own folder under its original name. */
import { readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, sep } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { folder, writeAtomic } from './files.js';

const MAX_BYTES = 10 * 1024 * 1024;

/** @type {Record<string, string>} */
const TYPES = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.rtf': 'application/rtf',
  '.txt': 'text/plain',
};

/** @param {string} original */
function safeName(original) {
  const name = (original.normalize('NFC').split(/[\\/]/).pop() ?? '')
    .replace(/[\p{Cc}\p{Cf}:*?"<>|]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .trim();
  const ending = extname(name);
  if (!TYPES[ending.toLowerCase()]) {
    throw new FormError('bad_file', 'Choose a PDF, Word, RTF or plain text file.');
  }
  return `${[...name.slice(0, -ending.length)].slice(0, 60).join('')}${ending}`;
}

/** @returns {{name: string, path: string, size: number, type: string, updatedAt: string} | null} */
export function getResume() {
  const path = folder('resume');
  const [newest] = readdirSync(path)
    .filter((name) => !name.startsWith('.') && TYPES[extname(name).toLowerCase()])
    .map((name) => ({ name, stats: statSync(join(path, name)) }))
    .sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs);
  if (!newest) return null;
  return {
    name: newest.name,
    path: join(path, newest.name),
    size: newest.stats.size,
    type: TYPES[extname(newest.name).toLowerCase()],
    updatedAt: newest.stats.mtime.toISOString(),
  };
}

/** Replaces the résumé. @param {string} original @param {Buffer} data */
export function saveResume(original, data) {
  const name = safeName(String(original));
  if (!data.length) throw new FormError('bad_file', 'That file is empty. Choose another one.');
  if (data.length > MAX_BYTES) throw new FormError('file_too_large', 'That file is over 10 MB. Choose a smaller one.');
  const path = folder('resume');
  writeAtomic(join(path, name), data);
  for (const other of readdirSync(path)) {
    // Macs treat "CV.pdf" and "cv.pdf" as the same file.
    if (other.toLowerCase() !== name.toLowerCase()) rmSync(join(path, other), { force: true });
  }
  return getResume();
}

/**
 * Saves a résumé the Bot was given. Whatever is saved here gets sent to employers, so this takes
 * only documents, never plain text or anything from a hidden folder, where secrets are kept.
 * @param {string} path
 */
export function saveResumeFrom(path) {
  const given = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
  if (!isAbsolute(given)) throw new FormError('bad_file', 'Send the full path to the file.');
  let real;
  try {
    real = realpathSync(given);
  } catch {
    throw new FormError('bad_file', "Form can't open that file. Check the path, or call open_setup so the Applicant can add it.");
  }
  if (real.split(sep).some((part) => part.startsWith('.')) || !/\.(pdf|docx?|rtf)$/i.test(real)) {
    throw new FormError('bad_file', 'Form only takes a PDF, Word or RTF file from an ordinary folder. For anything else, call open_setup so the Applicant can add it.');
  }
  const { size } = statSync(real);
  if (size > MAX_BYTES) throw new FormError('file_too_large', 'That file is over 10 MB. Choose a smaller one.');
  return saveResume(basename(given), readFileSync(real));
}
