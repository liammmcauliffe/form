import { JobProgress } from './job-progress.js';
import { connect } from 'node:net';
import { Peer, FormError } from '../../extension/shared/peer.js';
import { socketPath, storeUrl } from '../shared/paths.js';
import { encodeLine, lineDecoder } from '../shared/framing.js';
import { chromeState } from '../shared/chrome.js';
import { chromeLeftLongAgo } from '../shared/chrome-left.js';

const RETRY_MS = 200;
/** How long Chrome has to be missing before Form says it's closed, in case it's just being opened. */
const GONE_MS = 400;

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The MCP server's connection to the host. Reconnects whenever it's needed. */
export class Link {
  jobs = new JobProgress();
  /** @type {Promise<Peer> | null} */
  #peer = null;
  /** The look for Chrome that's under way. @type {Promise<import('../shared/chrome.js').ChromeState> | undefined} */
  #look;
  /** The check that Chrome stays gone, shared by every call waiting for it. @type {Promise<boolean> | undefined} */
  #gone;

  /** Looks for Chrome. Looking can take a second on Windows, so only one look runs at a time. */
  #lookForChrome() {
    this.#look ??= chromeState().catch(() => /** @type {const} */ ('unknown')).finally(() => { this.#look = undefined; });
    return this.#look;
  }

  /**
   * Whether Chrome is closed, and not just restarting. False if that isn't certain. A restart can take
   * longer than GONE_MS, above all on a Mac, so Chrome also has to have left a good while ago.
   */
  #chromeIsGone() {
    const check = async () => {
      if (!chromeLeftLongAgo()) return false;
      if ((await this.#lookForChrome()) !== 'closed') return false;
      await sleep(GONE_MS);
      // A look that another call began earlier would prove less, so it doesn't count.
      await this.#look;
      return (await this.#lookForChrome()) === 'closed';
    };
    this.#gone ??= check().finally(() => { this.#gone = undefined; });
    return this.#gone;
  }

  /** @returns {Promise<Peer>} */
  #open() {
    return new Promise((resolve, reject) => {
      const socket = connect(socketPath());
      const peer = new Peer(
        (message) => {
          if (socket.destroyed) throw new FormError('disconnected', 'Chrome disconnected.');
          socket.write(encodeLine(message));
        },
        () => {
          throw new FormError('unknown_method', 'The MCP server takes no requests.');
        },
      );
      socket.once('connect', () => {
        // Once the agent's app has gone, an idle connection mustn't keep the server running. A request
        // under way still does, through its own timer, so a tool with several steps finishes first.
        socket.unref();
        resolve(peer);
      });
      socket.on('data', lineDecoder((message) => void peer.receive(message)));
      socket.on('error', reject);
      socket.on('close', () => {
        this.#peer = null;
        peer.close(
          new FormError(
            'disconnected',
            "Chrome disconnected before finishing. Check the page's state before trying again.",
          ),
        );
      });
    });
  }

  /** @param {number} waitMs @returns {Promise<Peer>} */
  async #connected(waitMs) {
    const deadline = Date.now() + waitMs;
    let closed = false;
    /** @type {Promise<void> | undefined} */
    let foundClosed;
    for (;;) {
      this.#peer ??= this.#open();
      const attempt = this.#peer;
      try {
        return await attempt;
      } catch {
        if (this.#peer === attempt) this.#peer = null;
      }
      if (closed || Date.now() >= deadline) break;
      // Looking goes on beside the retries, so a slow look never holds up a connection.
      foundClosed ??= new Promise((resolve) => {
        void this.#chromeIsGone().then((gone) => {
          closed = gone;
          if (gone) resolve();
        });
      });
      await Promise.race([sleep(RETRY_MS), foundClosed]);
    }
    throw !closed && (await this.#lookForChrome()) === 'running'
      ? new FormError(
          'extension_not_connected',
          `Chrome is open, but the Form extension isn't connected. Check chrome://extensions in the Applicant's profile. Enable Form if disabled. Only if missing, add Form from ${storeUrl()}. Then run \`${process.platform === 'win32' ? '.\\form.cmd' : './form'} check\` in the Form folder.`,
        )
      : new FormError('chrome_closed', 'Chrome is closed. Ask the Applicant to open Google Chrome, then try again.');
  }

  /** @param {string} method @param {any} [params] @param {{waitMs?: number, timeoutMs?: number}} [options] */
  async request(method, params = {}, { waitMs = 5000, timeoutMs = 165_000 } = {}) {
    const peer = await this.#connected(waitMs);
    return peer.request(method, params, timeoutMs);
  }
}
