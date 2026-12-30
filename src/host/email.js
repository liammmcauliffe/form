/** Picks the one emailed code or link a job is waiting for, so the Bot never sees other mail. */

/** @typedef {{id: string, from: string, name: string, subject: string, text: string, at: number}} Message */

/** An older message is for an earlier try. */
export const FRESH_MS = 20 * 60_000;

/** Sites that run applications for many employers, and the addresses they send from. */
const SERVICES = [
  'greenhouse.io', 'greenhouse-mail.io', 'myworkday.com', 'myworkdayjobs.com', 'myworkdaysite.com', 'workday.com',
  'ashbyhq.com', 'lever.co', 'smartrecruiters.com', 'icims.com', 'successfactors.com', 'successfactors.eu', 'sapsf.com',
  'sapsf.eu', 'taleo.net', 'oraclecloud.com', 'adp.com', 'workable.com', 'workablemail.com', 'bamboohr.com', 'jobvite.com',
  'avature.net', 'eightfold.ai', 'ultipro.com', 'ukg.com', 'phenompeople.com', 'rippling.com', 'paylocity.com', 'dayforcehcm.com',
];

const ENTITIES = /** @type {Record<string, string>} */ ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' });

/** @param {string} text */
const plain = (text) => text
  .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (whole, decimal, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole;
    const point = decimal ? Number(decimal) : parseInt(hex, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  })
  .replace(/\s+/g, ' ').trim();

/** Reads Gmail's list of unread messages. @param {string} feed @returns {Message[]} */
export function readFeed(feed) {
  return [...feed.matchAll(/<entry>([^]*?)<\/entry>/g)].map(([, entry]) => {
    const part = (/** @type {string} */ name) => plain(new RegExp(`<${name}(?:\\s[^>]*)?>([^]*?)</${name}>`).exec(entry)?.[1] ?? '');
    const address = plain(/<link\b[^>]*\bhref="([^"]*)"/.exec(entry)?.[1] ?? '');
    return {
      id: /[?&]message_id=([0-9a-f]+)/i.exec(address)?.[1] ?? '',
      from: part('email').toLowerCase(),
      name: part('name'),
      subject: part('title'),
      text: part('summary'),
      at: Date.parse(part('issued') || part('modified')),
    };
  }).filter(({ id, from, at }) => id && from && !Number.isNaN(at));
}

/** The part of an address somebody registers: "jobs.acme.co.uk" gives "acme.co.uk". @param {string} host */
export function siteOf(host) {
  const parts = host.toLowerCase().split('.');
  const isPaired = parts.length > 2 && parts.at(-1)?.length === 2 && /^(?:co|com|org|net|ac|gov|edu)$/.test(parts.at(-2) ?? '');
  return parts.slice(isPaired ? -3 : -2).join('.');
}

const workday = ['myworkday.com', 'myworkdayjobs.com', 'myworkdaysite.com', 'workday.com'];
const providers = [workday, ['greenhouse.io', 'greenhouse-mail.io'], ['workable.com', 'workablemail.com'],
  ['successfactors.com', 'successfactors.eu', 'sapsf.com', 'sapsf.eu'], ['ultipro.com', 'ukg.com']];

/** Sites that can send indistinguishable codes share one turn. @param {string} page */
export function mailService(page) {
  const { hostname, pathname } = new URL(page);
  const site = siteOf(hostname);
  if (/\/CandidateExperience\/|\/sites\/[^/]+\/job\/[^/]+\/apply/i.test(pathname)) return 'oraclecloud.com';
  return providers.find(group => group.includes(site))?.[0] ?? site;
}

/**
 * Whether a message could come from the site a job is on. A job on an applications service can
 * also get mail from the employer named in its address, such as "/acme/jobs/1" and acme.com.
 * @param {Message} message @param {string} page
 */
