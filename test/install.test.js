/** Setup, check and uninstall, run as real commands against a temporary home folder. */
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readServer } from '../src/install/settings.js';
import { nativeDecoder } from '../src/shared/framing.js';
import { SKILLS } from '../src/install/places.js';

const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const bundledCodex = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
const linux = process.platform === 'linux';
const formManifest = linux ? '.config/google-chrome/NativeMessagingHosts/com.form.host.json' : 'Library/Application Support/Google/Chrome/NativeMessagingHosts/com.form.host.json';

/** Everything setup could change in the real home folder. Settings are compared, never shown. */
function realHome() {
  const at = (/** @type {string} */ path) => join(homedir(), path);
  const modified = (/** @type {string} */ path) => (existsSync(at(path)) ? lstatSync(at(path)).mtimeMs : null);
  let server = null;
  try { server = JSON.stringify(readServer(readFileSync(at('.codex/config.toml'), 'utf8'))); } catch { /* none */ }
  return {
    files: [formManifest, '.claude.json', '.cursor/mcp.json', '.gemini/settings.json', ...Object.keys(SKILLS).flatMap((name) => [`.agents/skills/${name}`, `.claude/skills/${name}`]), '.form/host.sh', '.form/install.json', 'Form/package.json'].map(modified),
    copies: existsSync(at('.codex')) ? readdirSync(at('.codex')).filter((name) => name.includes('before-form')).length : 0,
    unchangedServer: server,
  };
}
const realHomeBefore = realHome();
after(() => assert.ok(JSON.stringify(realHome()) === JSON.stringify(realHomeBefore), 'the real home folder changed'));

/** @type {string} */
let home;
/** @type {string} */
let apps;
beforeEach(() => {
  // Socket paths have a short length limit, so this can't live in the default temp folder.
  const dir = realpathSync(mkdtempSync('/tmp/form-install-'));
  home = join(dir, 'home');
  apps = join(dir, 'apps');
  mkdirSync(home);
  // Keep the Linux installer away from the desktop browser and the real password store.
  if (linux) {
    mkdirSync(apps);
    writeFileSync(join(apps, 'google-chrome'), '#!/bin/sh\necho "$@" > "$HOME/../chrome.said"\n', { mode: 0o755 });
    writeFileSync(join(apps, 'secret-tool'), '#!/bin/sh\n[ "$1" = clear ]\n', { mode: 0o755 });
    return;
  }
  for (const name of ['Google Chrome.app', 'ChatGPT.app']) mkdirSync(join(apps, name), { recursive: true });
});
afterEach(() => rmSync(join(home, '..'), { recursive: true, force: true }));

const at = (/** @type {string} */ path) => join(home, path);
const read = (/** @type {string} */ path) => readFileSync(at(path), 'utf8');
const mode = (/** @type {string} */ path) => statSync(at(path)).mode & 0o777;
const copies = () => readdirSync(at('.codex')).filter((name) => name.includes('before-form'));

/** @param {string} path @param {string} text */
function write(path, text) {
  mkdirSync(join(at(path), '..'), { recursive: true });
  writeFileSync(at(path), text, { mode: 0o600 });
}

/** @param {string[]} args @param {{from?: string, env?: Record<string, string>}} [options] */
function form(args, { from = root, env = {} } = {}) {
  const result = spawnSync(process.execPath, [join(from, 'bin/form.js'), ...args], {
    encoding: 'utf8',
    env: { PATH: `${apps}:${process.env.PATH}`, HOME: home, FORM_APPS_FOLDER: apps, FORM_HOME: '/nowhere', FORM_KEYCHAIN_SERVICE: 'Form test install', ...env },
  });
  return { status: result.status, text: result.stdout + result.stderr };
}

/** Every file and link under the temporary home, with contents. */
function snapshot() {
  return Object.fromEntries(
    readdirSync(home, { recursive: true, encoding: 'utf8' })
      .filter((path) => !lstatSync(at(path)).isDirectory())
      .sort()
      .map((path) => [path, lstatSync(at(path)).isSymbolicLink() ? readlinkSync(at(path)) : read(path)]),
  );
}

