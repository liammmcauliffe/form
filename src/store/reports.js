/**
 * Problem reports: pages Form couldn't work, with everything about the Applicant taken out. They stay
 * on this computer until the Applicant looks at one and sends it.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FormError } from '../../extension/shared/peer.js';
import { VERSION } from '../shared/version.js';
import { listDocuments, getResume } from './documents.js';
import { listFacts } from './facts.js';
import { folder, readJson, writeAtomic } from './files.js';
import { listLogins } from './logins.js';

/**
 * @typedef {{url: string, title: string, html: string, cut?: boolean}} Frame
 * @typedef {{id: string, createdAt: string, version: string, system: string, browser: string, what: string, url: string, saw: any, frames: Frame[]}} Report
 */

const ID = /^[0-9a-f]{8}$/;
const MOST_KEPT = 50;
const HIDDEN = '[removed]';

/** @param {any} id */
function pathOf(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new FormError('report_gone', 'That report is no longer here.');
  return join(folder('reports'), `${id}.json`);
}

const escapeHtml = (/** @type {string} */ text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escapeRegex = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/** Too common to say anything, and a page without them can't be understood. */
const COMMON = /^(?:yes|no|none|n\/a|true|false|other|now|remote|hybrid|on-?site|male|female|man|woman|full[- ]time|part[- ]time)$/i;

/** Everything Form knows that would name or describe the Applicant. */
function knownWords() {
  const values = [
    ...listFacts().flatMap(({ value }) => [value, ...value.split(/[\n,;]+/)]),
    ...listLogins().map(({ email }) => email),
    ...[getResume(), ...listDocuments()].flatMap((file) => (file ? [file.name, file.name.replace(/\.[^.]+$/, '')] : [])),
  ];
  // A full name is often shown in parts, such as in a greeting.
  const names = listFacts().filter(({ key }) => /name/.test(key)).flatMap(({ value }) => value.split(/\s+/));
  const known = [...values.map((value) => value.trim()).filter((value) => value.length >= 4 && !COMMON.test(value)), ...names.filter((name) => name.length >= 2)];
  return [...new Set(known.flatMap((value) => [value, escapeHtml(value)]))].sort((a, b) => b.length - a.length);
}

/** Takes out what Form knows, and what looks private whoever it's about. */
function cleaner() {
  const words = knownWords();
  const known = words.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  // An address starts where its word does. Trying from every letter takes many seconds on a long run without a space.
  const text = (/** @type {string} */ value) => (known ? value.replace(known, HIDDEN) : value)
    .replace(/(?<![^\s"'<>()[\]])[^\s"'<>()[\]]+@[^\s"'<>()[\]]+\.[a-z]{2,}/gi, HIDDEN);
  /** Phone numbers and the like. Only in words: ids in the page's code are what a report is for. */
  const words2 = (/** @type {string} */ value) => text(value).replace(/\+?\d(?:[\s().-]*\d){6,}/g, HIDDEN);
  return {
    text: words2,
    /** The options of a list are the same for everyone, so they say nothing about the Applicant. */
    html: (/** @type {string} */ html) => html.split(/(<option\b[^>]*>[^<]*(?:<\/option>)?|<[^>]+>)/i).map((part) =>
      /^<option\b/i.test(part) ? part : part.startsWith('<') ? text(part) : words2(part)).join(''),
  };
}

/** @param {any} value @param {(text: string) => string} clean @returns {any} */
function cleanAll(value, clean) {
  if (typeof value === 'string') return clean(value);
  if (Array.isArray(value)) return value.map((item) => cleanAll(item, clean));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cleanAll(item, clean)]));
  return value;
}

/** @param {{what: string, browser: string, saw: any, frames: Frame[]}} copy @returns {Report} */
export function saveReport({ what, browser, saw, frames }) {
  if (!frames?.length) throw new FormError('nothing_to_report', "Form couldn't copy that page, so there's nothing to report.");
  const clean = cleaner();
  const report = {
    id: randomUUID().slice(0, 8), createdAt: new Date().toISOString(), version: VERSION, system: process.platform, browser,
    what: clean.text(String(what).slice(0, 1000)), url: clean.text(frames[0].url), saw: cleanAll(saw, clean.text),
    // An address's numbers say which job it is, so only what Form knows is taken out of it.
    frames: frames.map(({ url, title, html, cut }) => ({ url: clean.html(`<${url}>`).slice(1, -1), title: clean.text(title), html: clean.html(html), ...(cut && { cut }) })),
  };
  report.url = report.frames[0].url;
  writeAtomic(pathOf(report.id), JSON.stringify(report, null, 1));
  for (const { id } of listReports().slice(MOST_KEPT)) removeReport(id);
  return report;
}

/** Newest first, without the pages. */
export function listReports() {
  const path = folder('reports');
  return readdirSync(path).filter((name) => name.endsWith('.json') && ID.test(name.slice(0, -5)))
    .flatMap((name) => /** @type {Report[]} */ (readJson(join(path, name)) ?? []))
    .map(({ id, createdAt, version, system, browser, what, url }) => ({ id, createdAt, version, system, browser, what, url }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Chrome takes at most 1 MB per message, so a report is read in pieces. @param {string} id @param {number} start */
export function readReport(id, start = 0) {
  const report = readJson(pathOf(id));
  if (!report) throw new FormError('report_gone', 'That report is no longer here.');
  const text = JSON.stringify(report, null, 1);
  const from = Number(start) || 0;
  const part = text.slice(from, from + 250_000);
  return { part, next: from + part.length < text.length ? from + part.length : null };
}

/** @param {string} id */
export function removeReport(id) {
  rmSync(pathOf(id), { force: true });
  return { removed: true };
}
