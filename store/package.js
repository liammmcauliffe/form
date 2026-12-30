/** Builds the file to upload to the Chrome Web Store: npm run store */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const MAX_DESCRIPTION = 132;

/** @param {string} message @returns {never} */
function stop(message) {
  throw new Error(message);
}

/** @param {string} path */
const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

// The store gives the extension its own id, so the key that fixes this folder's id has to come out.
const { key: _, ...manifest } = read('extension/manifest.json');
if (manifest.version !== read('package.json').version) stop('The versions in package.json and extension/manifest.json differ.');
if (manifest.description.length > MAX_DESCRIPTION) stop(`Shorten the manifest's description to ${MAX_DESCRIPTION} characters.`);

const folder = mkdtempSync(join(tmpdir(), 'form-store-'));
try {
  cpSync(join(root, 'extension'), folder, { recursive: true, filter: (path) => !path.endsWith('.DS_Store') });
  writeFileSync(join(folder, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  // The store refuses code that comes from outside the package.
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(js|html)$/.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name);
    if (/<script[^>]+src=["']https?:|\beval\(|new Function\(|\bimport\(["'`]https?:/.test(readFileSync(path, 'utf8'))) {
      stop(`${relative(folder, path)} runs code from outside the extension.`);
    }
  }

  const output = process.env.FORM_STORE_OUTPUT || join(root, 'dist');
  mkdirSync(output, { recursive: true });
  const file = join(output, `form-extension-${manifest.version}.zip`);
  rmSync(file, { force: true });
  const zip = spawnSync('zip', ['-q', '-r', '-X', file, '.'], { cwd: folder, encoding: 'utf8' });
  if (zip.error || zip.status !== 0) stop(`The zip couldn't be made: ${zip.error?.message ?? zip.stderr}`);
  console.log(`✓ Made ${file}`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}

const changed = spawnSync('git', ['status', '--porcelain', '--', 'extension'], { cwd: root, encoding: 'utf8' }).stdout?.trim();
if (changed) console.log(`! It includes changes to extension/ that aren't committed yet. Commit and push them before you upload it, so the copy people download matches.`);
