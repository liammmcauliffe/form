/** A Nostr relay with just what Form uses: it passes events on to whoever asked for their topic, and keeps none. */
import { WebSocketServer } from 'ws';

export async function startRelay() {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  /** @type {Map<import('ws').WebSocket, {id: string, topic: string}>} */
  const wants = new Map();
  /** Everything a relay gets to see. @type {any[]} */
  const seen = [];
  server.on('connection', (socket) => {
    socket.on('close', () => wants.delete(socket));
    socket.on('message', (data) => {
      const [kind, first, filter] = JSON.parse(String(data));
      if (kind === 'REQ') {
        wants.set(socket, { id: first, topic: filter['#x'][0] });
        socket.send(JSON.stringify(['EOSE', first]));
      } else if (kind === 'EVENT') {
        seen.push(first);
        socket.send(JSON.stringify(['OK', first.id, true, '']));
        for (const [other, { id, topic }] of wants) {
          if (first.tags.some((/** @type {string[]} */ tag) => tag[0] === 'x' && tag[1] === topic)) other.send(JSON.stringify(['EVENT', id, first]));
        }
      }
    });
  });
  await new Promise((resolve) => server.once('listening', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    url: `ws://127.0.0.1:${port}`,
    seen,
    close: () => new Promise((resolve) => {
      for (const socket of server.clients) socket.terminate();
      server.close(resolve);
    }),
  };
}