export function isFromSite({ from }, page) {
  if (!URL.canParse(page)) return false;
  const { hostname, pathname } = new URL(page);
  const sender = siteOf(from.split('@').at(-1) ?? '');
  const site = siteOf(hostname);
  // A recent message from another tenant is not evidence for this application.
  // Shared Workday shards put the employer in /recruiting/<tenant>/<site>/...
  const tenant = site === 'myworkdaysite.com' && /^wd\d+\./.test(hostname)
    ? /^\/recruiting\/([^/]+)\//i.exec(pathname)?.[1].toLowerCase()
    : hostname.split('.')[0].toLowerCase();
  const mailbox = from.split('@')[0].toLowerCase();
  if (workday.includes(sender) && !/^(?:no-?reply|notifications?|careers?|recruiting)$/.test(mailbox)) {
    if (workday.includes(site)) return mailbox === tenant;
    return pathname.toLowerCase().split('/').includes(mailbox) || site.split('.')[0] === mailbox;
  }
  if (sender === site) return true;
  if (SERVICES.includes(sender)) {
    if (providers.some((group) => group.includes(sender) && group.includes(site))) return true;
    if (/\/CandidateExperience\/|\/sites\/[^/]+\/job\/[^/]+\/apply/i.test(pathname)) return sender === 'oraclecloud.com';
    return false;
  }
  if (!SERVICES.includes(site)) return false;
  const employer = sender.split('.')[0].replaceAll('-', '');
  const names = [...hostname.split('.').slice(0, -2), ...pathname.split('/')].map((name) => name.toLowerCase().replace(/[^a-z0-9]/g, ''));
  return employer.length > 2 && names.includes(employer);
}

/** @param {Message[]} messages @param {string} page @param {number} [now] newest first */
export const messagesFor = (messages, page, now = Date.now()) => messages
  .filter((message) => now - message.at < FRESH_MS && isFromSite(message, page))
  .sort((a, b) => b.at - a.at);

const WORD = '(?:code|pin|passcode|one-time password)';
const looksLikeCode = (/** @type {string} */ text) => /\d/.test(text) || /^[A-Z]+$/.test(text) || /[a-z][A-Z]|[A-Z].*[A-Z]/.test(text);

/** Finds the code in a message's words. @param {string} text */
export function findCode(text) {
  const tidy = text.replace(/\s+/g, ' ');
  const after = [...tidy.matchAll(new RegExp(`\\b${WORD}\\b[^:]{0,120}?(?::|\\bis\\b)\\s*([A-Za-z0-9]{4,12})\\b`, 'gi'))];
  const before = [...tidy.matchAll(new RegExp(`\\b([A-Za-z0-9]{4,12}) is your\\b.{0,40}\\b${WORD}\\b`, 'gi'))];
  const near = [...tidy.matchAll(new RegExp(`\\b${WORD}\\b.{0,120}?\\b(\\d{4,8})\\b`, 'gi'))];
  const identity = /\b(?:confirm|verify) your identity\b.{0,120}?\b(\d{6})\b/i.exec(tidy);
  return [...after, ...before, ...near, ...(identity ? [identity] : [])].map((match) => match[1]).find(looksLikeCode);
}

/** Gmail can send a link by way of Google first. @param {string} link */
export function realLink(link) {
  if (!URL.canParse(link)) return '';
  const url = new URL(link);
  const inside = url.hostname === 'www.google.com' && url.pathname === '/url' ? url.searchParams.get('q') : null;
  return inside ?? link;
}