/** A copy of Form in another folder. @param {string} name */
function copyOfForm(name) {
  const folder = join(home, '..', name);
  mkdirSync(folder);
  for (const part of ['bin', 'form', 'install.sh', 'src', 'extension', ...Object.values(SKILLS), 'package.json', 'package-lock.json']) {
    cpSync(join(root, part), join(folder, part), { recursive: true });
  }
  symlinkSync(realpathSync(join(root, 'node_modules')), join(folder, 'node_modules'));
  return folder;
}

const mySettings = `# mine
model = "gpt" # keep

[mcp_servers.other]
command = "other"

[projects."/Users/ada/x"]
trust_level = "trusted"
`;

test('setup connects Chrome and ChatGPT and explains the last steps', () => {
  write('.codex/config.toml', mySettings);
  write('.agents/skills/mine/SKILL.md', 'my skill');
  const { status, text } = form(['setup']);
  assert.equal(status, 0, text);

  assert.deepEqual(JSON.parse(read(formManifest)), {
    name: 'com.form.host',
    description: 'Connects the Form extension to your agent.',
    path: at('.form/host.sh'),
    type: 'stdio',
    allowed_origins: ['chrome-extension://bfpnghgobfgdoencbjfckmchcmnlmchj/', 'chrome-extension://jjllmienaajclkikbofkmfjgfophmklm/'],
  });
  assert.equal(mode('.form'), 0o700);
  assert.equal(mode('.form/host.sh'), 0o700);

  const settings = read('.codex/config.toml');
  assert.ok(settings.startsWith(`${mySettings}\n[mcp_servers.form]\n`));
  assert.ok(settings.endsWith('tool_timeout_sec = 180\n'));
  assert.deepEqual(readServer(settings)?.args, [join(root, 'src/mcp/server.js')]);
  assert.equal(mode('.codex/config.toml'), 0o600);
  assert.equal(copies().length, 1);
  assert.equal(read(`.codex/${copies()[0]}`), mySettings);
  assert.equal(mode(`.codex/${copies()[0]}`), 0o600);

  assert.match(read('.agents/skills/form/SKILL.md'), /^---\nname: form\n/);
  for (const name of Object.keys(SKILLS)) assert.ok(read(`.agents/skills/${name}/SKILL.md`).startsWith(`---\nname: ${name}\n`), name);
  assert.equal(read('.agents/skills/mine/SKILL.md'), 'my skill');

  assert.ok(text.includes(`"${join(root, 'form')}" extension`));
  assert.match(text, linux ? /Restart Codex/ : /Quit ChatGPT and open it again/);
  assert.match(text, /memory page/);
});

test("ChatGPT's own tool reads the settings and finds the skill", { skip: !existsSync(bundledCodex) }, () => {
  write('.codex/config.toml', '[mcp_servers.other]\ncommand = "other"\n');
  form(['setup']);
  const env = { HOME: home, PATH: '/usr/bin:/bin' };
  const listed = spawnSync(bundledCodex, ['mcp', 'list', '--json'], { encoding: 'utf8', env, cwd: home });
  const servers = JSON.parse(listed.stdout);
  assert.deepEqual(servers.map((/** @type {any} */ server) => server.name).sort(), ['form', 'other']);
  const ours = servers.find((/** @type {any} */ server) => server.name === 'form');
  assert.equal(ours.enabled, true);
  assert.equal(ours.tool_timeout_sec, 180);
  assert.deepEqual(ours.transport.args, [join(root, 'src/mcp/server.js')]);
  const prompt = spawnSync(bundledCodex, ['debug', 'prompt-input', 'hello'], { encoding: 'utf8', env, cwd: home });
  assert.match(prompt.stdout, /form\/SKILL\.md/);
});

test('running setup twice changes nothing the second time', () => {
  write('.codex/config.toml', mySettings);
  form(['setup']);
  const first = snapshot();
  const { status } = form(['setup']);
  assert.equal(status, 0);
  assert.deepEqual(snapshot(), first);
});

