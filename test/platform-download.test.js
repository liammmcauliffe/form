/** Isolated tests for the cross-platform installers and launchers. */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)));

/** @type {string[]} */
const temporary = [];
afterEach(() => {
  for (const folder of temporary.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A temporary folder that is removed after the test. */
function workspace() {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'form-platform-')));
  temporary.push(folder);
  return folder;
}

/** Writes a file, creating its folders first. @param {string} path @param {string} text @param {number} [mode] */
function write(path, text, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode });
  chmodSync(path, mode);
}

/** Makes an executable shell script. @param {string} folder @param {string} name @param {string} body */
function executable(folder, name, body) {
  const path = join(folder, name);
  write(path, `#!/bin/sh\n${body}\n`, 0o755);
  return path;
}

/** These run install.sh and form, which are for macOS and Linux. */
const noShell = process.platform === 'win32' && 'Windows uses install.ps1 and form.cmd';

/** @param {string} name @returns {string | null} */
function findExecutable(name) {
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (!folder) continue;
    const candidate = join(folder, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch { /* try the next PATH entry */ }
  }
  return null;
}

/** A PATH containing only the system tools the installers use, without npm or Chrome. @param {string} sandbox */
function makeTools(sandbox) {
  const tools = join(sandbox, 'system tools');
  mkdirSync(tools, { recursive: true });
  for (const name of ['cat', 'cp', 'curl', 'dirname', 'grep', 'gzip', 'ls', 'mkdir', 'mktemp', 'rm', 'sed', 'tar']) {
    const command = findExecutable(name);
    assert.ok(command, `the test needs ${name}`);
    symlinkSync(command, join(tools, name));
  }
  return tools;
}

/** @typedef {{ nodeMajor?: string | null, npm?: boolean, chrome?: boolean, uname?: string, secretTool?: boolean }} EnvironmentOptions */

/** Fake commands so installers never use the real Node, npm, Chrome, uname, or sudo. @param {string} sandbox @param {EnvironmentOptions} [options] */
function makeEnvironment(sandbox, options = {}) {
  const tools = makeTools(sandbox);
  const fakes = join(sandbox, 'fake commands');
  mkdirSync(fakes, { recursive: true });
  const uname = options.uname ?? 'Linux';
  executable(fakes, 'uname', `case "\${1:-}" in -s) echo "${uname}" ;; -m) echo x86_64 ;; *) echo "${uname}" ;; esac`);
  executable(fakes, 'id', 'echo 1000');

  const nodeMajor = options.nodeMajor === undefined ? '20' : options.nodeMajor;
  if (nodeMajor !== null) {
    executable(fakes, 'node', `if [ "\${1:-}" = "-p" ]; then printf '%s\\n' "\${FORM_TEST_NODE_MAJOR:-${nodeMajor}}"; exit 0; fi
{
  for arg in "$@"; do printf '%s\\n' "$arg"; done
} > "\${FORM_TEST_LOG}"`);
  }
  if (options.npm !== false) executable(fakes, 'npm', 'exit 0');
  if (options.chrome !== false) executable(fakes, 'google-chrome', 'exit 0');
  if (options.secretTool) executable(fakes, 'secret-tool', 'exit 0');
  return { PATH: `${fakes}${delimiter}${tools}`, tools, fakes };
}

