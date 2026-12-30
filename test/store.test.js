/** The Extension as someone gets it from the Chrome Web Store: without the rest of Form, and without this folder's id. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { EXTENSION_ID, HOST_NAME } from '../src/shared/paths.js';

const root = fileURLToPath(new URL('..', import.meta.url));

test('someone who starts from the store is told how to install the rest', async () => {
  const dir = mkdtempSync('/tmp/form-store-test-');
  try {
    const packed = spawnSync(process.execPath, [join(root, 'store/package.js')], { env: { ...process.env, FORM_STORE_OUTPUT: dir }, encoding: 'utf8' });
    assert.equal(packed.status, 0, packed.stderr);
    const zip = /Made (.+\.zip)/.exec(packed.stdout)?.[1] ?? '';
    const extension = join(dir, 'extension');
    assert.equal(spawnSync('unzip', ['-q', zip, '-d', extension]).status, 0);
    assert.equal('key' in JSON.parse(readFileSync(join(extension, 'manifest.json'), 'utf8')), false);

    const profile = join(dir, 'profile');
    const open = async () => {
      const browser = await chromium.launchPersistentContext(profile, {
        channel: 'chromium', headless: !process.env.HEADED,
        args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
      });
      const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker');
      return { browser, page: await browser.newPage(), base: new URL('.', worker.url()).href };
    };

    const first = await open();
    try {
      await first.page.addInitScript(() => {
        Object.defineProperty(navigator.clipboard, 'writeText', { value: async (/** @type {string} */ text) => { document.body.dataset.copied = text; } });
      });
      for (const path of ['memory.html', 'panel.html']) {
        await first.page.goto(first.base + path);
        await first.page.getByText('One more step').waitFor();
        assert.equal(await first.page.locator('#offline').isVisible(), false, path);
        // The button has Form's look on both pages, not the browser's grey default.
        const look = await first.page.locator('#install-copy').evaluate((button) => getComputedStyle(button).backgroundColor);
        assert.equal(look, 'rgb(13, 16, 48)', path);
        await first.page.locator('#install-copy').click();
        assert.equal(await first.page.locator('body').getAttribute('data-copied'), 'Install Form for me: https://github.com/liammmcauliffe/form', path);
      }
    } finally {
      await first.browser.close();
    }

    // A connector from before Form was in the store doesn't know this copy's id yet.
    mkdirSync(join(profile, 'NativeMessagingHosts'), { recursive: true });
    writeFileSync(join(profile, 'NativeMessagingHosts', `${HOST_NAME}.json`), JSON.stringify({
      name: HOST_NAME, description: 'Form', path: '/usr/bin/true', type: 'stdio',
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    }));
    const second = await open();
    try {
      await second.page.goto(`${second.base}memory.html`);
      await second.page.getByText('Form needs an update').waitFor();
    } finally {
      await second.browser.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