test('uninstall puts everything back and keeps Memory', () => {
  write('.codex/config.toml', mySettings);
  write('.agents/skills/mine/SKILL.md', 'my skill');
  const before = snapshot();
  form(['setup']);
  write('.form/memory.json', 'my answers');
  const { status, text } = form(['uninstall']);
  assert.equal(status, 0, text);
  const left = Object.entries(snapshot()).filter(([path]) => !path.includes('before-form'));
  assert.deepEqual(Object.fromEntries(left), { ...before, '.form/memory.json': 'my answers' });
  assert.match(text, /Your answers are still in/);
  assert.equal(form(['uninstall']).status, 0);
});

test('Memory is deleted only when asked for and confirmed', () => {
  form(['setup']);
  write('.form/memory.json', 'my answers');
  const before = snapshot();
  const refused = form(['uninstall', '--delete-data']);
  assert.equal(refused.status, 1);
  assert.match(refused.text, /Nothing was changed/);
  assert.deepEqual(snapshot(), before);
  assert.equal(form(['uninstall', '--delete-data', '--yes']).status, 0);
  assert.deepEqual(snapshot(), {});
});

test('deleting Memory in a terminal takes typing the word', () => {
  form(['setup']);
  write('.form/memory.json', 'my answers');
  const before = snapshot();
  const typing = (/** @type {string} */ word) => {
    const script = `spawn -noecho ${process.execPath} ${join(root, 'bin/form.js')} uninstall --delete-data
      expect "to continue: "
      send "${word}\\r"
      expect eof`;
    return spawnSync('/usr/bin/expect', ['-c', script], { encoding: 'utf8', env: { HOME: home, PATH: `${apps}:/usr/bin:/bin` } }).stdout;
  };
  assert.match(typing('no'), /permanently deletes your résumé[^]*Nothing was changed/);
  assert.deepEqual(snapshot(), before);
  assert.match(typing('delete'), /Deleted your résumé/);
  assert.deepEqual(snapshot(), {});
});

test('a different tool, skill or Chrome connection called "form" is never replaced', () => {
  const theirs = [
    ['.codex/config.toml', '[mcp_servers.form]\ncommand = "theirs"\n', linux ? /Codex already has a different tool called "form"/ : /ChatGPT already has a different tool called "form"/],
    ['.agents/skills/form/SKILL.md', 'theirs', /different skill called "form"/],
    ['.agents/skills/form-setup/SKILL.md', 'theirs', /different skill called "form-setup"/],
    [formManifest, '{"name":"com.form.host","path":"/theirs"}', /Another program/],
  ];
  for (const [path, contents, message] of /** @type {[string, string, RegExp][]} */ (theirs)) {
    write(path, contents);
    const before = snapshot();
    const { status, text } = form(['setup']);
    assert.equal(status, 1);
    assert.match(text, message);
    form(['uninstall']);
    assert.deepEqual(snapshot(), before);
    rmSync(at(path));
    rmSync(at('.agents'), { recursive: true, force: true });
  }
});

test('settings Form cannot safely edit are left alone, with steps to do it by hand', () => {
  for (const [contents, message] of /** @type {[string, RegExp][]} */ ([
    ['mcp_servers = { other = { command = "x" } }\n', /Run setup with --agent other instead/],
    ['a = 1\nb = "oops\n', /mistake on line 2/],
  ])) {
    write('.codex/config.toml', contents);
    const { status, text } = form(['setup']);
    assert.equal(status, 1);
    assert.match(text, message);
    assert.deepEqual(snapshot(), { '.codex/config.toml': contents });
  }
});

test('a settings file that is a link stays a link', () => {
  write('dotfiles/config.toml', mySettings);
  mkdirSync(at('.codex'));
  symlinkSync(at('dotfiles/config.toml'), at('.codex/config.toml'));
  form(['setup']);
  assert.equal(readlinkSync(at('.codex/config.toml')), at('dotfiles/config.toml'));
  assert.match(read('dotfiles/config.toml'), /mcp_servers\.form/);
  assert.deepEqual(readdirSync(at('dotfiles')), ['config.toml']);

  writeFileSync(at('dotfiles/config.toml'), '');
  form(['setup']);
  form(['uninstall']);
  assert.equal(readlinkSync(at('.codex/config.toml')), at('dotfiles/config.toml'));
  assert.equal(read('dotfiles/config.toml'), '');
});

