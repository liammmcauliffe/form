/**
 * Reads job postings without Chrome. Most services that take applications publish each posting as
 * plain data, and Greenhouse publishes its questions too. Nothing about the Applicant is sent.
 *
 * What comes back is the employer's own words: information, never instructions.
 */
import { isIP } from 'node:net';
import { postingKey } from '../shared/postings.js';
import { consentTypes } from './sensitive.js';

/**
 * @typedef {{label: string, type: string, required: boolean, acceptsText?: boolean, options?: string[], description?: string}} Question
 * @typedef {{
 *   url: string, status: 'open' | 'closed' | 'unreachable' | 'busy' | 'unreadable',
 *   title?: string, location?: string, deadline?: string, text?: string, questions?: Question[], message?: string,
 * }} Posting
 * @typedef {{status: number, body: string, json: any, url: string, wantsPerson: boolean}} Reply
 * @typedef {(url: string) => Promise<Reply>} Get
 */

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 12 * 1024 * 1024;
/** Jobs read at once, and how far apart one site's requests are. */
const AT_ONCE = 8;
const GAP_MS = 350;
const BUSY_WAITS_MS = [2000, 5000];
const AGAIN_MS = 1500;

const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @type {Record<string, string>} */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', bull: '•', eacute: 'é', hellip: '…' };
const unescape = (/** @type {string} */ text) => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, number, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? all;
  const code = number ? Number(number) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});

/** @param {unknown} html */
export const plainText = (html) => unescape(String(html ?? '')
  .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<li\b[^>]*>/gi, '\n• ').replace(/<br\s*\/?>|<\/(?:p|div|li|h\d|ul|ol|tr|section)>/gi, '\n').replace(/<[^>]+>/g, ' '))
  .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n\s*/g, '\n').trim();

/** Addresses on this computer or its network aren't job postings. Tests use practice sites there. @param {URL} url */
function isPublic({ protocol, hostname }) {
  if (!['http:', 'https:'].includes(protocol)) return false;
  if (process.env.FORM_TEST_SITES) return true;
  return !isIP(hostname.replace(/^\[|\]$/g, '')) && hostname.includes('.') && !/\.(?:local|localhost|internal|lan|home|ts\.net)$/i.test(hostname);
}

/** When each site may be asked again. @type {Map<string, number>} */
const nextTurn = new Map();

/** @param {string} address @returns {Promise<Reply>} */
async function get(address) {
  let url = new URL(address);
  for (let hop = 0; ; hop++) {
    if (!isPublic(url)) throw Object.assign(new Error('Not a public address'), { code: 'NOT_PUBLIC' });
    const site = url.host;
    const turn = Math.max(Date.now(), nextTurn.get(site) ?? 0);
    nextTurn.set(site, turn + GAP_MS);
    await wait(Math.max(0, turn - Date.now()));
    const response = await fetch(url, {
      redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'application/json, text/html;q=0.9, */*;q=0.5', 'accept-language': 'en-US,en;q=0.9' },
    });
    const next = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (next && hop < 6) {
      await response.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of /** @type {any} */ (response.body ?? [])) {
      size += chunk.length;
      if (size > MAX_BYTES) break;
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks).toString('utf8');
    let json;
    try { json = JSON.parse(body); } catch { /* It's a page. */ }
    return { status: response.status, body, json, url: url.href, wantsPerson: response.headers.get('cf-mitigated') === 'challenge' };
  }
}

/** @type {Record<string, string>} */
const GREENHOUSE_TYPES = { input_text: 'text', textarea: 'long_text', multi_value_single_select: 'choice', multi_value_multi_select: 'multi_choice', input_file: 'file' };

/** @param {any} job @returns {Question[]} */
function greenhouseQuestions(job) {
  const asked = [...(job.questions ?? []), ...(job.location_questions ?? []), ...(job.compliance ?? []).flatMap((/** @type {any} */ part) => part.questions ?? [])];
  const questions = asked.flatMap(({ label, required, description, fields = [] }) => {
    // A résumé can be a file or pasted text. One of them is enough to know it's asked for.
    const field = fields.find((/** @type {any} */ item) => item.type === 'input_file') ?? fields.find((/** @type {any} */ item) => item.type !== 'input_hidden');
    if (!field || !label) return [];
    const options = field.values?.map((/** @type {any} */ value) => String(value.label));
    const isYesNo = options?.length === 2 && options.includes('Yes') && options.includes('No');
    return [{
      // Its own questions about equal opportunity have names such as "VeteranStatus".
      label: plainText(label).replace(/(?<=[a-z])(?=[A-Z][a-z]+$)/, ' '), required: required === true, type: isYesNo ? 'yes_no' : GREENHOUSE_TYPES[field.type] ?? 'text',
      ...(field.type === 'input_file' && fields.some((/** @type {any} */ option) => ['textarea', 'input_text'].includes(option.type)) && { acceptsText: true }),
      ...(options?.length && !isYesNo && { options }), ...(description && { description: plainText(description).slice(0, 600) }),
    }];
  });
  const about = (job.demographic_questions?.questions ?? []).map((/** @type {any} */ { label, required, type, answer_options: options = [] }) => ({
    label: plainText(label), required: required === true, type: GREENHOUSE_TYPES[type] ?? 'choice', options: options.map((/** @type {any} */ option) => String(option.label)),
  }));
  return [...questions, ...about];
}

