/**
 * Runs Form the way ChatGPT does: real MCP commands, a real browser with the
 * Extension loaded, a throwaway Chrome profile and a throwaway Form folder.
 */
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTENSION_ID, HOST_NAME } from '../src/shared/paths.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const extensionDir = join(root, 'extension');

/** @param {{chromeArgs?: string[], autoSubmit?: boolean, env?: Record<string, string>}} [options] `autoSubmit` is what the Applicant has chosen, if anything */
export async function startForm({ chromeArgs = [], autoSubmit, env: extra = {} } = {}) {
  // Socket paths have a short length limit, so this can't live in the default temp folder.
  const dir = mkdtempSync('/tmp/form-test-');
  const formHome = join(dir, 'home');
  const profile = join(dir, 'profile');
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter((entry) => entry[1] !== undefined)),
    FORM_HOME: formHome,
    // Nothing in a test may reach the public relays.
    FORM_RELAYS: 'none',
    ...extra,
    FORM_KEYCHAIN_SERVICE: `Form test ${dir}`,
  };

  if (autoSubmit !== undefined) {
    mkdirSync(formHome, { mode: 0o700 });
    writeFileSync(join(formHome, 'settings.json'), JSON.stringify({ autoSubmit }));
  }

  const wrapper = join(dir, 'host.sh');
  writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${join(root, 'src/host/main.js')}"\n`);
  chmodSync(wrapper, 0o755);
  mkdirSync(join(profile, 'NativeMessagingHosts'), { recursive: true });
  writeFileSync(
    join(profile, 'NativeMessagingHosts', `${HOST_NAME}.json`),
    JSON.stringify({
      name: HOST_NAME, description: 'Form', path: wrapper, type: 'stdio',
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    }),
  );

  const openBrowser = () =>
    chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: !process.env.HEADED,
      env,
      // People's Chrome keeps the pages they leave for the Back button, and a script waiting in one never answers.
      ignoreDefaultArgs: ['--disable-back-forward-cache'],
      args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, ...chromeArgs],
    });
  const openBot = async () => {
    const client = new Client({ name: 'test-bot', version: '1.0.0' });
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [join(root, 'src/mcp/server.js')], env }),
    );
    return client;
  };

  const browser = await openBrowser();
  const bot = await openBot().catch(async (error) => {
    await browser.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
    throw error;
  });
  const form = {
    formHome,
    env,
    browser,
    bot,

    /** @param {any} page @param {Record<string, any>} answers */
    fill(page, answers) {
      return form.call('fill_form', {
        tab: page.tab,
        answers: Object.entries(answers).map(([label, value]) => ({ field: field(page, label).id, value })),
      });
    },

    /** Sends a command as the Bot. @param {string} name @param {any} [args] @returns {Promise<any>} */
    async call(name, args = {}) {
      const result = /** @type {any} */ (await form.bot.callTool({ name, arguments: args }));
      const text = result.content[0].text;
      if (!result.isError) return JSON.parse(text);
      let body;
      try { body = JSON.parse(text); } catch { throw new Error(text); }
      throw Object.assign(new Error(body.message), { code: body.error });
    },

    /** The browser's page for an address, to check what the site itself sees. @param {string} part */
    page(part) {
      const page = form.browser.pages().find((candidate) => candidate.url().includes(part));
      if (!page) throw new Error(`No open page matches ${part}`);
      return page;
    },

    /** Opens one of Form's own pages. @param {string} path */
    async formPage(path) {
      const page = await form.browser.newPage();
      await page.goto(`chrome-extension://${EXTENSION_ID}/${path}`);
      return page;
    },

    async restartBrowser() {
      await form.browser.close();
      form.browser = await openBrowser();
    },
    async restartBot() {
      await form.bot.close();
      form.bot = await openBot();
    },
    async close() {
      await form.bot.close().catch(() => {});
      await form.browser.close().catch(() => {});
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
  return form;
}

/** Finds a field by its label. @param {any} result @param {string} label */
export function field(result, label) {
  const found = (result.form ?? result).fields.find((/** @type {any} */ candidate) => candidate.label === label);
  if (!found) throw new Error(`No field labelled "${label}"`);
  return found;
}

/** @param {import('node:http').Server} server */
export async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  return `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
}

/** @param {import('node:http').Server} server */
export function closeServer(server) {
  server.closeAllConnections();
  server.close();
}

/** @param {number} interval @param {number} defaultMs */
export function pollEvery(interval, defaultMs) {
  return async (/** @type {() => any} */ check, limitMs = defaultMs) => {
    const deadline = Date.now() + limitMs;
    for (;;) {
      const value = await check();
      if (value || Date.now() > deadline) return value;
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
  };
}

export const eventually = async (/** @type {() => Promise<void> | void} */ check, limitMs = 8000) => {
  const deadline = Date.now() + limitMs;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
};