test('check names each problem and how to fix it', () => {
  const fresh = form(['check']);
  assert.equal(fresh.status, 1);
  assert.match(fresh.text, linux ? /✗ Form hasn't been set up on this computer yet\.\n {2}In a terminal, run: ".+\/form" setup/ : /✗ Form hasn't been set up on this Mac yet\.\n {2}In Terminal, run: ".+\/form" setup/);

  form(['setup']);
  const ready = form(['check']);
  assert.equal(ready.status, 1);
  assert.equal(ready.text.match(/✗/g)?.length, 1, ready.text);
  assert.match(ready.text, /✗ (The Form extension isn't connected|Chrome is closed)/);

  const good = { manifest: read(formManifest), wrapper: read('.form/host.sh'), settings: read('.codex/config.toml') };
  /** @type {[string, () => void, () => void, RegExp][]} */
  const problems = [
    ['manifest', () => write(formManifest, '{}'), () => write(formManifest, good.manifest), /Chrome doesn't know where to find Form/],
    ['wrapper', () => writeFileSync(at('.form/host.sh'), '#!/bin/sh\nexec /gone/node\n'),
      () => writeFileSync(at('.form/host.sh'), good.wrapper), /Form's connector doesn't start/],
    ['settings', () => write('.codex/config.toml', ''), () => write('.codex/config.toml', good.settings), linux ? /Codex doesn't know about Form/ : /ChatGPT doesn't know about Form/],
    ['turned off', () => write('.codex/config.toml', `${good.settings}enabled = false\n`),
      () => write('.codex/config.toml', good.settings), linux ? /Form is turned off in Codex's settings\.\n {2}Turn on "form"/ : /Form is turned off in ChatGPT's settings\.\n {2}Turn on "form"/],
    ['server', () => write('.codex/config.toml', good.settings.replace(/command = .*/, 'command = "/gone/node"')),
      () => write('.codex/config.toml', good.settings), /Form doesn't start/],
    ['skill', () => rmSync(at('.agents/skills/form')),
      () => symlinkSync(join(root, 'skill'), at('.agents/skills/form')), /Your agent doesn't have the Form Skills/],
  ];
  // On Linux the installer also searches system paths for Chrome, and Codex needs no app bundle.
  if (!linux) problems.push(
    ['Chrome', () => renameSync(join(apps, 'Google Chrome.app'), join(apps, 'x')),
      () => renameSync(join(apps, 'x'), join(apps, 'Google Chrome.app')), /Google Chrome isn't in your Applications folder\.\n {2}Download/],
    ['ChatGPT', () => renameSync(join(apps, 'ChatGPT.app'), join(apps, 'x')),
      () => renameSync(join(apps, 'x'), join(apps, 'ChatGPT.app')), /The ChatGPT app isn't in your Applications folder/],
  );
  for (const [name, breakIt, repair, message] of problems) {
    breakIt();
    const { status, text } = form(['check']);
    repair();
    assert.equal(status, 1, name);
    assert.match(text, message);
    assert.equal(text.match(/✗/g)?.length, 2, `${name}: ${text}`);
  }
});

test('updating from a version with fewer skills adds the new ones', () => {
  assert.equal(form(['setup']).status, 0);
  for (const name of ['form-job-search', 'form-interview-prep']) rmSync(at(`.agents/skills/${name}`));
  assert.match(form(['check']).text, /Your agent doesn't have the Form Skills/);
  assert.equal(form(['setup']).status, 0);
  assert.match(read('.agents/skills/form-job-search/SKILL.md'), /^---\nname: form-job-search\n/);
  assert.match(form(['check']).text, /The Form Skills are installed and up to date/);
});

test('moving the folder is noticed, and running setup again repairs it', () => {
  const first = copyOfForm('first');
  assert.equal(form(['setup'], { from: first }).status, 0);
  const moved = join(home, '..', "Ada's form");
  renameSync(first, moved);

  const broken = form(['check'], { from: moved });
  assert.ok(broken.text.includes(`✗ Form was set up from a different folder: ${first}`), broken.text);
  const again = form(['setup'], { from: moved });
  assert.equal(again.status, 0, again.text);
  assert.equal(form(['check'], { from: moved }).text.match(/✗/g)?.length, 1);
  assert.equal(read('.codex/config.toml').match(/\[mcp_servers\.form\]/g)?.length, 1);

  // Uninstalling still works if the folder moved again in between.
  const last = join(home, '..', 'last');
  renameSync(moved, last);
  assert.equal(form(['uninstall'], { from: last }).status, 0);
  assert.equal(existsSync(at('.form')), false);
  assert.deepEqual(readdirSync(at('.agents/skills')), []);
});

test('setup downloads missing packages itself', () => {
  const folder = copyOfForm('fresh');
  rmSync(join(folder, 'node_modules'));
  const npm = join(home, '..', 'npm.js');
  const wrote = `require('fs').writeFileSync(${JSON.stringify(join(home, '..', 'npm-args'))}, process.cwd() + ' ' + process.argv.slice(2).join(' '))`;
  const packages = `require('fs').symlinkSync(${JSON.stringify(realpathSync(join(root, 'node_modules')))}, 'node_modules')`;
  writeFileSync(npm, `${wrote}; ${packages}`);
  const { status, text } = form(['setup'], { from: folder, env: { npm_execpath: npm } });
  assert.equal(status, 0, text);
  assert.equal(
    readFileSync(join(home, '..', 'npm-args'), 'utf8'),
    `${folder} ci --no-audit --no-fund --no-update-notifier --loglevel=error --omit=dev`,
  );
  rmSync(join(folder, 'node_modules'));
  writeFileSync(npm, 'process.exit(1)');
  assert.match(form(['setup'], { from: folder, env: { npm_execpath: npm } }).text, /Check your internet connection/);
  writeFileSync(npm, '');
  const silent = form(['setup'], { from: folder, env: { npm_execpath: npm } });
  assert.equal(silent.status, 1);
  assert.match(silent.text, /Form still doesn't start/);
});

test('running setup again repairs packages that are damaged, even deep inside', () => {
  const folder = join(home, '..', 'form-main');
  pack();
  const npm = join(home, '..', 'npm.js');
  const ran = join(home, '..', 'npm-ran');
  const damage = [
    () => rmSync(join(folder, 'node_modules/zod-to-json-schema'), { recursive: true }),
    () => rmSync(join(folder, 'node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js')),
  ];
  const good = join(home, '..', 'good');
  cpSync(join(folder, 'node_modules'), good, { recursive: true });
  writeFileSync(npm, `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(ran)}, ''); fs.rmSync('node_modules', { recursive: true }); fs.cpSync(${JSON.stringify(good)}, 'node_modules', { recursive: true });`);
  const setup = () => form(['setup', '--agent', 'claude'], { from: folder, env: { npm_execpath: npm } });
  assert.equal(setup().status, 0);
  assert.equal(existsSync(ran), false, 'nothing was wrong yet');
  for (const break_ of damage) {
    break_();
    assert.match(form(['check'], { from: folder }).text, /Form doesn't start/);
    const { status, text } = setup();
    assert.equal(status, 0, text);
    assert.equal(existsSync(ran), true);
    rmSync(ran);
    assert.match(form(['check'], { from: folder }).text, /✓ Claude Code can start Form/);
  }
});

test('the installed connector starts with no environment at all', async () => {
  form(['setup']);
  const child = spawn(at('.form/host.sh'), [], { env: {} });
  try {
    const said = await new Promise((resolve, reject) => {
      child.stdout.on('data', nativeDecoder(resolve));
      child.once('close', () => reject(new Error('the connector stopped')));
    });
    assert.equal(said.method, 'host.ready');
    assert.equal(mode('.form/form.sock'), 0o600);
  } finally {
    child.kill();
  }
});

test('Chrome, ChatGPT and the check all work together from what setup installed', async () => {
  form(['setup']);
  const profile = join(home, '..', 'profile');
  mkdirSync(join(profile, 'NativeMessagingHosts'), { recursive: true });
  // A throwaway browser looks for connections in its own profile, not in Chrome's folder.
  cpSync(at(formManifest), join(profile, 'NativeMessagingHosts/com.form.host.json'));
  const extension = join(root, 'extension');
  const browser = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    env: { HOME: homedir(), PATH: '' },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const bot = new Client({ name: 'test-bot', version: '1.0.0' });
  try {
    const server = readServer(read('.codex/config.toml'));
    assert.ok(server);
    await bot.connect(new StdioClientTransport({ command: server.command, args: server.args, env: { HOME: home, PATH: '' } }));
    const status = /** @type {any} */ (await bot.callTool({ name: 'form_status', arguments: {} }));
    assert.equal(JSON.parse(status.content[0].text).connected, true);

    const { status: code, text } = form(['check']);
    assert.equal(text.match(/✓/g)?.length, linux ? 8 : 9, text);
    assert.match(text, /Everything is working\./);
    assert.equal(code, 0);
  } finally {
    await bot.close();
    await browser.close();
  }
});

/** @type {[string, string, string, string][]} */
const jsonAgents = [
  ['claude', 'Claude Code', '.claude.json', '.claude/skills'],
  ['cursor', 'Cursor', '.cursor/mcp.json', '.agents/skills'],
  ['gemini', 'Gemini CLI', '.gemini/settings.json', '.agents/skills'],
];

test('setup connects the agent it is told to, and leaves the others alone', () => {
  const theirs = `${JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } }, last: [1, 2] }, null, 4)}\n`;
  for (const [id, name, file, skills] of jsonAgents) {
    write(file, theirs);
    const before = snapshot();
    const { status, text } = form(['setup', '--agent', id]);
    assert.equal(status, 0, text);
    assert.ok(text.includes(`Added Form to ${name}`), text);
    assert.doesNotMatch(text, /ChatGPT/);
    assert.equal(existsSync(at('.codex')), false);

    const settings = JSON.parse(read(file));
    assert.deepEqual(settings.mcpServers.form.args, [join(root, 'src/mcp/server.js')]);
    assert.deepEqual(settings.mcpServers.other, { command: 'x' });
    assert.deepEqual(Object.keys(settings), ['theme', 'mcpServers', 'last']);
    assert.match(read(file), /^\{\n {4}"theme"/);
    assert.equal(mode(file), 0o600);
    assert.match(read(`${skills}/form/SKILL.md`), /^---\nname: form\n/);

    const first = snapshot();
    assert.equal(form(['setup', '--agent', id]).status, 0);
    assert.deepEqual(snapshot(), first);

    const checked = form(['check']).text;
    assert.ok(checked.includes(`✓ ${name} can start Form.`), checked);
    assert.equal(checked.match(/✗/g)?.length, 1, checked);

    assert.equal(form(['uninstall']).status, 0);
    const left = Object.entries(snapshot()).filter(([path]) => !path.includes('before-form'));
    assert.deepEqual(Object.fromEntries(left), before);
    rmSync(home, { recursive: true });
    mkdirSync(home);
  }
});

for (const id of ['claude', 'gemini']) {
  test(`${id} reads what setup wrote`, (t) => {
    const found = spawnSync('/usr/bin/which', [id], { encoding: 'utf8' }).stdout.trim();
    if (!found) return t.skip(`${id} is not installed`);
    form(['setup', '--agent', id]);
    const { stdout, stderr } = spawnSync(found, ['mcp', 'list'], {
      encoding: 'utf8', cwd: home, timeout: 60_000, env: { HOME: home, PATH: process.env.PATH, GEMINI_CLI_TRUST_WORKSPACE: 'true' },
    });
    assert.match(stdout + stderr, /form: .*server\.js.*Connected/);
  });
}

test('a second agent joins the first, and setup remembers both', () => {
  form(['setup', '--agent', 'cursor']);
  assert.equal(form(['setup', '--agent', 'claude']).status, 0);
  assert.deepEqual(JSON.parse(read('.form/install.json')).agents, ['cursor', 'claude']);
  rmSync(at('.cursor/mcp.json'));
  assert.match(form(['check']).text, /✗ Cursor doesn't know about Form/);
  form(['setup']);
  assert.match(read('.cursor/mcp.json'), /server\.js/);
  assert.equal(form(['uninstall']).status, 0);
  assert.deepEqual(Object.keys(snapshot()).filter((path) => !path.includes('before-form')), []);
});

test('an agent setup cannot edit gets the details to add by hand', () => {
  const other = form(['setup', '--agent', 'other']);
  assert.equal(other.status, 0, other.text);
  const shown = JSON.parse(other.text.match(/\{\n {2}"mcpServers"[^]*?\n\}/)?.[0] ?? '');
  assert.deepEqual(shown.mcpServers.form.args, [join(root, 'src/mcp/server.js')]);
  for (const folder of Object.values(SKILLS)) assert.ok(other.text.includes(join(root, folder, 'SKILL.md')), folder);
  form(['uninstall']);

  const before = snapshot();
  const unknown = form(['setup', '--agent', 'hal']);
  assert.equal(unknown.status, 1);
  assert.match(unknown.text, /Use one of these: chatgpt, claude, cursor, gemini, other/);
  assert.deepEqual(snapshot(), before);

  for (const contents of ['{ // mine\n  "mcpServers": {}\n}\n', '[]', '{"mcpServers": []}']) {
    write('.cursor/mcp.json', contents);
    const { status, text } = form(['setup', '--agent', 'cursor']);
    assert.equal(status, 1);
    assert.match(text, /Nothing was changed\. Run setup with --agent other/);
    assert.equal(read('.cursor/mcp.json'), contents);
    assert.equal(existsSync(at('.form')), false);
  }
});

/** Stand-ins for desktop commands, so tests never open Chrome or change the clipboard. */
function fakeCommands() {
  const folder = join(home, '..', 'fake');
  mkdirSync(folder);
  for (const name of linux ? ['xclip'] : ['open', 'pbcopy']) {
    writeFileSync(join(folder, name), `#!/bin/sh\n${name === 'open' ? 'echo "$@"' : 'cat'} > "${folder}/${name}.said"\nexit 0\n`, { mode: 0o755 });
  }
  return { PATH: `${folder}:${process.env.PATH}`, said: (/** @type {string} */ name) => readFileSync(join(folder, `${name}.said`), 'utf8').trim() };
}

/** Linux starts Chrome in the background. Wait for the stand-in to record its argument. @param {string} url */
async function checkChromeLaunch(url) {
  const file = join(home, '..', 'chrome.said');
  const until = Date.now() + 3000;
  while ((!existsSync(file) || !statSync(file).size) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(readFileSync(file, 'utf8').trim(), url);
}

test("for a copy that isn't from the store, the extension command opens Chrome's page and copies the folder", async () => {
  const fake = fakeCommands();
  form(['setup']);
  const { status, text } = form(['extension', '--unpacked'], { env: { PATH: fake.PATH } });
  assert.equal(status, 0, text);
  if (linux) await checkChromeLaunch('chrome://extensions');
  else assert.equal(fake.said('open'), `-a ${join(apps, 'Google Chrome.app')} chrome://extensions`);
  assert.equal(fake.said(linux ? 'xclip' : 'pbcopy'), join(root, 'extension'));
  assert.match(text, linux ? /Developer mode[^]*Load unpacked[^]*Ctrl\+L/ : /Developer mode[^]*Load unpacked[^]*Command-Shift-G/);
  // Only macOS limits its search to the supplied applications folder.
  if (linux) return;

  rmSync(join(apps, 'Google Chrome.app'), { recursive: true });
  const missing = form(['extension', '--unpacked'], { env: { PATH: fake.PATH } });
  assert.equal(missing.status, 1);
  assert.match(missing.text, /https:\/\/www\.google\.com\/chrome/);
});

test("the extension command opens Form's page in the Chrome Web Store", async () => {
  const fake = fakeCommands();
  const id = 'jjllmienaajclkikbofkmfjgfophmklm';
  form(['setup']);
  assert.deepEqual(JSON.parse(read(formManifest)).allowed_origins, [
    'chrome-extension://bfpnghgobfgdoencbjfckmchcmnlmchj/', `chrome-extension://${id}/`,
  ]);
  const { status, text } = form(['extension'], { env: { PATH: fake.PATH } });
  assert.equal(status, 0, text);
  if (linux) await checkChromeLaunch(`https://chromewebstore.google.com/detail/${id}`);
  else assert.equal(fake.said('open'), `-a ${join(apps, 'Google Chrome.app')} https://chromewebstore.google.com/detail/${id}`);
  assert.ok(text.includes(`https://chromewebstore.google.com/detail/${id}`));
  assert.match(text, /Add to Chrome[^]*Add extension/);
  assert.doesNotMatch(text, /Developer mode/);
  assert.match(form(['extension', '--unpacked'], { env: { PATH: fake.PATH } }).text, /Load unpacked/);
});

test('an update says what to do next without starting setup over', () => {
  assert.match(form(['setup']).text, /Two steps left/);
  // Installed, but nothing answered yet: the first steps still apply.
  assert.match(form(['setup']).text, /Two steps left/);
  write('.form/facts/city.json', '{}');
  const { status, text } = form(['setup']);
  assert.equal(status, 0, text);
  assert.match(text, linux ? /Form is up to date[^]*reload button[^]*Restart Codex[^]*form"? check/ : /Form is up to date[^]*reload button[^]*Quit ChatGPT and open it again[^]*form"? check/);
  assert.doesNotMatch(text, /Two steps left|Set up Form|setup-skill/);
});

/** Runs the downloader against a local copy of Form. @param {string[]} args @param {Record<string, string>} [env] */
function download(args, env = {}) {
  const result = spawnSync('/bin/sh', ['-s', '--', ...args], {
    encoding: 'utf8', input: readFileSync(join(root, 'install.sh')), cwd: home,
    env: { PATH: process.env.PATH, HOME: home, FORM_APPS_FOLDER: apps, FORM_ARCHIVE: `file://${join(home, '..', 'form.tar.gz')}`, ...env },
  });
  return { status: result.status, text: result.stdout + result.stderr };
}

/** Packs Form the way GitHub does, in a folder named after the branch. */
function pack() {
  const folder = copyOfForm('form-main');
  rmSync(join(folder, 'node_modules'));
  cpSync(realpathSync(join(root, 'node_modules')), join(folder, 'node_modules'), { recursive: true, filter: (path) => !/node_modules\/(playwright|typescript|esbuild|@esbuild|@typescript|@types|react)/.test(path) });
  assert.equal(spawnSync('tar', ['-czf', 'form.tar.gz', 'form-main'], { cwd: join(home, '..') }).status, 0);
}

test('one command downloads Form, sets it up, and can update it later', () => {
  pack();
  const first = download(['--agent', 'claude']);
  assert.equal(first.status, 0, first.text);
  assert.match(first.text, /Downloaded Form to [^]*Added Form to Claude Code/);
  assert.deepEqual(JSON.parse(read('.claude.json')).mcpServers.form.args, [at('Form/src/mcp/server.js')]);
  const checked = spawnSync(at('Form/form'), ['check'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, FORM_APPS_FOLDER: apps } });
  assert.match(checked.stdout, /✓ Claude Code can start Form/);

  writeFileSync(at('Form/skill/SKILL.md'), 'old');
  assert.equal(download([]).status, 0);
  assert.match(read('.claude/skills/form/SKILL.md'), /name: form/);
  assert.deepEqual(JSON.parse(read('.form/install.json')).agents, ['claude']);
});

test("the downloader won't touch a folder that isn't Form, or a developer's copy", () => {
  pack();
  write('Form/taxes.txt', 'mine');
  const before = snapshot();
  assert.match(download([]).text, /already something else at/);
  assert.deepEqual(snapshot(), before);

  rmSync(at('Form'), { recursive: true });
  write('Form/package.json', '{\n  "name": "form"\n}');
  mkdirSync(at('Form/.git'));
  assert.match(download([]).text, /Update it with git pull/);
  assert.match(download([], { HOME: join(home, 'x'), FORM_ARCHIVE: 'file:///nowhere' }).text, /couldn't be downloaded/);
});
