/** The kinds of document an employer may ask for besides the résumé, and how Form guesses which one a file is. */

/** @typedef {'transcript' | 'cover_letter' | 'certificate' | 'reference' | 'writing_sample' | 'portfolio' | 'other'} DocumentKind */

/** @type {{kind: DocumentKind, label: string, words?: RegExp}[]} The first whose words fit the file's name wins. */
export const DOCUMENT_KINDS = [
  { kind: 'transcript', label: 'Transcript', words: /transcript|academic record|grade report/i },
  { kind: 'reference', label: 'Reference letter', words: /recommendation|\breferences?\b|\brec letter/i },
  { kind: 'cover_letter', label: 'Cover letter', words: /cover ?letter|motivation letter|letter of (interest|intent|motivation)/i },
  { kind: 'certificate', label: 'Certificate or award', words: /certificat|\bcert\b|diploma|\bawards?\b|honou?rs?\b|dean.?s list/i },
  { kind: 'writing_sample', label: 'Writing sample', words: /writing sample|\bessay\b/i },
  { kind: 'portfolio', label: 'Portfolio', words: /portfolio|work samples?/i },
  { kind: 'other', label: 'Something else' },
];

/** @param {string} name @returns {DocumentKind} */
export function guessKind(name) {
  const words = name.replace(/\.\w+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ');
  return DOCUMENT_KINDS.find((known) => known.words?.test(words))?.kind ?? 'other';
}
