import { connect } from 'node:net';
import { Peer, FormError } from '../../extension/shared/peer.js';
import { socketPath } from '../shared/paths.js';
import { encodeLine, lineDecoder } from '../shared/framing.js';
import { chromeIsRunning } from '../shared/chrome.js';

/** The MCP server's connection to the host. Reconnects whenever it's needed. */
export class Link {
  /** @type {Promise<Peer> | null} */
  #peer = null;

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
    for (;;) {
      this.#peer ??= this.#open();
      const attempt = this.#peer;
      try {
        return await attempt;
      } catch {
        if (this.#peer === attempt) this.#peer = null;
      }
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw (await chromeIsRunning())
      ? new FormError(
          'extension_not_connected',
          `Chrome is open, but the Form extension isn't connected. Ask the Applicant to check that Form is turned on at chrome://extensions, or run \`${process.platform === 'win32' ? '.\\form.cmd' : './form'} check\` in the Form folder.`,
        )
      : new FormError('chrome_closed', 'Chrome is closed. Ask the Applicant to open Google Chrome, then try again.');
  }

  /** @param {string} method @param {any} [params] @param {{waitMs?: number, timeoutMs?: number}} [options] */
  async request(method, params = {}, { waitMs = 5000, timeoutMs = 165_000 } = {}) {
    const peer = await this.#connected(waitMs);
    return peer.request(method, params, timeoutMs);
  }
}
