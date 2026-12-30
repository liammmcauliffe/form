#!/usr/bin/env node
/** Form's setup commands: setup, extension, check, uninstall, tools and call. */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { FormError } from '../extension/shared/peer.js';
import { AGENTS, agentName, agentNamed, agentRestart, OTHER } from '../src/install/agents.js';
import { checkExtension, checkNode, runChecks } from '../src/install/check.js';
import { dataDescription, deleteData } from '../src/install/data.js';
import { command as formCommand, findPlaces, readJson, root, SKILLS } from '../src/install/places.js';
import { isSupportedPlatform } from '../src/install/platform.js';
import {
  connectAgent, connectChrome, connectedAgents, entry, installPackages, installSkills, openExtensionsPage, openStorePage,
  refuseConflicts, removeEverything, saveRecord,
} from '../src/install/steps.js';

const say = console.log;
const places = findPlaces();
const localForm = places.platform === 'win32' ? '.\\form.cmd' : './form';

const help = `Form lets your agent complete job applications in your browser.

  ${localForm} setup --agent NAME   Connect Form to Chrome and your agent
  ${localForm} extension            Open Form in the Chrome Web Store
  ${localForm} check                Find out what isn't working and how to fix it
  ${localForm} uninstall            Remove Form, but keep your answers
  ${localForm} tools [NAME]         List what your agent can do with Form, or explain one
  ${localForm} call NAME [JSON]     Use one of those tools, before your agent has loaded them

Agents: ${Object.entries(AGENTS).map(([id]) => `${id} (${agentName(id, places.platform)})`).join(', ')}, or ${OTHER}.
You can name more than one: --agent claude --agent cursor. Codex also accepts --agent codex.

To delete your answers as well: ${localForm} uninstall --delete-data`;

/** Whether someone already uses Form here, so this is an update and not a first install. */
function isUpdate() {
  if (!readJson(places.record)?.root) return false;
  try {
    return readdirSync(join(places.formFolder, 'facts')).some((name) => name.endsWith('.json'));
  } catch {
    return false;
  }
}

/** @param {string[]} asked the agents named this time, if any */
function install(asked) {
  if (!isSupportedPlatform()) throw new FormError('not_supported', 'Form works on macOS, Linux and Windows.');
  if (process.getuid?.() === 0) throw new FormError('not_supported', 'Run setup again without sudo.');
  const node = checkNode(places.platform);
  if (!node.ok) throw new FormError('old_node', node.fix);

  const updating = isUpdate();
  const agents = [...new Set([...connectedAgents(places), ...asked.map(agentNamed)])];
  if (agents.length === 0) agents.push('chatgpt');

  try {
    refuseConflicts(places, agents);
  } catch (/** @type {any} */ error) {
    if (error.code !== 'settings_unusual') throw error;
    throw new FormError(error.code, `${error.message} Nothing was changed. Run setup with --agent ${OTHER} instead, and it will show you what to add.`);
  }
  if (installPackages()) say('✓ Downloaded the packages Form needs');
  connectChrome(places);
  say('✓ Connected Form to Chrome');
  for (const id of agents) {
    if (id === OTHER) continue;
    const copy = connectAgent(places, id);
    const name = agentName(id, places.platform);
    say(`✓ Added Form to ${name}`);
    if (copy) say(`  Your earlier ${name} settings are saved at ${copy}`);
  }
  installSkills(places, agents);
  say('✓ Installed the Form Skills');
  saveRecord(places, agents);

  if (!places.chrome.some((path) => existsSync(path))) say('\nYou still need Google Chrome: https://www.google.com/chrome');
  if (places.platform === 'darwin' && agents.includes('chatgpt') && !places.chatgpt.some((path) => existsSync(path))) {
    say('\nYou still need the ChatGPT app: https://chatgpt.com/download');
  }

  const folder = places.platform === 'darwin'
    ? ['Downloads', 'Desktop', 'Documents'].find((name) => root.startsWith(join(homedir(), name) + sep))
    : undefined;
  if (folder) say(`\nForm is in your ${folder} folder. If your Mac asks whether Chrome or your agent can use that folder, choose Allow.`);

  if (agents.includes(OTHER)) {
    say(`\nAdd Form to your agent's MCP servers yourself. Most agents take this:\n\n${JSON.stringify({ mcpServers: { form: entry() } }, null, 2)}

If your agent doesn't read skills from ${places.skills.shared}, have it read these files:
${Object.values(SKILLS).map((folder) => `  ${join(root, folder, 'SKILL.md')}`).join('\n')}`);
  }

  const restarts = agents.map((id) => (id === OTHER ? 'Restart your agent.' : agentRestart(id, places.platform)));
  if (updating) {
    return say(`
Form is up to date. Your answers, passwords, documents and applications are as you left them.

To finish:

1. If you loaded Form from this folder, open chrome://extensions and choose the reload button on Form.
   A copy from the Chrome Web Store updates by itself.
2. ${restarts.join('\n   ')}

Agents: Form is already set up, so don't ask the setup questions again. After step 1, run:

   ${formCommand} check`);
  }
  say(`
Two steps left.

1. If Form is already in Chrome, keep it enabled and skip to step 2. Otherwise open its Chrome Web Store listing:

   ${formCommand} extension

2. Send your agent this message, and it will ask you what Form needs to know:

   Set up Form

   If it doesn't know about Form yet: ${restarts.join('\n   ')}

Agents: nothing needs restarting to carry on. Do step 1, then follow this file now:

   ${join(root, 'setup-skill/SKILL.md')}

Use Form's tools with ${formCommand} call NAME JSON until your app has loaded them.
To see them, run ${formCommand} tools.

Everything Form remembers is on its memory page, where you can change it. The page
opens when you add the extension. To open it again, click Form in Chrome's toolbar
and choose Memory. If you don't see Form, look under the puzzle-piece icon.

Keep this folder where it is. If you move it, run setup again from its new place.
If something isn't working, run ${formCommand} check.`);
}

