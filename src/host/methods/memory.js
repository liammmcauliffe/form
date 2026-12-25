/** Memory and settings for Form's own pages, and attaching the résumé to a page. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { FormError } from '../../../extension/shared/peer.js';
import { removeFact, saveFact } from '../../store/facts.js';
import { readMemory } from '../../store/memory.js';
import { getResume, saveResume } from '../../store/resume.js';
import { readSettings, saveSettings } from '../../store/settings.js';
import { applicantOnly } from '../applicant-only.js';

/** Chrome takes at most 1 MB per message, and base64 makes files a third larger. */
const CHUNK_BYTES = 512 * 1024;

/** @type {import('./index.js').HostMethods} */
export const memoryMethods = {
  'memory.read': applicantOnly(() => {
    const { facts, resume } = readMemory();
    return { facts, resume };
  }),
  'memory.save': applicantOnly(({ key, question, value }) => saveFact({ key, question, value, source: 'applicant' })),
  'memory.remove': applicantOnly(({ key }) => removeFact(key)),
  'resume.save': applicantOnly(({ name, data }) => saveResume(name, Buffer.from(data, 'base64'))),

  'settings.read': () => readSettings(),
  'settings.save': applicantOnly((changes) => saveSettings(changes)),

  async 'resume.attach'({ tab, field }, { extension }) {
    const resume = getResume();
    if (!resume) {
      throw new FormError('no_resume', "There's no résumé yet. Call open_setup and ask the Applicant to add one.");
    }
    const data = readFileSync(resume.path);
    const transfer = randomUUID();
    for (let start = 0; start < data.length; start += CHUNK_BYTES) {
      const chunk = data.subarray(start, start + CHUNK_BYTES).toString('base64');
      await extension('internal.file.chunk', { transfer, chunk });
    }
    return extension('internal.file.attach', { transfer, tab, field, name: resume.name, type: resume.type });
  },
};
