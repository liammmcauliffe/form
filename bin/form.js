#!/usr/bin/env node
/** Form's setup command: install, check and uninstall. */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { FormError } from '../extension/shared/peer.js';
import { OLDEST_NODE, runChecks } from '../src/install/check.js';
import { dataDescription, deleteData } from '../src/install/data.js';
import { findPlaces, root, serverFile, stableNode } from '../src/install/places.js';
import {
  connectChatGPT, connectChrome, installPackages, installSkills, refuseConflicts, removeEverything, saveRecord,
} from '../src/install/steps.js';

const say = console.log;
const places = findPlaces();

const help = `Form lets your agent complete job applications in your own Chrome.

  npm run setup            Connect Form to Chrome and ChatGPT
  npm run check            Find out what isn't working and how to fix it
  npm run uninstall-form   Remove Form, but keep your answers

To delete your answers as well: npm run uninstall-form -- --delete-data`;

function install() {
  if (process.platform !== 'darwin') throw new FormError('not_supported', 'Form only works on a Mac for now.');
  if (process.getuid?.() === 0) throw new FormError('not_supported', 'Run setup again without sudo.');
  if (Number(process.versions.node.split('.')[0]) < OLDEST_NODE) {
    throw new FormError('old_node', `Form needs Node ${OLDEST_NODE} or later. Install it from https://nodejs.org, then run setup again.`);
  }

  refuseConflicts(places);
  if (installPackages()) say('✓ Downloaded the packages Form needs');
  connectChrome(places);
  say('✓ Connected Form to Chrome');
  const copy = connectChatGPT(places);
  say('✓ Added Form to ChatGPT');
  if (copy) say(`  Your earlier ChatGPT settings are saved at ${copy}`);
  installSkills(places);
  say('✓ Installed the Form Skills');
  saveRecord(places);

  if (!places.chrome.some((path) => existsSync(path))) say('\nYou still need Google Chrome: https://www.google.com/chrome');
  if (!places.chatgpt.some((path) => existsSync(path))) say('\nYou still need the ChatGPT app: https://chatgpt.com/download');

  const folder = ['Downloads', 'Desktop', 'Documents'].find((name) => root.startsWith(join(homedir(), name) + sep));
  if (folder) say(`\nForm is in your ${folder} folder. If your Mac asks whether Chrome or ChatGPT can use that folder, choose Allow.`);

  say(`
Two steps left, and only you can do them.

1. Add the Form extension to Chrome:
   - Open chrome://extensions
   - Turn on Developer mode, at the top right
   - Choose Load unpacked, press Command-Shift-G, paste this folder and open it:
     ${join(root, 'extension')}

2. Quit ChatGPT and open it again.

Then send ChatGPT this message, and it will ask you what Form needs to know:

   Set up Form

You can also fill everything in yourself on Form's setup page, which opens when
you add the extension. To open it again, click Form in Chrome's toolbar and choose
Set up. If you don't see Form, look under the puzzle-piece icon.

Keep this folder where it is. If you move it, run npm run setup again.
If something isn't working, run npm run check.`);
}

async function check() {
  let problems = 0;
  for await (const result of runChecks(places)) {
    say(`${result.ok ? '✓' : '✗'} ${result.says}`);
    if (result.ok) continue;
    problems++;
    say(`  ${result.fix}`);
  }
  if (problems === 0) return say('\nEverything is working.');
  say(`\n${problems === 1 ? '1 thing needs' : `${problems} things need`} fixing. Start with the first, then run the check again.`);
  process.exitCode = 1;
}

/** @param {{deleteData: boolean, yes: boolean}} options */
async function uninstall(options) {
  if (options.deleteData && !options.yes) {
    if (!process.stdin.isTTY) {
      throw new FormError('not_confirmed', `This would delete ${dataDescription}. Nothing was changed. Add --yes if you're sure.`);
    }
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question(`This permanently deletes ${dataDescription}. Type "delete" to continue: `);
    prompt.close();
    if (answer.trim().toLowerCase() !== 'delete') return say('Nothing was changed.');
  }

  const { copy, leftovers } = removeEverything(places);
  if (options.deleteData) await deleteData(places);

  say(leftovers.length ? '✓ Removed Form from Chrome' : '✓ Removed Form from Chrome and ChatGPT');
  if (copy) say(`  Your earlier ChatGPT settings are saved at ${copy}`);
  if (options.deleteData) say(`✓ Deleted ${dataDescription}`);
  else if (existsSync(places.formFolder)) say(`  Your answers are still in ${places.formFolder}`);
  for (const leftover of leftovers) say(`✗ ${leftover}`);
  say('\nTo finish, open chrome://extensions and remove Form, then quit ChatGPT and open it again.');
  if (leftovers.length) process.exitCode = 1;
}

/** What to do next when ChatGPT's settings file can't be edited. @param {string} code */
function nextStep(code) {
  if (code === 'settings_broken') return ` Fix it in ${places.settings}, then run this again. Nothing was changed.`;
  if (code !== 'settings_unusual') return '';
  return ` Nothing was changed. In ChatGPT, open Settings > MCP servers and add these yourself:
  Name: form
  Command: ${stableNode()}
  Argument: ${serverFile(root)}`;
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { 'delete-data': { type: 'boolean' }, yes: { type: 'boolean' }, help: { type: 'boolean' } },
  });
  const [command] = positionals;
  if (values.help || command === undefined) say(help);
  else if (command === 'install') install();
  else if (command === 'check') await check();
  else if (command === 'uninstall') await uninstall({ deleteData: values['delete-data'] ?? false, yes: values.yes ?? false });
  else throw new FormError('unknown_command', `Form has no "${command}" command.\n\n${help}`);
} catch (/** @type {any} */ error) {
  const expected = error instanceof FormError;
  console.error(expected ? `✗ ${error.message}${nextStep(error.code)}` : `✗ Something went wrong: ${error.message}`);
  process.exitCode = 1;
}
