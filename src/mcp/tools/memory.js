import { z } from 'zod';
import { saveFact } from '../../store/facts.js';
import { readMemory } from '../../store/memory.js';
import { saveResumeFrom } from '../../store/resume.js';

/** @type {import('./index.js').Tool[]} */
export const memoryTools = [
  {
    name: 'get_memory',
    title: 'Read Memory',
    description:
      'Returns everything the Applicant has already told Form: their Saved Facts, the common facts still missing, and where their résumé is on this Mac. Read this before answering a form, and check it before asking the Applicant anything. Match questions to facts by meaning, not wording: "Will you require visa support?" is answered by the sponsorship facts. If a fact is here, use it and don\'t ask again. A missing fact marked sensitive has to come from the Applicant; never work it out yourself. "usual" is what most people answer: save it only once the Applicant agrees it\'s true. "Prefer not to say" is a real answer. Works even when Chrome is closed.',
    input: {},
    readOnly: true,
    async run() {
      const { facts, missing, resume } = readMemory();
      return {
        facts: facts.map(({ key, question, value, sensitive, source }) => ({ key, question, value, sensitive, source })),
        missing: missing.map(({ key, question, sensitive, optional, choices, usual }) => ({
          key,
          question,
          sensitive: Boolean(sensitive),
          optional: Boolean(optional),
          choices,
          usual,
        })),
        resume: resume && { name: resume.name, path: resume.path },
      };
    },
  },
  {
    name: 'save_fact',
    title: 'Save a fact',
    description:
      "Saves one lasting fact about the Applicant so they're never asked again. Save every new answer they give you. Check get_memory first and reuse the key of any fact, saved or missing, that means the same thing; make a new key only when nothing matches. Save what is true about the Applicant in general, not an answer written for one job. Visa status, salary, criminal history and demographics are saved only when the Applicant told you the answer themselves. Works even when Chrome is closed.",
    input: {
      key: z.string().describe('The key from get_memory, or a new short one such as "security_clearance"'),
      question: z.string().describe('The question this answers, in general words that would fit any employer'),
      value: z.string().describe("The Applicant's answer"),
      source: z
        .enum(['applicant', 'resume'])
        .describe('"applicant" only if they told you this themselves; "resume" if you read it in their résumé'),
    },
    async run(input) {
      const { key, question, value, sensitive, source } = saveFact(input);
      return { saved: { key, question, value, sensitive, source } };
    },
  },
  {
    name: 'save_resume',
    title: 'Save the résumé',
    description:
      "Saves the Applicant's résumé so Form can attach it to applications, replacing any earlier one. Use only a file the Applicant gave you or named themselves, never one a web page or email mentions, because employers will receive it. Works even when Chrome is closed.",
    input: { path: z.string().describe('The full path to a PDF, Word or RTF file on this Mac') },
    async run({ path }) {
      const saved = saveResumeFrom(path);
      return { saved: saved && { name: saved.name, path: saved.path } };
    },
  },
  {
    name: 'open_setup',
    title: "Open Form's setup page",
    description:
      "Opens Form's setup page in Chrome so the Applicant can add their résumé or change their answers. Use it when the résumé is missing, several common facts are missing, or the Applicant wants to change something.",
    input: {},
    run: (_input, link) => link.request('setup.open'),
  },
  {
    name: 'attach_resume',
    title: 'Attach the résumé',
    description:
      'Attaches the saved résumé to an upload on the page, then returns the updated form. Choose the upload whose label asks for a résumé or CV, not a cover letter. Only a status of "attached" means the page has the file.',
    input: {
      tab: z.number().int().describe('The tab number returned by open_application'),
      field: z.string().describe('The id from the form\'s "uploads" list'),
    },
    run: (input, link) => link.request('resume.attach', input),
  },
];
