import { readFileSync } from 'node:fs';

/** Form's version, as in package.json. @type {string} */
export const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