/** @param {string} [name] @param {string} [input] */
async function call(name, input) {
  const { callTool } = await import('../src/mcp/call.js');
  const { text, isError } = await callTool(name, input);
  // The connection to Chrome stays open, so this has to end by itself.
  process.stdout.write(`${text}\n`, () => process.exit(isError ? 1 : 0));
}

/** @param {boolean} fromFolder load this folder's copy, even if Form is in the Chrome Web Store */
async function extension(fromFolder) {
  if ((await checkExtension(places)).ok) return say('✓ The Form extension is already connected.');
  if (!fromFolder) {
    const { url, opened } = await openStorePage(places);
    return say(`${opened ? "Form's Chrome Web Store listing should be open." : 'Open this listing in Google Chrome.'}
${url}

Use the Chrome profile where you apply for jobs. If Form is already installed, enable it at chrome://extensions instead of adding another copy. Otherwise:

1. Choose Add to Chrome.
2. Choose Add extension.

Form's memory page opens when it's added. To make sure it worked, run ${formCommand} check.`);
  }
  const { folder, copied, opened } = await openExtensionsPage(places);
  const folderShortcut = places.platform === 'darwin' ? 'Command-Shift-G' : 'Ctrl+L';
  const pasteShortcut = places.platform === 'darwin' ? 'Command-V' : 'Ctrl+V';
  const [enterKey, choose] = {
    darwin: ['Return', 'Select'], win32: ['Enter', 'Select Folder'],
  }[places.platform] ?? ['Enter', 'Open'];
  // On Windows and Linux, Chrome may open without going to its own pages.
  const isOpen = places.platform === 'darwin'
    ? "Chrome's extensions page should be open now."
    : "Chrome should be open now. If you don't see its extensions page, type chrome://extensions in the address bar.";
  say(`${opened ? isOpen : 'Open chrome://extensions in Chrome.'} On that page:

1. Turn on Developer mode, at the top right.
2. Choose Load unpacked, at the top left.
3. Press ${folderShortcut}, ${copied ? `paste the folder with ${pasteShortcut}` : 'type the folder'}, press ${enterKey}, then choose ${choose}:
   ${folder}

Form's memory page opens when it's added. To make sure it worked, run ${formCommand} check.`);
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

  const { copies, leftovers } = removeEverything(places);
  if (options.deleteData) await deleteData(places);

  say(leftovers.length ? '✓ Removed Form from Chrome' : '✓ Removed Form from Chrome and your agents');
  for (const copy of copies) say(`  Your earlier settings are saved at ${copy}`);
  if (options.deleteData) say(`✓ Deleted ${dataDescription}`);
  else if (existsSync(places.formFolder)) say(`  Your answers are still in ${places.formFolder}`);
  for (const leftover of leftovers) say(`✗ ${leftover}`);
  say('\nTo finish, open chrome://extensions and remove Form, then restart your agent. After that you can delete this folder.');
  if (leftovers.length) process.exitCode = 1;
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { agent: { type: 'string', multiple: true }, unpacked: { type: 'boolean' }, 'delete-data': { type: 'boolean' }, yes: { type: 'boolean' }, help: { type: 'boolean' } },
  });
  const [command] = positionals;
  if (values.help || command === undefined) say(help);
  else if (command === 'setup') install(values.agent ?? []);
  else if (command === 'extension') await extension(values.unpacked ?? false);
  else if (command === 'check') await check();
  else if (command === 'tools') say((await import('../src/mcp/call.js')).describeTools(positionals[1]));
  else if (command === 'call') await call(positionals[1], positionals[2]);
  else if (command === 'uninstall') await uninstall({ deleteData: values['delete-data'] ?? false, yes: values.yes ?? false });
  else throw new FormError('unknown_command', `Form has no "${command}" command.\n\n${help}`);
} catch (/** @type {any} */ error) {
  const expected = error instanceof FormError;
  console.error(expected ? `✗ ${error.message}` : `✗ Something went wrong: ${error.message}`);
  process.exitCode = 1;
}
