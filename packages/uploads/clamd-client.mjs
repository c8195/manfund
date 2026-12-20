import net from 'node:net';

const DEFAULT_CHUNK_SIZE = 16 * 1024;
const MAX_SCAN_BYTES = 25 * 1024 * 1024;

/**
 * Zero-dependency ClamAV clamd TCP client using the official zINSTREAM protocol (R19).
 * Talks to an isolated clamd daemon (no GPL code linked).
 * ALWAYS fails closed to PENDING_SCAN on timeout, outage, or unexpected response.
 */
export function scanBufferWithClamd(bytes, {
  host = '127.0.0.1',
  port = 3310,
  timeoutMs = 5000,
  chunkSize = DEFAULT_CHUNK_SIZE,
} = {}) {
  if (!Buffer.isBuffer(bytes)) {
    return Promise.resolve({ verdict: 'PENDING_SCAN', reason: 'INVALID_BUFFER' });
  }
  if (bytes.length > MAX_SCAN_BYTES) {
    return Promise.resolve({ verdict: 'PENDING_SCAN', reason: 'SIZE_LIMIT' });
  }
  const parsedPort = Number(port);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    return Promise.resolve({ verdict: 'PENDING_SCAN', reason: 'INVALID_PORT' });
  }

  return new Promise(resolve => {
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    const socket = net.createConnection({ host, port: parsedPort });
    socket.setTimeout(timeoutMs);

    const chunks = [];
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
        const len = Buffer.alloc(4);
        len.writeUInt32BE(slice.length, 0);
        socket.write(len);
        socket.write(slice);
      }
      socket.write(Buffer.alloc(4));
    });

    socket.on('data', chunk => {
      chunks.push(chunk);
    });

    socket.on('end', () => {
      const reply = Buffer.concat(chunks).toString('utf8').replaceAll('\0', '').trim();
      if (reply === 'stream: OK') {
        finish({ verdict: 'CLEAN', reply });
        return;
      }
      const match = /^stream: (.+) FOUND$/.exec(reply);
      if (match) {
        finish({ verdict: 'INFECTED', signature: match[1], reply });
        return;
      }
      finish({ verdict: 'PENDING_SCAN', reason: 'UNEXPECTED_REPLY', reply });
    });

    socket.on('timeout', () => finish({ verdict: 'PENDING_SCAN', reason: 'TIMEOUT' }));
    socket.on('error', () => finish({ verdict: 'PENDING_SCAN', reason: 'UNREACHABLE' }));
  });
}
