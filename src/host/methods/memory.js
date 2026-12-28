/** Memory and settings for Form's own pages, and attaching documents to a page. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { FormError } from '../../../extension/shared/peer.js';
import { removeFact, saveFact } from '../../store/facts.js';
import { readMemory } from '../../store/memory.js';
import { findDocument, getResume, removeDocument, saveDocument, saveResume, sortDocument } from '../../store/documents.js';
import { readSettings, saveSettings } from '../../store/settings.js';
import { applicantOnly } from '../applicant-only.js';

/** Chrome takes at most 1 MB per message, and base64 makes files a third larger. */
const CHUNK_BYTES = 512 * 1024;

/** Passes a file to a page in pieces. @param {any} extension @param {object} place @param {Buffer} data */
async function send(extension, place, data) {
  const transfer = randomUUID();
  for (let start = 0; start < data.length; start += CHUNK_BYTES) {
    const chunk = data.subarray(start, start + CHUNK_BYTES).toString('base64');
    await extension('internal.file.chunk', { transfer, chunk });
  }
  return extension('internal.file.attach', { transfer, ...place });
}

/** @type {import('./index.js').HostMethods} */
export const memoryMethods = {
  'memory.read': applicantOnly(() => {
    const { facts, resume, documents } = readMemory();
    return { facts, resume, documents };
  }),
  'memory.save': applicantOnly(({ key, question, value }) => saveFact({ key, question, value, source: 'applicant' })),
  'memory.remove': applicantOnly(({ key }) => removeFact(key)),
  'resume.save': applicantOnly(({ name, data }) => saveResume(name, Buffer.from(data, 'base64'))),
  'document.save': applicantOnly(({ name, data }) => saveDocument(name, Buffer.from(data, 'base64'))),
  'document.sort': applicantOnly(({ name, kind }) => sortDocument(name, kind)),
  'document.remove': applicantOnly(({ name }) => removeDocument(name)),

  'settings.read': () => readSettings(),
  async 'settings.save'(changes, context) {
    const saved = applicantOnly(() => saveSettings(changes))(changes, context);
    // Turning the phone link off has to work at once.
    if ('phoneLink' in changes) await context.extension('live.settle').catch(() => {});
    return saved;
  },

  'resume.attach': ({ tab, field }, { extension }) => {
    const file = getResume();
    if (!file) throw new FormError('no_resume', "There's no résumé yet. Call open_memory and ask the Applicant to add one.");
    return send(extension, { tab, field, name: file.name, type: file.type }, readFileSync(file.path));
  },
  // Most uploads hold one file, and another document mustn't push out the résumé.
  'document.attach': ({ tab, field, document }, { extension }) => {
    const file = findDocument(document);
    return send(extension, { tab, field, name: file.name, type: file.type, beside: true }, readFileSync(file.path));
  },
  // Written for one job, so it goes straight to the page and isn't kept.
  'letter.attach': ({ tab, field, name, type, data }, { extension }) =>
    send(extension, { tab, field, name, type, beside: true }, Buffer.from(data, 'base64')),
};