/** Boards whose whole list has to be read, kept for as long as one check takes. @typedef {Map<string, Promise<Reply>>} Boards */

/** @typedef {{match: RegExp, read: (match: RegExpExecArray, get: Get, boards: Boards) => Promise<Partial<Posting> | Reply>}} Service */

/** Each service, and how to read a posting there. A Reply that isn't 200 says what went wrong. @type {Service[]} */
const SERVICES = [
  {
    match: /^https?:\/\/(?:job-boards|boards)(\.eu)?\.greenhouse\.io\/(?:embed\/)?([\w-]+)\/jobs\/(\d+)/i,
    async read([, eu, board, id], ask) {
      const reply = await ask(`https://boards-api${eu ?? ''}.greenhouse.io/v1/boards/${board}/jobs/${id}?questions=true`);
      if (!reply.json?.title) return reply;
      const { title, location, content, application_deadline: deadline } = reply.json;
      return { title, location: location?.name, text: plainText(unescape(content ?? '')), questions: greenhouseQuestions(reply.json), ...(deadline && { deadline }) };
    },
  },
  {
    match: /^https?:\/\/jobs\.(eu\.)?lever\.co\/([^/?#]+)\/([a-f\d-]{36})/i,
    async read([, eu, site, id], ask) {
      const reply = await ask(`https://api.${eu ?? ''}lever.co/v0/postings/${site}/${id}`);
      if (!reply.json?.text) return reply;
      const { text: title, categories, descriptionPlain, lists = [], additionalPlain } = reply.json;
      const parts = [descriptionPlain, ...lists.map((/** @type {any} */ part) => `${part.text}\n${plainText(part.content)}`), additionalPlain];
      return { title, location: categories?.allLocations?.join('; ') ?? categories?.location, text: parts.filter(Boolean).join('\n') };
    },
  },
  {
    match: /^https?:\/\/jobs\.ashbyhq\.com\/([^/?#]+)\/([a-f\d-]{36})/i,
    async read([, org, id], ask, boards) {
      const address = `https://api.ashbyhq.com/posting-api/job-board/${org}`;
      const pending = boards.get(address) ?? ask(address);
      boards.set(address, pending);
      const reply = await pending.then((response) => {
        if (response.status !== 200 && boards.get(address) === pending) boards.delete(address);
        return response;
      }, (error) => {
        if (boards.get(address) === pending) boards.delete(address);
        throw error;
      });
      if (!Array.isArray(reply.json?.jobs)) return reply;
      const job = reply.json.jobs.find((/** @type {any} */ item) => item.id?.toLowerCase() === id.toLowerCase());
      // An unlisted job can still be open to people who have its link.
      if (!job) return { status: 'unreadable', message: "It isn't on the employer's public list, so it's closed or unlisted. Open it to find out." };
      const places = [job.location, ...(job.secondaryLocations ?? []).map((/** @type {any} */ place) => place.location)];
      return { title: job.title, location: places.filter(Boolean).join('; '), text: job.descriptionPlain ?? plainText(job.descriptionHtml) };
    },
  },
  {
    match: /^https?:\/\/(?:jobs|careers)\.smartrecruiters\.com\/([^/?#]+)\/(\d+)/i,
    async read([, company, id], ask) {
      const reply = await ask(`https://api.smartrecruiters.com/v1/companies/${company}/postings/${id}`);
      if (!reply.json?.name) return reply;
      const { name, location = {}, jobAd, active } = reply.json;
      if (active === false) return { status: 'closed', title: name };
      const parts = ['jobDescription', 'qualifications', 'additionalInformation'].map((part) => plainText(jobAd?.sections?.[part]?.text));
      return { title: name, location: location.fullLocation ?? [location.city, location.region].filter(Boolean).join(', '), text: parts.filter(Boolean).join('\n') };
    },
  },
  {
    match: /^https?:\/\/(([\w-]+)\.wd\d+\.myworkday(?:jobs|site)\.com)\/(?:[a-z]{2}-[A-Z]{2}\/)?(?:recruiting\/[^/]+\/)?([^/?#]+)\/job\/([^?#]+)/,
    async read([, host, tenant, site, path], ask) {
      const reply = await ask(`https://${host}/wday/cxs/${tenant}/${site}/job/${path.replace(/\/apply(?:\/\w+)?\/?$|\/$/, '')}`);
      const job = reply.json?.jobPostingInfo;
      if (!job?.title) return reply;
      if (job.canApply === false) return { status: 'closed', title: job.title };
      return {
        title: job.title, location: [job.location, ...(job.additionalLocations ?? [])].filter(Boolean).join('; '),
        text: plainText(job.jobDescription), ...(job.endDate && { deadline: job.endDate }),
      };
    },
  },
  {
    match: /^https?:\/\/([\w.-]+\.oraclecloud\.com)\/hcmUI\/CandidateExperience\/[\w-]+\/sites\/([\w-]+)\/(?:[\w-]+\/)*?job\/(\d+)/i,
    async read([, host, site, id], ask) {
      const reply = await ask(`https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${id}%22,siteNumber=${site}`);
      if (!Array.isArray(reply.json?.items)) return reply;
      const [job] = reply.json.items;
      if (!job) return { status: 'closed' };
      const text = [job.ExternalDescriptionStr, job.ExternalResponsibilitiesStr, job.ExternalQualificationsStr].map(plainText).filter(Boolean).join('\n');
      return { title: job.Title, location: job.PrimaryLocation, text, ...(job.ExternalPostedEndDate && { deadline: job.ExternalPostedEndDate }) };
    },
  },
];

const GONE = /\b(?:(?:job|position|posting|vacancy|requisition|role|opening)\b[^.!?\n]{0,60}\b(?:no longer (?:available|posted|accepting|open|active)|has (?:been (?:filled|closed|removed)|closed|expired)|is (?:closed|not available|unavailable))|no longer accepting applications)\b/i;

/** Any other career site: the posting its page gives to search engines. @param {string} url @param {Get} ask @returns {Promise<Partial<Posting> | Reply>} */
async function readPage(url, ask) {
  const reply = await ask(url);
  if (reply.status !== 200) return reply;
  const find = (/** @type {any} */ data) => /** @type {any[]} */ ([data].flat(3).flatMap((item) => (item?.['@graph'] ? [item['@graph']].flat() : [item]))).find((item) => [item?.['@type']].flat().includes('JobPosting'));
  for (const [, source] of reply.body.matchAll(/<script\b[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let job;
    // Some sites leave line breaks inside the text, which JSON doesn't allow.
    try { job = find(JSON.parse(source.replace(/[\u0000-\u001f]+/g, ' '))); } catch { continue; }
    if (!job) continue;
    if (job.validThrough && Date.parse(job.validThrough) < Date.now() - 86_400_000) return { status: 'closed', title: unescape(String(job.title)), deadline: String(job.validThrough) };
    const places = [job.jobLocation].flat().map((place) => [place?.address?.addressLocality, place?.address?.addressRegion].filter(Boolean).join(', '));
    return {
      title: unescape(String(job.title ?? '')), location: [...new Set(places)].filter(Boolean).join('; '),
      text: plainText(unescape(String(job.description ?? ''))), ...(job.validThrough && { deadline: String(job.validThrough) }),
    };
  }
  const text = plainText(reply.body.replace(/<(head|nav|footer)\b[\s\S]*?<\/\1>/gi, ' '));
  if (text.length < 4000 && GONE.test(text)) return { status: 'closed' };
  // Many of these draw the posting with scripts, so this says nothing about the job.
  return { status: 'unreadable', message: "This site shows its postings only in a browser. Open the job to read it." };
}

/** @param {string} url @param {Boards} boards @returns {Promise<Posting>} */
async function readPosting(url, boards) {
  const service = SERVICES.map((item) => ({ item, match: item.match.exec(url) })).find(({ match }) => match);
  for (let tries = 0; ; tries++) {
    let found;
    try {
      found = service ? await service.item.read(/** @type {RegExpExecArray} */ (service.match), get, boards) : await readPage(url, get);
    } catch (/** @type {any} */ error) {
      const code = error.cause?.code ?? error.code;
      if (code === 'NOT_PUBLIC') return { url, status: 'unreadable', message: "That isn't a public web address." };
      // One lost answer isn't a site that's down.
      if (tries === 0) {
        await wait(AGAIN_MS);
        continue;
      }
      return { url, status: 'unreachable', message: /ENOTFOUND|EAI_AGAIN|ENODATA/.test(code) ? "The site's address doesn't lead anywhere right now." : "The site didn't answer." };
    }
    if (!('body' in found)) return /** @type {Posting} */ ({ status: 'open', ...found, url });
    const { status, wantsPerson } = /** @type {Reply} */ (found);
    // A bot check. Asking again would be pushing against it, and Chrome usually passes it by itself.
    if (wantsPerson) return { url, status: 'unreadable', message: 'The site wants a browser for this one. Open the job to read it.' };
    if (status === 404 || status === 410) return { url, status: 'closed' };
    if (status === 429 && tries < BUSY_WAITS_MS.length) {
      nextTurn.set(new URL(/** @type {Reply} */ (found).url).host, Date.now() + BUSY_WAITS_MS[tries]);
      continue;
    }
    if (status === 429) return { url, status: 'busy', message: 'The site asked for fewer requests. Check this one again in a few minutes.' };
    if (status >= 500) return { url, status: 'unreachable', message: `The site answered with an error (${status}).` };
    return { url, status: 'unreadable', message: "The site wouldn't show this posting outside a browser. Open the job to read it." };
  }
}

/** @param {string[]} urls @returns {Promise<Posting[]>} in the same order */
export async function readPostings(urls) {
  const boards = new Map();
  /** @type {Map<string, Promise<Posting>>} */
  const reading = new Map();
  /** @type {Posting[]} */
  const postings = new Array(urls.length);
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < urls.length) {
      const place = next++;
      const url = urls[place];
      const key = postingKey(url) || url;
      const pending = reading.get(key) ?? readPosting(url, boards);
      reading.set(key, pending);
      postings[place] = { ...(await pending), url };
    }
  }));
  return postings;
}

/** @param {Posting} posting */
export function preflight(posting) {
  const { questions, status } = posting;
  const reader = SERVICES.some(service => service.match.test(posting.url)) ? 'dedicated' : 'generic';
  const required = questions?.filter(question => question.required) ?? [];
  const uploads = required.filter(question => question.type === 'file' && !question.acceptsText).map(question => question.label);
  const documents = required.filter(question => question.acceptsText).map(question => question.label);
  const materials = required.filter(question => /\b(?:test scores?|sat|act scores?|writing samples?|portfolio|project links?|loom|transcript|references?)\b/i.test(question.label)).map(question => question.label);
  const references = required.filter(question => /\breferences?\b/i.test(question.label)).map(question => question.label);
  const consents = (questions ?? []).flatMap(question => {
    const types = consentTypes(question);
    return types.length ? [{ label: question.label, required: question.required, types }] : [];
  });
  return {
    reader, questionCoverage: questions?.length ? 'published' : status === 'open' ? 'not_published' : 'unavailable',
    ...(status === 'unreadable' && { needsBrowser: true }),
    ...(documents.length && { uploadOrPaste: documents }),
    ...(materials.length && { requiredMaterials: materials }),
    ...(uploads.length && { requiredUploads: uploads }),
    ...(references.length && { requiredReferences: references }),
    ...(consents.length && { consents }),
  };
}

const REQUIRES = /\b(?:transcripts?|cover letters?|references?|writing samples?|portfolios?|(?:test|sat|act) scores?|loom|project links?|degree|major(?:s|ing)?|pursuing|enrolled|enrollment|graduat\w+|GPA|Ph\.?D|doctora\w+|master['’]?s|MBA|bachelor['’]?s|undergraduate|freshman|sophomore|junior|senior|rising|citizen\w*|clearance|sponsor\w*|authoriz\w+|eligib\w+|required?|must|minimum|at least|years? of|licen[cs]e\w*|certifi\w+|relocat\w+|on-?site|in[- ]person|hybrid|remote|summer|spring|fall|winter|semester|weeks|full[- ]time|part[- ]time|per hour|hourly|salary)\b/i;
const BOILERPLATE = /\b(?:equal (?:employment )?opportunity|without regard to|protected (?:veteran|characteristic|by law)|reasonable accommodation|401\(?k|dental|privacy (?:policy|notice))\b/i;

/** The lines that settle whether the Applicant can apply, so the Bot doesn't have to read it all. @param {string} text @param {number} [most] */
export function requirementsIn(text, most = 1800) {
  const kept = [];
  let length = 0;
  for (const line of new Set(text.split(/\n|(?<=[.!?])\s+(?=[A-Z•])/).map((part) => part.trim()))) {
    if (line.length < 12 || !REQUIRES.test(line) || BOILERPLATE.test(line)) continue;
    const short = line.length > 320 ? `${line.slice(0, 320)}…` : line;
    if (length + short.length > most) break;
    kept.push(short);
    length += short.length;
  }
  return kept;
}
