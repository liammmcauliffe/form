/** A Nostr relay with just what Form uses: it passes events on to whoever asked for their topic, and keeps none. */
import { WebSocketServer } from 'ws';

export async function startRelay() {
  /** @type {Map<import('ws').WebSocket, {id: string, topic: string}>} */
  const wants = new Map();
  /** Everything a relay gets to see. @type {any[]} */
  const seen = [];
  /** @param {any} event */
  const pass = (event) => {
    for (const [other, { id, topic }] of wants) {
      if (event.tags.some((/** @type {string[]} */ tag) => tag[0] === 'x' && tag[1] === topic)) other.send(JSON.stringify(['EVENT', id, event]));
    }
  };

  /** Another address for the same relay. Shutting it cuts off whoever uses it, and nobody else. */
  async function door() {
    let isShut = false;
    /** How often someone connected. */
    let visits = 0;
    // A shut one refuses people but keeps its port, which something else could take otherwise.
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1', verifyClient: () => !isShut });
    server.on('connection', (socket) => {
      visits++;
      socket.on('close', () => wants.delete(socket));
      socket.on('message', (data) => {
        const [kind, first, filter] = JSON.parse(String(data));
        if (kind === 'REQ') {
          wants.set(socket, { id: first, topic: filter['#x'][0] });
          socket.send(JSON.stringify(['EOSE', first]));
        } else if (kind === 'EVENT') {
          seen.push(first);
          socket.send(JSON.stringify(['OK', first.id, true, '']));
          pass(first);
        }
      });
    });
    await new Promise((resolve) => server.once('listening', () => resolve(undefined)));
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    const shut = () => {
      isShut = true;
      for (const socket of server.clients) socket.terminate();
    };
    return {
      url: `ws://127.0.0.1:${port}`,
      shut,
      open: () => void (isShut = false),
      visits: () => visits,
      close: () => new Promise((resolve) => {
        shut();
        server.close(resolve);
      }),
    };
  }

  const main = await door();
  return { url: main.url, seen, door, pass, close: main.close };
}