/** Packs a tiny fake Form the way GitHub packs its branch archives. @param {string} sandbox @param {string} [name] */
function packArchive(sandbox, name = 'form.tar.gz') {
  const packed = join(sandbox, 'pack', 'form-main');
  write(join(packed, 'package.json'), '{\n  "name": "form",\n  "version": "0.1.0"\n}\n');
  write(join(packed, 'bin/form.js'), 'console.log("fake setup");\n');
  write(join(packed, 'form'), '#!/bin/sh\nexit 0\n', 0o755);
  write(join(packed, 'skill/SKILL.md'), 'name: form\n');
  const archive = join(sandbox, name);
  const result = spawnSync('tar', ['-czf', archive, 'form-main'], { cwd: join(sandbox, 'pack'), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return archive;
}

/** @param {NodeJS.ProcessEnv} env @param {string[]} setupArgs */
function runInstaller(env, setupArgs) {
  const shell = findExecutable('dash') ?? '/bin/sh';
  const result = spawnSync(shell, ['-s', '--', ...setupArgs], {
    encoding: 'utf8',
    input: readFileSync(join(root, 'install.sh'), 'utf8'),
    cwd: env.HOME,
    env,
  });
  return { status: result.status, text: `${result.stdout}${result.stderr}` };
}

/** @param {string} path */
function readArgs(path) {
  return readFileSync(path, 'utf8').trimEnd().split('\n');
}

test('Linux install downloads, updates, and forwards setup flags from a local archive with spaces', { skip: noShell }, () => {
  const sandbox = workspace();
  const home = join(sandbox, 'home with spaces');
  mkdirSync(home);
  const runtime = makeEnvironment(sandbox);
  const archive = packArchive(sandbox, 'Form archive with spaces.tar.gz');
  const log = join(sandbox, 'node args with spaces.log');
  const env = { PATH: runtime.PATH, HOME: home, FORM_ARCHIVE: archive, FORM_TEST_LOG: log };

  const first = runInstaller(env, ['--agent', 'claude']);
  assert.equal(first.status, 0, first.text);
  assert.ok(first.text.includes(`Downloaded Form to ${join(home, 'Form')}`), first.text);
  assert.match(first.text, /install libsecret-tools/i);
  assert.deepEqual(readArgs(log), [join(home, 'Form', 'bin/form.js'), 'setup', '--agent', 'claude']);
  assert.equal(existsSync(join(home, 'Form', '.node')), false);
  assert.notEqual(statSync(join(home, 'Form', 'form')).mode & 0o111, 0);

  write(join(home, 'Form/skill/SKILL.md'), 'old');
  const second = runInstaller(env, ['--agent', 'cursor']);
  assert.equal(second.status, 0, second.text);
  assert.equal(readFileSync(join(home, 'Form/skill/SKILL.md'), 'utf8'), 'name: form\n');
  assert.deepEqual(readArgs(log), [join(home, 'Form', 'bin/form.js'), 'setup', '--agent', 'cursor']);
});

test('Linux install stops without Chrome before writing to the home folder', {
  // The installer also looks in Chrome's usual folders, which a test can't hide on a computer that has it.
  skip: noShell || ['/opt/google/chrome/google-chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/snap/bin/google-chrome'].some((path) => existsSync(path)),
}, () => {
  const sandbox = workspace();
  const home = join(sandbox, 'home');
  mkdirSync(home);
  const runtime = makeEnvironment(sandbox, { chrome: false });
  const result = runInstaller({ PATH: runtime.PATH, HOME: home, FORM_ARCHIVE: packArchive(sandbox) }, []);
  assert.notEqual(result.status, 0);
  assert.match(result.text, /Google Chrome/);
  assert.equal(existsSync(join(home, 'Form')), false);
});

/** A local copy of nodejs.org's downloads, with a fake Node inside. @param {string} sandbox */
function nodeSite(sandbox) {
  const name = 'node-v24.9.0-linux-x64';
  const packed = join(sandbox, 'node pack', name, 'bin');
  mkdirSync(packed, { recursive: true });
  executable(packed, 'node', `if [ "\${1:-}" = "-p" ]; then echo 24; exit 0; fi
printf 'own node\\n' > "\${FORM_TEST_LOG}"`);
  executable(packed, 'npm', 'exit 0');
  const site = join(sandbox, 'site');
  mkdirSync(site);
  const file = join(site, `${name}.tar.gz`);
  assert.equal(spawnSync('tar', ['-czf', file, name], { cwd: join(sandbox, 'node pack') }).status, 0);
  const sum = createHash('sha256').update(readFileSync(file)).digest('hex');
  write(join(site, 'SHASUMS256.txt'), `${'0'.repeat(64)}  node-v24.9.0-linux-arm64.tar.gz\n${sum}  ${name}.tar.gz\n`);
  return { site, file, url: pathToFileURL(site).href };
}

test('Linux install downloads Node when it is missing, too old or has no npm, and checks the download', { skip: noShell }, () => {
  /** @type {[string, EnvironmentOptions][]} */
  const cases = [['missing', { nodeMajor: null }], ['old', { nodeMajor: '18' }], ['no npm', { npm: false }]];
  for (const [label, options] of cases) {
    const sandbox = workspace();
    const home = join(sandbox, 'home with spaces');
    mkdirSync(home);
    const runtime = makeEnvironment(sandbox, options);
    const sums = findExecutable('sha256sum') ?? findExecutable('shasum');
    assert.ok(sums);
    // A script, because shasum is Perl and finds its own files from where it is.
    executable(runtime.fakes, sums.endsWith('shasum') ? 'shasum' : 'sha256sum', `PATH=/usr/bin:/bin exec "${sums}" "$@"`);
    const { file, url } = nodeSite(sandbox);
    const log = join(sandbox, 'node.log');
    const env = { PATH: runtime.PATH, HOME: home, FORM_ARCHIVE: packArchive(sandbox), FORM_NODE_SITE: url, FORM_TEST_LOG: log };
    const good = runInstaller(env, []);
    assert.equal(good.status, 0, `${label}: ${good.text}`);
    assert.match(good.text, /Downloaded Node/);
    assert.equal(readFileSync(log, 'utf8'), 'own node\n', label);
    assert.doesNotMatch(runInstaller(env, []).text, /Downloaded Node/, 'an update keeps it');

    rmSync(join(home, 'Form'), { recursive: true });
    write(file, 'damaged');
    const bad = runInstaller(env, []);
    assert.notEqual(bad.status, 0);
    assert.match(bad.text, /Node download was damaged/);
    assert.equal(existsSync(join(home, 'Form/.node')), false);
  }
});

test('Linux install unpacks secret-tool into its own folder without admin rights', { skip: noShell }, () => {
  const sandbox = workspace();
  const home = join(sandbox, 'home');
  mkdirSync(home);
  const runtime = makeEnvironment(sandbox);
  executable(runtime.fakes, 'apt-get', '[ "$1 $2" = "download libsecret-tools" ] && : > libsecret-tools_1_amd64.deb');
  executable(runtime.fakes, 'dpkg-deb', `mkdir -p "$3/usr/bin"
printf '#!/bin/sh\\nexit \${FORM_TEST_TOOL_EXIT:-2}\\n' > "$3/usr/bin/secret-tool"
/bin/chmod 755 "$3/usr/bin/secret-tool"`);
  const env = { PATH: runtime.PATH, HOME: home, FORM_ARCHIVE: packArchive(sandbox), FORM_TEST_LOG: join(sandbox, 'node.log') };
  const broken = runInstaller({ ...env, FORM_TEST_TOOL_EXIT: '127' }, []);
  assert.equal(broken.status, 0, broken.text);
  assert.match(broken.text, /couldn't get secret-tool/);
  assert.equal(existsSync(join(home, 'Form/.tools')), false);
  const good = runInstaller(env, []);
  assert.match(good.text, /✓ Downloaded secret-tool/);
  assert.ok(existsSync(join(home, 'Form/.tools/usr/bin/secret-tool')));
  assert.doesNotMatch(readFileSync(join(root, 'install.sh'), 'utf8').replace(/"Run this again without sudo\."/, ''), /\bsudo\b|pkexec/);
});

test('Linux install protects other folders, Git copies, and damaged archives during updates', { skip: noShell }, () => {
  const sandbox = workspace();
  const home = join(sandbox, 'home with spaces');
  mkdirSync(home);
  const runtime = makeEnvironment(sandbox);
  const archive = packArchive(sandbox);
  const env = { PATH: runtime.PATH, HOME: home, FORM_TEST_LOG: join(sandbox, 'node.log') };

  write(join(home, 'Form/taxes.txt'), 'mine');
  const other = runInstaller({ ...env, FORM_ARCHIVE: archive }, []);
  assert.notEqual(other.status, 0);
  assert.match(other.text, /already something else at/);
  assert.equal(readFileSync(join(home, 'Form/taxes.txt'), 'utf8'), 'mine');

  rmSync(join(home, 'Form'), { recursive: true, force: true });
  write(join(home, 'Form/package.json'), '{\n  "name": "form"\n}\n');
  write(join(home, 'Form/.git/HEAD'), 'ref: refs/heads/main\n');
  write(join(home, 'Form/mine.txt'), 'keep');
  const git = runInstaller({ ...env, FORM_ARCHIVE: archive }, []);
  assert.notEqual(git.status, 0);
  assert.match(git.text, /Git copy of Form/);
  assert.equal(readFileSync(join(home, 'Form/mine.txt'), 'utf8'), 'keep');

  rmSync(join(home, 'Form/.git'), { recursive: true, force: true });
  const damaged = join(sandbox, 'damaged archive.tar.gz');
  write(damaged, 'not a gzip archive');
  const bad = runInstaller({ ...env, FORM_ARCHIVE: damaged }, []);
  assert.notEqual(bad.status, 0);
  assert.match(bad.text, /damaged/);
  assert.equal(readFileSync(join(home, 'Form/mine.txt'), 'utf8'), 'keep');
  assert.equal(existsSync(join(home, 'Form/skill')), false);
});

test('form launcher checks Node 20, handles spaces, and uses the bundled Node', { skip: noShell }, () => {
  const sandbox = workspace();
  const folder = join(sandbox, 'Form folder with spaces');
  mkdirSync(join(folder, 'bin'), { recursive: true });
  copyFileSync(join(root, 'form'), join(folder, 'form'));
  chmodSync(join(folder, 'form'), 0o755);
  write(join(folder, 'bin/form.js'), '');

  const tools = makeTools(sandbox);
  const fakes = join(sandbox, 'fake commands');
  mkdirSync(fakes, { recursive: true });
  const log = join(sandbox, 'args.log');
  const nodeBody = `if [ "\${1:-}" = "--version" ]; then printf 'v%s.1.0\\n' "\${FORM_TEST_NODE_MAJOR:-20}"; exit 0; fi
{
  for arg in "$@"; do printf '%s\\n' "$arg"; done
} > "\${FORM_TEST_LOG}"`;
  executable(fakes, 'node', nodeBody);
  const env = { PATH: `${fakes}${delimiter}${tools}`, FORM_TEST_LOG: log, FORM_TEST_NODE_MAJOR: '20' };

  const ok = spawnSync(join(folder, 'form'), ['setup', '--agent', 'claude'], { encoding: 'utf8', env });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.deepEqual(readArgs(log), [join(folder, 'bin/form.js'), 'setup', '--agent', 'claude']);

  const old = spawnSync(join(folder, 'form'), ['--help'], { encoding: 'utf8', env: { ...env, FORM_TEST_NODE_MAJOR: '19' } });
  assert.equal(old.status, 1);
  assert.match(old.stderr, /Node 20/);

  rmSync(fakes, { recursive: true, force: true });
  const missing = spawnSync(join(folder, 'form'), ['--help'], { encoding: 'utf8', env: { PATH: tools, FORM_TEST_LOG: log } });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Node 20/);

  const bundled = join(folder, '.node/bin');
  mkdirSync(bundled, { recursive: true });
  executable(bundled, 'node', nodeBody);
  const fromBundle = spawnSync(join(folder, 'form'), ['check'], { encoding: 'utf8', env: { PATH: tools, FORM_TEST_LOG: log } });
  assert.equal(fromBundle.status, 0, fromBundle.stdout + fromBundle.stderr);
  assert.deepEqual(readArgs(log), [join(folder, 'bin/form.js'), 'check']);
});

test('Windows installer keeps PowerShell 5.1 trust boundaries and the batch launcher is space-safe', () => {
  const ps = readFileSync(join(root, 'install.ps1'), 'utf8');
  assert.ok(ps.includes('https://github.com/liammmcauliffe/form/archive/refs/heads/main.zip'));
  assert.ok(ps.includes('$env:FORM_ARCHIVE'));
  assert.ok(ps.includes('(?:--?agent|/agent)'));
  assert.ok(ps.includes('Invoke-WebRequest -UseBasicParsing'));
  assert.ok(ps.includes('Copy-Item -LiteralPath $localArchive -Destination $zipPath'));
  assert.ok(ps.includes("Join-Path $homeDir 'Form'"));
  assert.ok(ps.includes('Expand-Archive -LiteralPath $zipPath'));
  assert.ok(ps.includes("Join-Path $Path '.git'"));
  assert.ok(ps.includes('ReparsePoint'));
  assert.ok(ps.includes('IsPathRooted'));
  assert.ok(ps.includes('GetFullPath'));
  assert.ok(ps.includes('Move-Item -LiteralPath $destination -Destination $backup'));
  assert.ok(ps.includes('Move-Item -LiteralPath $backup -Destination $destination'));
  assert.ok(ps.includes('Move-Item -LiteralPath $sourceRoot -Destination $destination'));
  assert.ok(ps.includes('& node @nodeArgs'));
  assert.ok(ps.includes('IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'));
  assert.doesNotMatch(ps, /\?\?|\?\.|AdditionalChildPath/);
  assert.doesNotMatch(ps, /\bsudo\b|RunAs|Start-Process\s+-Verb|apt-get|winget|choco/);

  const cmd = readFileSync(join(root, 'form.cmd'), 'utf8');
  assert.match(cmd, /^@echo off\r?\n/);
  assert.match(cmd, /where node/);
  assert.match(cmd, /LSS 20/);
  assert.ok(cmd.includes('%LOCALAPPDATA%\\Form\\node\\node.exe'));
  assert.ok(ps.includes('Get-FileHash -LiteralPath $nodeZip -Algorithm SHA256'));
  assert.ok(cmd.includes('node "%~dp0bin\\form.js" %*'));
  assert.ok(cmd.includes('exit /b %ERRORLEVEL%'));
});
