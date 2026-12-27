import { endianness } from 'node:os';

/** Newline-delimited JSON, used on the local socket. */
/** @param {(message: any) => void} onMessage */
export function lineDecoder(onMessage) {
  let buffered = '';
  const text = new TextDecoder();
  return (/** @type {Buffer} */ chunk) => {
    buffered += text.decode(chunk, { stream: true });
    let end;
    while ((end = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
      if (line.trim()) onMessage(JSON.parse(line));
    }
  };
}

/** @param {object} message */
export const encodeLine = (message) => JSON.stringify(message) + '\n';

/** Chrome refuses anything larger than 1 MB sent to the Extension. */
const MAX_TO_CHROME = 1024 * 1024;
const LITTLE_ENDIAN = endianness() === 'LE';

/** @param {Buffer} buffer */
function readLength(buffer) {
  return LITTLE_ENDIAN ? buffer.readUInt32LE(0) : buffer.readUInt32BE(0);
}

/** @param {Buffer} buffer @param {number} length */
function writeLength(buffer, length) {
  if (LITTLE_ENDIAN) buffer.writeUInt32LE(length, 0);
  else buffer.writeUInt32BE(length, 0);
}

/** Chrome's native messaging: a 4-byte native-endian length, then JSON. */
/** @param {(message: any) => void} onMessage */
export function nativeDecoder(onMessage) {
  let buffered = Buffer.alloc(0);
  return (/** @type {Buffer} */ chunk) => {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 4) {
      const size = readLength(buffered);
      if (buffered.length < 4 + size) return;
      const body = buffered.subarray(4, 4 + size).toString('utf8');
      buffered = buffered.subarray(4 + size);
      onMessage(JSON.parse(body));
    }
  };
}

/** @param {object} message */
export function encodeNative(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  if (body.length > MAX_TO_CHROME) throw new Error('Message is too large to send to Chrome.');
  const header = Buffer.alloc(4);
  writeLength(header, body.length);
  return Buffer.concat([header, body]);
}