const RECEIPTS = [
  /\bthank(?:s| you)\b.{0,40}\b(?:applying|(?:your|the) (?:job )?application|submitting)\b/i,
  /\b(?:application|submission)\b.{0,60}\b(?:received|submitted|confirmed|confirmation|successful|complete)\b/i,
  /\b(?:received|confirm(?:ing|ation of)?|confirmation:?)\b.{0,40}\b(?:application|submission)\b/i,
  /\byou(?:['’]ve| have)? (?:just |now )?(?:successfully )?applied\b/i,
];
/** Said anywhere, these mean the application still needs something, or that the message is about something else. */
const NOT_RECEIPT = /\b(?:incomplete|unfinished|not (?:yet )?(?:been )?(?:completed?|submitted|received|finished)|(?:has|was|is|did|could)n['’]?t (?:yet )?(?:been )?(?:completed?|submit(?:ted)?|received?|finish(?:ed)?|go through)|finish|start(?:ing|ed) (?:your|an|the) (?:job )?application|(?:complete|continue|resume|return to) (?:your|the) (?:job )?application|to (?:complete|submit|finish)|(?:before|once|until|when|after|if) you(?:['’]ve| have)? (?:appl(?:y|ied) (?:for|to)|submit(?:ted)?|completed?|send|sent)|reminder|draft|expir(?:es?|ed|ing)|unable to|almost|verify your|reset your|job alerts?)\b/i;
/** "If your application is selected" and "once we review it" come after a receipt, but aren't one. */
const CONDITION = /\b(?:before|once|until|when|after|if|unless|as soon as)\b/i;

/** Whether a message says an application arrived, rather than that it still needs something. @param {Message} message */
export const isReceipt = ({ subject, text }) => {
  const words = `${subject}. ${text}`;
  return !NOT_RECEIPT.test(words) && words.split(/(?<=[.!?])\s+/).some((sentence) => RECEIPTS.some((receipt) => {
    const match = receipt.exec(sentence);
    return match && !CONDITION.test(sentence.slice(0, match.index + match[0].length));
  }));
};

/** Said beside a receipt, these can mean that the same message also brings a code or a link. */
const MAY_BRING = /\b(?:codes?|pin|pass(?:code|word)s?|one.time|identity|(?:re)?verif\w*|(?:re)?activat\w*|validat\w*|regist\w*|accounts?|links?|click\w*|(?:confirm|check) (?:your|the|this|that) (?!(?:job )?application\b|submission\b)\w+|(?:one|last|final) (?:more |last |final )?(?:step|thing)|action (?:is )?(?:required|needed))\b/i;

/**
 * Whether a message reads as a receipt and nothing more. The inbox list only has the start of a
 * message, so a code can still be further down.
 * @param {Message} message
 */
export const isOnlyReceipt = (message) => isReceipt(message) && !MAY_BRING.test(`${message.subject}. ${message.text}`);

const bare = (/** @type {string} */ text) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
const spaced = (/** @type {string} */ text) => ` ${text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** Words in an address that name no employer. */
const NOT_EMPLOYER = /^(?:www|jobs?|job-?boards?|boards?|careers?|apply|embed|search|recruiting|en|us|en-us|wd\d+|\d+)$/i;

/**
 * The email in which the employer says it got an application, going only by the inbox list. It
 * has to have come after submit was pressed, and to be from this employer: Form can have
 * several applications open on one service, so a service's own address isn't enough.
 * @param {Message[]} messages
 * @param {{pressedAt: number, pages: string[], employer?: string}} application `pages` are the addresses the application was on
 */
export function findReceipt(messages, { pressedAt, pages, employer = '' }) {
  const company = employer.replace(/[,.]? (?:inc|llc|ltd|corp|corporation|co|company|plc|gmbh)\.?$/i, '').trim();
  const known = pages.filter((page) => URL.canParse(page));
  const slugs = known.flatMap((page) => {
    const { hostname, pathname } = new URL(page);
    return SERVICES.includes(siteOf(hostname)) ? [hostname.split('.')[0], pathname.split('/')[1] ?? ''] : [];
  }).filter((name) => name.length > 3 && !NOT_EMPLOYER.test(name)).map(bare);
  return messages
    // The two clocks can differ a little.
    .filter((message) => message.at >= pressedAt - 60_000)
    .sort((a, b) => b.at - a.at)
    .find((message) => {
      if (!isReceipt(message)) return false;
      const sender = siteOf(message.from.split('@').at(-1) ?? '');
      const said = `${message.name} ${message.subject}. ${message.text}`;
      const isNamed = (bare(company).length > 1 && spaced(said).includes(spaced(company))) || slugs.some((slug) => bare(said).includes(slug));
      if (!SERVICES.includes(sender)) {
        return known.some((page) => isFromSite(message, page)) || (bare(company).length > 2 && bare(sender.split('.')[0]) === bare(company)) || isNamed;
      }
      // Workday gives each employer a mailbox of its own.
      const mailbox = bare(message.from.split('@')[0]);
      return isNamed || (/^(?:myworkday(?:jobs|site)?|workday)\.com$/.test(sender) && slugs.includes(mailbox));
    });
}
