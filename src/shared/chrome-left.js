/**
 * When Chrome last left. Form's host leaves a note as Chrome closes, and takes it away once Chrome
 * is back. No note means nobody knows, such as when the host was killed or has never run.
 */
import { readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { formHome } from './paths.js';

/** Longer than Chrome takes to restart or update itself. */
const LONG_AGO_MS = 60_000;

const note = () => join(formHome(), 'chrome-left');

/** Which programs can be seen from here. On Linux, a sandbox can hide the rest. */
function view() {
  if (process.platform !== 'linux') return 'all';
  try {
    return readlinkSync('/proc/self/ns/pid');
  } catch {
    return 'unknown';
  }
}

export function noteChromeLeft() {
  try {
    writeFileSync(note(), view(), { mode: 0o600 });
  } catch {
    // Without a note, Form waits for Chrome as long as it can.
  }
}

export function noteChromeIsBack() {
  try {
    rmSync(note(), { force: true });
  } catch {
    // Not worth stopping the host for.
  }
}

/** Whether Chrome is known to have left a good while ago, by a host that saw the same programs as this process. */
export function chromeLeftLongAgo() {
  try {
    return Date.now() - statSync(note()).mtimeMs > LONG_AGO_MS && view() !== 'unknown' && readFileSync(note(), 'utf8') === view();
  } catch {
    return false;
  }
}
