import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { scanBufferWithClamd } from './clamd-client.mjs';

test('clamd client parses CLEAN, INFECTED, and fails closed to PENDING_SCAN on outage/malformed reply', async t => {
  const mode = { reply: 'stream: OK\0' };
  const server = net.createServer(socket => {
    const chunks = [];
    socket.on('data', chunk => {
      chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (buf.subarray(0, 10).toString('ascii') === 'zINSTREAM\0' && buf.length >= 14) {
        // Detect zero-length terminator chunk
        if (buf.subarray(buf.length - 4).equals(Buffer.alloc(4))) {
          socket.end(mode.reply);
        }
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();

  const clean = await scanBufferWithClamd(Buffer.from('safe png bytes'), { host: '127.0.0.1', port, timeoutMs: 2000 });
  assert.equal(clean.verdict, 'CLEAN');

  mode.reply = 'stream: Eicar-Signature FOUND\0';
  const infected = await scanBufferWithClamd(Buffer.from('eicar-fixture'), { host: '127.0.0.1', port, timeoutMs: 2000 });
  assert.equal(infected.verdict, 'INFECTED');
  assert.equal(infected.signature, 'Eicar-Signature');

  mode.reply = 'UNKNOWN REPLY\0';
  const weird = await scanBufferWithClamd(Buffer.from('weird'), { host: '127.0.0.1', port, timeoutMs: 2000 });
  assert.equal(weird.verdict, 'PENDING_SCAN');

  // Unreachable port MUST fail closed as PENDING_SCAN (never CLEAN!)
  const offline = await scanBufferWithClamd(Buffer.from('x'), { host: '127.0.0.1', port: 1, timeoutMs: 500 });
  assert.equal(offline.verdict, 'PENDING_SCAN');
});
