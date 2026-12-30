/** The private link that lets the Applicant deal with waiting applications from another device. */
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { hasOlderExtension } from '../shared/older-extension.js';
import { ensureFormHome } from '../shared/paths.js';
import { readJson, writeAtomic } from './files.js';
import { readSettings } from './settings.js';

const SITE = 'https://applywithform.com/live';
const path = () => join(ensureFormHome(), 'live.json');

/** `secret` is 32 random bytes: whoever has them can see and answer what's waiting. `computer` tells this one apart. */
function saved() {
  const found = readJson(path());
  if (/^[\w-]{43}$/.test(found?.secret) && /^[0-9a-f]{8}$/.test(found?.computer)) return /** @type {{secret: string, computer: string}} */ (found);
  return write(randomBytes(4).toString('hex'));
}

/** @param {string} computer */
function write(computer) {
  const created = { secret: randomBytes(32).toString('base64url'), computer };
  writeAtomic(path(), JSON.stringify(created));
  return created;
}

/** The part after # never leaves the browser that opens it. An older Extension can't answer it. @returns {string | undefined} */
export const liveLink = () => (readSettings().phoneLink && !hasOlderExtension() ? `${process.env.FORM_LIVE_SITE || SITE}#${saved().secret}` : undefined);

/** The Bot passes the link on, but what's behind it is only the Applicant's to use. @param {string} url */
export function isLiveLink(url) {
  const { origin, pathname } = new URL(process.env.FORM_LIVE_SITE || SITE);
  if (!URL.canParse(url)) return false;
  const asked = new URL(url);
  return asked.origin === origin && asked.pathname.replace(/\/$/, '') === pathname.replace(/\/$/, '');
}

/** What the Extension needs to answer that link. Tests set FORM_RELAYS, so they never leave this computer. */
export function liveDetails() {
  const { secret, computer } = saved();
  const link = liveLink();
  const relays = process.env.FORM_RELAYS;
  if (!link || relays === 'none') return { on: false, computer, ...(link && { link }) };
  return { on: true, secret, computer, link, name: hostname().replace(/\.local$/, ''), ...(relays && { relays: relays.split(','), stun: false }) };
}

/** Makes every earlier link useless. */
export function replaceLiveLink() {
  write(saved().computer);
  return liveDetails();
}
