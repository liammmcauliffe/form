/**
 * Whether the Extension that last connected is 0.9.0, from before the side panel, the phone link,
 * problem reports and account recovery. The Chrome Web Store can keep serving it for a while. The
 * host leaves this note, so the MCP server knows even while Chrome is closed.
 */
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { formHome } from './paths.js';

const note = () => join(formHome(), 'older-extension');

/** @param {boolean} older */
export function noteOlderExtension(older) {
  try {
    if (older) writeFileSync(note(), '', { mode: 0o600 });
    else rmSync(note(), { force: true });
  } catch {
    // The host still makes up for what the Extension lacks.
  }
}

export const hasOlderExtension = () => existsSync(note());
