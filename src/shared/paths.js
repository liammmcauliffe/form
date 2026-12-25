import { homedir } from 'node:os';
import { join } from 'node:path';
import { chmodSync, mkdirSync } from 'node:fs';

export const HOST_NAME = 'com.form.host';
export const EXTENSION_ID = 'bfpnghgobfgdoencbjfckmchcmnlmchj';

/** Form's folder on this Mac. Tests set FORM_HOME so they never touch the real one. */
export function formHome() {
  return process.env.FORM_HOME || join(homedir(), '.form');
}

/** Creates Form's folder if needed, readable only by this Mac user. */
export function ensureFormHome() {
  const home = formHome();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  chmodSync(home, 0o700);
  return home;
}

export function socketPath() {
  return join(formHome(), 'form.sock');
}
