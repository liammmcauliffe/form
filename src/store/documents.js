/** The Applicant's résumé, and the other documents employers may ask for. Each keeps its original name. */
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { DOCUMENT_KINDS, guessKind } from '../../extension/shared/documents.js';
import { FormError } from '../../extension/shared/peer.js';
import { formHome } from '../shared/paths.js';
import { folder, readJson, writeAtomic } from './files.js';

/** @typedef {import('../../extension/shared/documents.js').DocumentKind} DocumentKind */
/** @typedef {{name: string, path: string, size: number, type: string, updatedAt: string}} StoredFile */

const MAX_BYTES = 10 * 1024 * 1024;
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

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
    .replace(/[. ]+$/, '')
    .trim();
  const ending = extname(name);
  if (!TYPES[ending.toLowerCase()]) {
    throw new FormError('bad_file', 'Choose a PDF, Word, RTF or plain text file.');
  }
  let stem = name.slice(0, -ending.length).replace(/[. ]+$/, '');
  const device = stem.split('.')[0].replace(/[ ]+$/, '');
  if (RESERVED.test(device)) stem = `_${stem}`;
  return `${[...stem].slice(0, 120).join('')}${ending}`;
}

/** Every document in one of Form's folders, newest first. @param {string} path @returns {StoredFile[]} */
const filesIn = (path) =>
  readdirSync(path)
    .filter((name) => !name.startsWith('.') && TYPES[extname(name).toLowerCase()])
    .map((name) => ({ name, stats: statSync(join(path, name)) }))
    .sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs)
    .map(({ name, stats }) => ({
      name,
      path: join(path, name),
      size: stats.size,
      type: TYPES[extname(name).toLowerCase()],
      updatedAt: stats.mtime.toISOString(),
    }));

/** @param {Buffer} data */
function checkSize(data) {
  if (!data.length) throw new FormError('bad_file', 'That file is empty. Choose another one.');
  if (data.length > MAX_BYTES) throw new FormError('file_too_large', 'That file is over 10 MB. Choose a smaller one.');
}

// The résumé: there is only ever one.

export const getResume = () => filesIn(folder('resume'))[0] ?? null;

/** Replaces the résumé. @param {string} original @param {Buffer} data */
export function saveResume(original, data) {
  const given = safeName(String(original));
  checkSize(data);
  const path = folder('resume');
  const name = readdirSync(path).find((file) => file.toLowerCase() === given.toLowerCase()) ?? given;
  writeAtomic(join(path, name), data);
  for (const other of readdirSync(path)) {
    if (other !== name) rmSync(join(path, other), { force: true });
  }
  return getResume();
}

// The other documents. Their names tell them apart, and their kinds are kept beside them.

const kindsFile = () => join(formHome(), 'documents.json');

/** @returns {Record<string, DocumentKind>} */
const readKinds = () => readJson(kindsFile()) ?? {};

/** @param {string} name @param {DocumentKind | undefined} kind */
function writeKind(name, kind) {
  const { [name]: _old, ...others } = readKinds();
  writeAtomic(kindsFile(), JSON.stringify(kind ? { ...others, [name]: kind } : others, null, 2));
}

/** Form used to keep a single transcript, in a folder of its own. */
function bringTranscript() {
  const old = join(formHome(), 'transcript');
  if (!existsSync(old)) return;
  for (const { name, path } of filesIn(old)) {
    const target = join(folder('documents'), name);
    if (existsSync(target)) return;
    renameSync(path, target);
    writeKind(name, 'transcript');
  }
  // It stays if anything is left inside.
  try {
    rmdirSync(old);
  } catch {}
}

/** @returns {(StoredFile & {kind: DocumentKind})[]} */
export function listDocuments() {
  bringTranscript();
  const kinds = readKinds();
  return filesIn(folder('documents'))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map((file) => ({ ...file, kind: kinds[file.name] ?? guessKind(file.name) }));
}

/** @param {string} name */
export function findDocument(name) {
  const wanted = String(name).normalize('NFC');
  const found = listDocuments().find((file) => file.name.normalize('NFC') === wanted);
  if (!found) throw new FormError('no_document', `There's no saved document called "${name}". get_memory lists the ones there are.`);
  return found;
}

/** Adds a document, or replaces the one with the same name. @param {string} original @param {Buffer} data @param {DocumentKind} [kind] */
export function saveDocument(original, data, kind) {
  const given = safeName(String(original));
  checkSize(data);
  const name = listDocuments().find((file) => file.name.toLowerCase() === given.toLowerCase())?.name ?? given;
  writeAtomic(join(folder('documents'), name), data);
  if (kind) sortDocument(name, kind);
  return findDocument(name);
}

/** Says what kind of document it is, when its name doesn't. @param {string} name @param {DocumentKind} kind */
export function sortDocument(name, kind) {
  if (!DOCUMENT_KINDS.some((known) => known.kind === kind)) throw new FormError('bad_kind', "Form doesn't know that kind of document.");
  const file = findDocument(name);
  writeKind(file.name, kind);
  return { ...file, kind };
}

/** @param {string} name */
export function removeDocument(name) {
  const file = findDocument(name);
  rmSync(file.path, { force: true });
  writeKind(file.name, undefined);
  return listDocuments();
}

/**
 * Reads a file the Bot was given or wrote. It gets sent to employers, so this takes only
 * documents, never plain text or anything from a hidden folder, where secrets are kept.
 * @param {string} path
 */
export function readDocument(path) {
  const given = path === '~'
    ? homedir()
    : path.startsWith('~/') || path.startsWith('~\\')
      ? join(homedir(), ...path.slice(2).split(/[\\/]/))
      : path;
  if (!isAbsolute(given)) throw new FormError('bad_file', 'Send the full path to the file.');
  let real;
  try {
    real = realpathSync(given);
  } catch {
    throw new FormError('bad_file', "Form can't open that file. Check the path, or call open_memory so the Applicant can add it.");
  }
  if (/(?:^|[\\/])\./.test(real) || !/\.(pdf|docx?|rtf)$/i.test(real)) {
    throw new FormError('bad_file', 'Form only takes a PDF, Word or RTF file from an ordinary folder. For anything else, call open_memory so the Applicant can add it.');
  }
  const { size } = statSync(real);
  if (size > MAX_BYTES) throw new FormError('file_too_large', 'That file is over 10 MB. Choose a smaller one.');
  const name = safeName(basename(given));
  return { name, type: TYPES[extname(name).toLowerCase()], data: readFileSync(real) };
}
