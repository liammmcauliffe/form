/**
 * Two-way request/response messaging over any channel that carries JSON.
 * Used by the Extension, the host and the MCP server.
 *
 * Messages: {id, method, params} and {id, result} or {id, error: {code, message}}.
 */
export class FormError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'FormError';
    this.code = code;
  }
}

/** @typedef {(method: string, params: any) => any} RequestHandler */

export class Peer {
  /**
   * @param {(message: object) => void} send
   * @param {RequestHandler} onRequest
   */
  constructor(send, onRequest) {
    this.send = send;
    this.onRequest = onRequest;
    this.nextId = 1;
    /** @type {Map<number, {resolve: (value: any) => void, reject: (error: Error) => void, timer: any}>} */
    this.pending = new Map();
  }

  /** @param {string} method @param {any} [params] @param {number} [timeoutMs] @returns {Promise<any>} */
  request(method, params = {}, timeoutMs = 90_000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new FormError('timeout', `Form didn't get an answer in time (${method}).`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  /** @param {any} message */
  async receive(message) {
    if (!message || typeof message !== 'object') return;
    if (typeof message.method === 'string') {
      let reply;
      try {
        const result = await this.onRequest(message.method, message.params ?? {});
        reply = { id: message.id, result: result ?? null };
      } catch (/** @type {any} */ error) {
        reply = {
          id: message.id,
          error: { code: error?.code ?? 'internal', message: String(error?.message ?? error) },
        };
      }
      try {
        this.send(reply);
      } catch {
        // The other side has gone; it will ask again when it reconnects.
      }
      return;
    }
    const waiting = this.pending.get(message.id);
    if (!waiting) return;
    this.pending.delete(message.id);
    clearTimeout(waiting.timer);
    if (message.error) waiting.reject(new FormError(message.error.code, message.error.message));
    else waiting.resolve(message.result);
  }

  /** @param {Error} error */
  close(error) {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    this.pending.clear();
  }
}
