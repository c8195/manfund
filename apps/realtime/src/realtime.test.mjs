import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import test from 'node:test';
import { computeWebSocketAccept, formatSseEvent, ShardedRealtimeHub } from './hub.mjs';
import { createPgNotifyBridge } from './pg-bridge.mjs';
import { createRealtimeServer, encodeWsTextFrame } from './server.mjs';
import { startRealtimeGateway } from './main.mjs';
import {
  encodeWsCloseFrame,
  encodeWsFrame,
  encodeWsPingFrame,
  WS_OPCODE,
  WsFrameParser,
} from './ws-protocol.mjs';

function makeWsKey() {
  return Buffer.from('manfund-test-nonce-1').toString('base64');
}

function connectRawWs({ port, path = '/api/v1/realtime/ws', origin = 'http://127.0.0.1:3000', initialFrame = null }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    const key = makeWsKey();
    const expectedAccept = computeWebSocketAccept(key);
    let headerBuf = Buffer.alloc(0);
    let upgraded = false;
    const parser = new WsFrameParser({ requireMasked: false, maxPayloadBytes: 2 * 1024 * 1024 });
    const frames = [];
    const waiters = [];

    function dispatchFrames(newFrames, error) {
      if (error) {
        while (waiters.length) waiters.shift().reject(error);
        return;
      }
      for (const f of newFrames) {
        frames.push(f);
        if (waiters.length) waiters.shift().resolve(frames.shift());
      }
    }

    socket.on('error', err => {
      if (!upgraded) reject(err);
      while (waiters.length) waiters.shift().reject(err);
    });

    socket.on('data', chunk => {
      if (!upgraded) {
        headerBuf = Buffer.concat([headerBuf, chunk]);
        const idx = headerBuf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const headText = headerBuf.subarray(0, idx).toString('utf8');
        const leftover = headerBuf.subarray(idx + 4);
        const statusLine = headText.split('\r\n')[0];
        if (!statusLine.startsWith('HTTP/1.1 101')) {
          resolve({ statusLine, headers: headText, socket });
          return;
        }
        assert.ok(headText.includes(`Sec-WebSocket-Accept: ${expectedAccept}`));
        upgraded = true;
        if (leftover.length > 0) {
          const parsed = parser.push(leftover);
          dispatchFrames(parsed.frames, parsed.error);
        }
        resolve({
          statusLine,
          socket,
          sendMaskedText(text) {
            socket.write(encodeWsTextFrame(text, { mask: true }));
          },
          sendRaw(buf) {
            socket.write(buf);
          },
          nextFrame(timeoutMs = 2000) {
            if (frames.length > 0) return Promise.resolve(frames.shift());
            return new Promise((res, rej) => {
              const timer = setTimeout(() => rej(new Error('WS_FRAME_TIMEOUT')), timeoutMs);
              waiters.push({
                resolve(f) {
                  clearTimeout(timer);
                  res(f);
                },
                reject(e) {
                  clearTimeout(timer);
                  rej(e);
                },
              });
            });
          },
          close() {
            socket.destroy();
          },
        });
        return;
      }
      const parsed = parser.push(chunk);
      dispatchFrames(parsed.frames, parsed.error);
    });

    socket.on('connect', () => {
      const req =
        `GET ${path} HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${port}\r\n` +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Origin: ${origin}\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        'Sec-WebSocket-Version: 13\r\n\r\n';
      if (initialFrame) {
        socket.write(Buffer.concat([Buffer.from(req, 'utf8'), initialFrame]));
      } else {
        socket.write(req);
      }
    });
  });
}

test('ShardedRealtimeHub enforces channel membership, blocks, mutes, and circular deadQueue resume', () => {
  const hub = new ShardedRealtimeHub({ shardCount: 4, deadQueueSize: 3 });
  const gotA = [];
  const gotB = [];
  const gotC = [];

  hub.subscribe({ connectionId: 'c1', accountId: 'accA', channels: ['ch1'], send: e => gotA.push(e) });
  hub.subscribe({ connectionId: 'c2', accountId: 'accB', channels: ['ch1'], blockedIds: ['accA'], send: e => gotB.push(e) });
  hub.subscribe({ connectionId: 'c3', accountId: 'accC', channels: ['ch2'], send: e => gotC.push(e) });

  const r1 = hub.publish({ event: 'post.created', channelId: 'ch1', authorId: 'accA', payload: { text: 'hi' } });
  assert.equal(r1.delivered, 1);
  assert.equal(gotA.length, 1);
  assert.equal(gotB.length, 0);
  assert.equal(gotC.length, 0);

  hub.publish({ event: 'post.created', channelId: 'ch1', authorId: 'accZ', payload: { n: 2 } });
  hub.publish({ event: 'post.created', channelId: 'ch1', authorId: 'accZ', payload: { n: 3 } });
  hub.publish({ event: 'post.created', channelId: 'ch1', authorId: 'accZ', payload: { n: 4 } });

  const resumed = hub.resumeSince({ accountId: 'accB', channels: ['ch1'], blockedIds: ['accA'], lastSeq: 1 });
  assert.equal(resumed.truncated, false);
  assert.equal(resumed.events.length, 3);

  const missed = hub.resumeSince({ accountId: 'accA', channels: ['ch1'], lastSeq: 0 });
  assert.equal(missed.truncated, false);

  hub.publish({ event: 'post.created', channelId: 'ch1', authorId: 'accZ', payload: { n: 5 } });
  const tooOld = hub.resumeSince({ accountId: 'accA', channels: ['ch1'], lastSeq: 1 });
  assert.equal(tooOld.truncated, true);

  assert.equal(formatSseEvent({ seq: 5, event: 'ping', data: { ok: true } }), 'id: 5\nevent: ping\ndata: {"ok":true}\n\n');
  assert.equal(computeWebSocketAccept('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
});

test('ShardedRealtimeHub isolates broken subscribers and validates presence status', () => {
  const hub = new ShardedRealtimeHub();
  const good = [];
  hub.subscribe({ connectionId: 'bad', accountId: 'a1', channels: ['ch'], send: () => { throw new Error('socket closed'); } });
  hub.subscribe({ connectionId: 'ok', accountId: 'a2', channels: ['ch'], send: e => good.push(e) });
  const res = hub.publish({ event: 'typing', channelId: 'ch', payload: {} });
  assert.equal(res.delivered, 1);
  assert.equal(good.length, 1);
  assert.throws(() => hub.setPresence('a1', 'invalid'), /INVALID_PRESENCE/);
  assert.equal(hub.setPresence('a1', 'online', 'On set').seq, 2);
});

test('encodeWsTextFrame handles 7-bit, 16-bit, and 64-bit payload lengths accurately', () => {
  const fSmall = encodeWsTextFrame('hi');
  assert.equal(fSmall[0], 0x81);
  assert.equal(fSmall[1], 2);

  const med = 'a'.repeat(300);
  const fMed = encodeWsTextFrame(med);
  assert.equal(fMed[1], 126);
  assert.equal(fMed.readUInt16BE(2), 300);

  const big = 'b'.repeat(70000);
  const fBig = encodeWsTextFrame(big);
  assert.equal(fBig[1], 127);
  assert.equal(Number(fBig.readBigUInt64BE(2)), 70000);
  assert.equal(fBig.length, 10 + 70000);
});

test('WsFrameParser round-trips 7/16/64-bit (>64KB), coalesced, fragmented, and control frames', () => {
  const parser = new WsFrameParser({ maxPayloadBytes: 1048576, requireMasked: true });

  const small = encodeWsTextFrame('hello', { mask: true });
  const medText = 'm'.repeat(500);
  const med = encodeWsTextFrame(medText, { mask: true });
  const bigText = 'X'.repeat(70 * 1024);
  const big = encodeWsTextFrame(bigText, { mask: true });

  // Coalesce all 3 frames and feed byte-by-byte / partial slices
  const combined = Buffer.concat([small, med, big]);
  const collected = [];
  for (let i = 0; i < combined.length; i += 97) {
    const res = parser.push(combined.subarray(i, i + 97));
    assert.equal(res.error, null);
    collected.push(...res.frames);
  }
  assert.equal(collected.length, 3);
  assert.equal(collected[0].text, 'hello');
  assert.equal(collected[1].text, medText);
  assert.equal(collected[2].text, bigText);

  // Fragmented text frame with interleaved ping
  const frag1 = encodeWsFrame({ opcode: WS_OPCODE.TEXT, payload: Buffer.from('hel'), fin: false, mask: true });
  const ping = encodeWsPingFrame('hb', { mask: true });
  const frag2 = encodeWsFrame({ opcode: WS_OPCODE.CONTINUATION, payload: Buffer.from('lo!'), fin: true, mask: true });
  const fragRes = parser.push(Buffer.concat([frag1, ping, frag2]));
  assert.equal(fragRes.error, null);
  assert.equal(fragRes.frames.length, 2);
  assert.equal(fragRes.frames[0].type, 'ping');
  assert.equal(fragRes.frames[1].text, 'hello!');

  const closeBuf = encodeWsCloseFrame(1000, 'going away', { mask: true });
  const closeRes = parser.push(closeBuf);
  assert.equal(closeRes.error, null);
  assert.equal(closeRes.frames.length, 1);
  assert.equal(closeRes.frames[0].type, 'close');
  assert.equal(closeRes.frames[0].code, 1000);
  assert.equal(closeRes.frames[0].reason, 'going away');
});

test('WsFrameParser rejects unmasked client frames (1002), RSV!=0 (1002), invalid UTF-8 (1007), and >1MiB (1009)', () => {
  const pUnmasked = new WsFrameParser({ requireMasked: true });
  assert.equal(pUnmasked.push(encodeWsTextFrame('unmasked', { mask: false })).error.code, 1002);

  const pRsv = new WsFrameParser({ requireMasked: true });
  const rsvFrame = encodeWsTextFrame('rsv', { mask: true });
  rsvFrame[0] |= 0x40; // RSV1 = 1
  assert.equal(pRsv.push(rsvFrame).error.code, 1002);

  const pUtf8 = new WsFrameParser({ requireMasked: true });
  const badUtf8 = encodeWsFrame({ opcode: WS_OPCODE.TEXT, payload: Buffer.from([0xff, 0xfe, 0xfd]), fin: true, mask: true });
  assert.equal(pUtf8.push(badUtf8).error.code, 1007);

  const pCloseUtf8 = new WsFrameParser({ requireMasked: true });
  const badClose = encodeWsFrame({
    opcode: WS_OPCODE.CLOSE,
    payload: Buffer.concat([Buffer.from([0x03, 0xe8]), Buffer.from([0xc3, 0x28])]),
    fin: true,
    mask: true,
  });
  assert.equal(pCloseUtf8.push(badClose).error.code, 1007);

  const pBig = new WsFrameParser({ maxPayloadBytes: 1024, requireMasked: true });
  assert.equal(pBig.push(encodeWsTextFrame('z'.repeat(2000), { mask: true })).error.code, 1009);
});

test('ShardedRealtimeHub enforces CustomFilter drop/warn/blur, thread_mute, and mandatory bypass', () => {
  const hub = new ShardedRealtimeHub();
  const got = [];
  hub.subscribe({
    connectionId: 'c1',
    accountId: 'acc1',
    channels: ['ch1'],
    mutedThreads: ['root-muted'],
    customFilters: [
      { phrase: 'spoiler', action: 'hide', contexts: ['feed'] },
      { phrase: 'caution', action: 'blur', contexts: ['feed'] },
      { phrase: 'notice', action: 'warn', contexts: ['notifications'] },
    ],
    send: e => got.push(e),
  });

  // Thread mute drops
  hub.publish({ event: 'post.created', channelId: 'ch1', rootPostId: 'root-muted', payload: { body: 'hello' } });
  assert.equal(got.length, 0);

  // CustomFilter hide drops before emit
  hub.publish({ event: 'post.created', channelId: 'ch1', filterContext: 'feed', payload: { body: 'Big spoiler here' } });
  assert.equal(got.length, 0);

  // CustomFilter blur attaches filterMatch without mutating other frames
  hub.publish({ event: 'post.created', channelId: 'ch1', filterContext: 'feed', payload: { body: 'Take caution' } });
  assert.equal(got.length, 1);
  assert.equal(got[0].filterMatch.action, 'blur');
  assert.deepEqual(got[0].filterMatch.matched, ['caution']);

  // Mandatory notification bypasses hide CustomFilter
  hub.publish({
    event: 'notification.created',
    recipientIds: ['acc1'],
    filterContext: 'feed',
    mandatory: true,
    payload: { title: 'spoiler security alert' },
  });
  assert.equal(got.length, 2);
  assert.equal(got[1].filterMatch, undefined);

  // Private channel.created with explicit recipientIds delivers to creator before channel_member insert
  const gotOther = [];
  hub.subscribe({ connectionId: 'c2', accountId: 'accOther', channels: ['priv-ch-1'], send: e => gotOther.push(e) });
  hub.publish({
    event: 'channel.created',
    channelId: 'priv-ch-1',
    recipientIds: ['acc1'],
    payload: { id: 'priv-ch-1', channelType: 'private' },
  });
  assert.equal(got.length, 3);
  assert.equal(got[2].event, 'channel.created');
  assert.equal(gotOther.length, 0);

  // filters_changed control-plane event bypasses mutedThreads and CustomFilter
  hub.publish({
    event: 'filters_changed',
    recipientIds: ['acc1'],
    rootPostId: 'root-muted',
    payload: { table: 'mf_governance.thread_mute', op: 'INSERT', body: 'spoiler' },
  });
  assert.equal(got.length, 4);
  assert.equal(got[3].event, 'filters_changed');
});

test('ShardedRealtimeHub deadQueue diagnostics: old_conn_still_open, missed_events_evicted, conn_not_found, and re-filtered replay', () => {
  const hub = new ShardedRealtimeHub({ deadQueueSize: 2, deadQueueTtlMs: 5000 });
  const got = [];
  const unsub = hub.subscribe({
    connectionId: 'conn-1',
    accountId: 'acc1',
    channels: ['ch1'],
    send: e => got.push(e),
  });

  // While open -> old_conn_still_open
  assert.deepEqual(hub.resumeConnection({ connectionId: 'conn-1', accountId: 'acc1', lastSeq: 0 }), {
    ok: false,
    reason: 'old_conn_still_open',
    latestSeq: 0,
  });

  // Wrong account -> conn_not_found
  assert.equal(hub.resumeConnection({ connectionId: 'conn-1', accountId: 'acc2', lastSeq: 0 }).reason, 'conn_not_found');

  // Disconnect and publish 2 events (fits deadQueueSize=2)
  unsub();
  hub.publish({ event: 'post.created', channelId: 'ch1', authorId: 'authorA', payload: { body: 'safe one' } });
  hub.publish({ event: 'post.created', channelId: 'ch1', authorId: 'authorB', payload: { body: 'secret leak' } });

  // Refresh subscriber while disconnected to add a hide filter on 'secret'
  hub.refreshSubscriber('acc1', { customFilters: [{ phrase: 'secret', action: 'hide', contexts: ['feed'] }] });

  const resumed = hub.resumeConnection({ connectionId: 'conn-1', accountId: 'acc1', lastSeq: 0 });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.reason, 'success');
  assert.equal(resumed.events.length, 1);
  assert.equal(resumed.events[0].payload.body, 'safe one');

  // Consumed resume entry is gone
  assert.equal(hub.resumeConnection({ connectionId: 'conn-1', accountId: 'acc1', lastSeq: 0 }).reason, 'conn_not_found');

  // Test eviction
  const unsub2 = hub.subscribe({ connectionId: 'conn-2', accountId: 'acc1', channels: ['ch1'], send: () => {} });
  unsub2();
  hub.publish({ event: 'post.created', channelId: 'ch1', payload: { n: 1 } });
  hub.publish({ event: 'post.created', channelId: 'ch1', payload: { n: 2 } });
  hub.publish({ event: 'post.created', channelId: 'ch1', payload: { n: 3 } });
  const evicted = hub.resumeConnection({ connectionId: 'conn-2', accountId: 'acc1', lastSeq: 2 });
  assert.equal(evicted.ok, false);
  assert.equal(evicted.reason, 'missed_events_evicted');
});

test('ShardedRealtimeHub authCheckInterval reaper closes revoked sessions (4001) and purges deadQueue', async () => {
  const hub = new ShardedRealtimeHub();
  const closed = [];
  const activeSessions = new Set(['sess-1', 'sess-2']);

  hub.subscribe({
    connectionId: 'c-active',
    accountId: 'acc1',
    sessionId: 'sess-1',
    send: () => {},
    close: info => closed.push(info),
  });
  const unsubIdle = hub.subscribe({
    connectionId: 'c-idle',
    accountId: 'acc2',
    sessionId: 'sess-2',
    send: () => {},
  });
  unsubIdle(); // Moves c-idle into deadQueue

  hub.startAuthReaper({
    intervalMs: 40,
    checkActiveSessions: async ids => ids.filter(id => activeSessions.has(id)),
  });

  activeSessions.delete('sess-1');
  activeSessions.delete('sess-2');

  await new Promise(r => setTimeout(r, 120));
  hub.stopAuthReaper();

  assert.equal(closed.length, 1);
  assert.equal(closed[0].code, 4001);
  assert.equal(hub.connectionCount, 0);
  assert.equal(hub.resumeConnection({ connectionId: 'c-idle', accountId: 'acc2', lastSeq: 0 }).reason, 'conn_not_found');
});

test('createRealtimeServer enforces strict CSWSH Origin, single-use/expired tickets, WS 70KB round-trip, 1007 UTF-8 close, and resume', async t => {
  const tickets = new Map();
  const { server, hub } = createRealtimeServer({
    allowedOrigins: ['http://127.0.0.1:3000'],
    pingIntervalMs: 0,
    issueTicket: async ({ token, origin, ttlSeconds }) => {
      if (token !== 'session-bearer-123456') return null;
      const ticket = `tkt_${Math.random().toString(36).slice(2)}_abcdef123456`;
      tickets.set(ticket, {
        accountId: 'acc1',
        sessionId: 'sess-1',
        channels: ['ch1'],
        origin,
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
      return { ticket, expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(), ttlSeconds };
    },
    consumeTicket: async (ticket, origin) => {
      const rec = tickets.get(ticket);
      if (!rec) return null;
      tickets.delete(ticket);
      if (rec.expiresAt <= Date.now()) return null;
      if (origin && rec.origin !== origin) return null;
      return { accountId: rec.accountId, sessionId: rec.sessionId, channels: rec.channels };
    },
    authorize: async tok => (tok === 'valid-ticket-123456' ? { accountId: 'acc1', channels: [] } : null),
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const openSockets = [];
  t.after(() => {
    hub.stopAuthReaper();
    for (const s of openSockets) s.destroy();
    server.closeAllConnections?.();
    server.close();
  });
  const trackWs = async opts => {
    const conn = await connectRawWs(opts);
    if (conn?.socket) openSockets.push(conn.socket);
    return conn;
  };
  const { port } = server.address();

  // Health
  const health = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/health`);
  assert.equal(health.status, 200);
  const healthBody = await health.json();
  assert.equal(healthBody.status, 'ok');

  // Wrong Origin -> 403 on ticket, SSE, and WS
  const badTicketOrigin = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/ticket`, {
    method: 'POST',
    headers: { origin: 'https://evil.invalid', authorization: 'Bearer session-bearer-123456' },
  });
  assert.equal(badTicketOrigin.status, 403);

  const badSseOrigin = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/stream?ticket=valid-ticket-123456`, {
    headers: { origin: 'https://evil.invalid' },
  });
  assert.equal(badSseOrigin.status, 403);

  const badWs = await trackWs({ port, origin: 'https://evil.invalid' });
  assert.ok(badWs.statusLine.startsWith('HTTP/1.1 403'));
  badWs.socket.destroy();

  // Issue ticket -> single-use
  const tktRes = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/ticket`, {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:3000', authorization: 'Bearer session-bearer-123456' },
  });
  assert.equal(tktRes.status, 201);
  const { ticket } = await tktRes.json();

  // WS upgrade with coalesced initial masked ping frame in TCP head
  const initialPing = encodeWsPingFrame('init', { mask: true });
  const ws = await trackWs({
    port,
    path: `/api/v1/realtime/ws?ticket=${ticket}`,
    origin: 'http://127.0.0.1:3000',
    initialFrame: initialPing,
  });
  const connectedFrame = await ws.nextFrame();
  assert.equal(JSON.parse(connectedFrame.text).event, 'connected');
  const connId = JSON.parse(connectedFrame.text).payload.connectionId;
  const pongFrame = await ws.nextFrame();
  assert.equal(pongFrame.type, 'pong');
  assert.equal(pongFrame.payload.toString('utf8'), 'init');

  // Replay ticket fails (single-use)
  const reuseWs = await trackWs({
    port,
    path: `/api/v1/realtime/ws?ticket=${ticket}`,
    origin: 'http://127.0.0.1:3000',
  });
  assert.ok(reuseWs.statusLine.startsWith('HTTP/1.1 401'));
  reuseWs.socket.destroy();

  // 70KB (>64KB) WS round-trip over live socket
  const bigStr = 'M'.repeat(70 * 1024);
  ws.sendMaskedText(JSON.stringify({ type: 'echo', payload: bigStr }));
  const gotEcho = await ws.nextFrame();
  assert.equal(gotEcho.type, 'text');
  assert.equal(JSON.parse(gotEcho.text).payload, bigStr);

  // Close socket cleanly, wait until hub moves connId to deadQueue, publish event while offline, reconnect
  ws.sendRaw(encodeWsCloseFrame(1000, 'reconnect-test', { mask: true }));
  const ackClose = await ws.nextFrame();
  assert.equal(ackClose.type, 'close');
  ws.close();
  assert.equal(hub.connectionCount, 0);
  hub.publish({ event: 'post.created', channelId: 'ch1', payload: { text: 'missed while away' } });

  const tkt2Res = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/ticket`, {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:3000', authorization: 'Bearer session-bearer-123456' },
  });
  const { ticket: ticket2 } = await tkt2Res.json();
  const ws2 = await trackWs({
    port,
    path: `/api/v1/realtime/ws?ticket=${ticket2}&connectionId=${connId}&seq=0`,
    origin: 'http://127.0.0.1:3000',
  });
  const f1 = await ws2.nextFrame();
  const f2 = await ws2.nextFrame();
  assert.equal(JSON.parse(f1.text).event, 'connected');
  assert.equal(JSON.parse(f2.text).event, 'post.created');
  assert.equal(JSON.parse(f2.text).payload.text, 'missed while away');

  // Invalid UTF-8 from client -> server closes with 1007
  const badUtf8 = encodeWsFrame({ opcode: WS_OPCODE.TEXT, payload: Buffer.from([0xff, 0xfe]), fin: true, mask: true });
  ws2.sendRaw(badUtf8);
  const closeFrame = await ws2.nextFrame();
  assert.equal(closeFrame.type, 'close');
  assert.equal(closeFrame.code, 1007);
  ws2.close();

  // SSE valid ticket + session revocation reaper emits session.revoked
  const activeSet = new Set(['sess-1']);
  hub.startAuthReaper({
    intervalMs: 60_000,
    checkActiveSessions: async ids => ids.filter(id => activeSet.has(id)),
  });
  const tkt3Res = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/ticket`, {
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:3000', authorization: 'Bearer session-bearer-123456' },
  });
  const { ticket: ticket3 } = await tkt3Res.json();
  const okRes = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/stream?ticket=${ticket3}&connectionId=missing-conn&seq=0`, {
    headers: { origin: 'http://127.0.0.1:3000' },
  });
  assert.equal(okRes.status, 200);
  const reader = okRes.body.getReader();
  const dec = new TextDecoder();
  let sseText = '';
  const readChunk = async () => {
    const { value, done } = await reader.read();
    if (!done && value) sseText += dec.decode(value, { stream: true });
    return done;
  };
  while (!sseText.includes('reconnect_diagnostic')) {
    if (await readChunk()) break;
  }
  assert.ok(sseText.includes('event: connected'));
  assert.ok(sseText.includes('event: reconnect_diagnostic'));
  assert.ok(sseText.includes('conn_not_found'));

  // Revoke session -> session.revoked + stream end
  activeSet.delete('sess-1');
  await hub.runAuthCheck();
  while (!(await readChunk())) {
    // Drain until stream closes
  }
  hub.stopAuthReaper();
  assert.ok(sseText.includes('event: session.revoked'));

  // Expired ticket rejected with 401
  tickets.set('expired-ticket-123456', {
    accountId: 'acc1',
    sessionId: 'sess-1',
    channels: ['ch1'],
    origin: 'http://127.0.0.1:3000',
    expiresAt: Date.now() - 1000,
  });
  const expRes = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/stream?ticket=expired-ticket-123456`, {
    headers: { origin: 'http://127.0.0.1:3000' },
  });
  assert.equal(expRes.status, 401);
});

test('createPgNotifyBridge hydrates events, refreshes subscriber state, and silently refreshes safety_block target', async () => {
  const hub = new ShardedRealtimeHub();
  const blockerEvents = [];
  const blockedEvents = [];

  hub.subscribe({
    connectionId: 'c-blocker',
    accountId: 'acc-blocker',
    sessionId: 'sess-blocker',
    channels: ['ch1'],
    send: e => blockerEvents.push(e),
  });
  hub.subscribe({
    connectionId: 'c-blocked',
    accountId: 'acc-blocked',
    sessionId: 'sess-blocked',
    channels: ['ch1'],
    send: e => blockedEvents.push(e),
  });

  const queries = [];
  class FakePgClient extends EventEmitter {
    async connect() {}
    async query(sql) {
      queries.push(sql);
      return { rows: [] };
    }
    async end() {}
  }

  const refreshCalls = [];
  const workerPool = {
    async query(sql, params) {
      if (sql.includes('hydrate_realtime_event')) {
        return { rows: [{ data: { id: params[1], body: 'hydrated long body', channelId: 'ch1' } }] };
      }
      if (sql.includes('refresh_realtime_subscriber_state')) {
        const sid = params[0];
        refreshCalls.push(sid);
        if (sid === 'sess-blocker') {
          return { rows: [{ state: { ok: true, channels: ['ch1'], blockedIds: ['acc-blocked'], mutedIds: [], mutedThreads: [], customFilters: [] } }] };
        }
        if (sid === 'sess-blocked') {
          return { rows: [{ state: { ok: true, channels: ['ch1'], blockedIds: ['acc-blocker'], mutedIds: [], mutedThreads: [], customFilters: [] } }] };
        }
      }
      return { rows: [] };
    },
  };

  hub.subscribe({
    connectionId: 'c-unrelated',
    accountId: 'acc-unrelated',
    sessionId: 'sess-unrelated',
    channels: ['ch1'],
    send: () => {},
  });

  const bridge = createPgNotifyBridge({
    pgConfig: { host: '127.0.0.1' },
    workerPool,
    hub,
    ClientClass: FakePgClient,
  });

  await bridge.start();
  assert.equal(bridge.isListening(), true);
  assert.ok(queries.includes('LISTEN mf_realtime'));

  // Hydrated channel post
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'post',
    event: 'post.created',
    table: 'mf_community.channel_post',
    op: 'INSERT',
    id: '00000000-0000-0000-0000-000000000001',
    channelId: 'ch1',
    authorId: 'acc-other',
    needsHydration: true,
  }));
  assert.equal(blockerEvents.length, 1);
  assert.equal(blockerEvents[0].payload.body, 'hydrated long body');

  // safety_block notifies ONLY blocker with filters_changed, silently refreshing ONLY silentRefreshIds
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'filters_changed',
    event: 'filters_changed',
    table: 'mf_profile.safety_block',
    op: 'INSERT',
    id: '00000000-0000-0000-0000-000000000002',
    recipientIds: ['acc-blocker'],
    silentRefreshIds: ['acc-blocked'],
  }));
  assert.deepEqual(refreshCalls, ['sess-blocker', 'sess-blocked']);
  assert.equal(blockerEvents.length, 2);
  assert.equal(blockerEvents[1].event, 'filters_changed');
  assert.equal(blockedEvents.length, 1); // Blocked user received ZERO filters_changed notifications

  // Subsequent post from blocker is now dropped for blocked user via silent mutual-block refresh
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'post',
    event: 'post.created',
    table: 'mf_community.channel_post',
    op: 'INSERT',
    id: '00000000-0000-0000-0000-000000000003',
    channelId: 'ch1',
    authorId: 'acc-blocker',
    needsHydration: true,
  }));
  assert.equal(blockedEvents.length, 1);

  await bridge.stop();
  assert.equal(bridge.isListening(), false);
  assert.ok(queries.includes('UNLISTEN mf_realtime'));
});

test('startRealtimeGateway starts HTTP gateway without PG bridge and closes cleanly', async () => {
  const gw = await startRealtimeGateway({
    port: 0,
    enablePgBridge: false,
    pingIntervalMs: 0,
  });
  const res = await fetch(`${gw.url}/api/v1/realtime/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.pgListening, false);
  await gw.close();
});

test('WsFrameParser rejects 64-bit length 0x8000000000000000n with 1002 INVALID_64BIT_LENGTH', () => {
  const parserMsb = new WsFrameParser({ requireMasked: true });
  const msbFrame = Buffer.alloc(14);
  msbFrame[0] = 0x81; // FIN + TEXT
  msbFrame[1] = 0xff; // MASK + 127
  msbFrame.writeBigUInt64BE(0x8000000000000000n, 2);
  const resMsb = parserMsb.push(msbFrame);
  assert.equal(resMsb.error?.code, 1002);
  assert.equal(resMsb.error?.reason, 'INVALID_64BIT_LENGTH');

  // 0x7fffffffffffffffn is valid 63-bit length and hits 1009 PAYLOAD_TOO_LARGE instead of 1002
  const parserMax = new WsFrameParser({ requireMasked: true });
  const maxFrame = Buffer.alloc(14);
  maxFrame[0] = 0x81;
  maxFrame[1] = 0xff;
  maxFrame.writeBigUInt64BE(0x7fffffffffffffffn, 2);
  const resMax = parserMax.push(maxFrame);
  assert.equal(resMax.error?.code, 1009);
  assert.equal(resMax.error?.reason, 'PAYLOAD_TOO_LARGE');
});

test('encodeWsCloseFrame truncates multibyte UTF-8 reason at <= 123 byte codepoint boundaries without 1007', () => {
  const cases = [
    { reason: '€'.repeat(50), expected: '€'.repeat(41) }, // 41 * 3 = 123 bytes
    { reason: '🚀'.repeat(40), expected: '🚀'.repeat(30) }, // 30 * 4 = 120 bytes
    { reason: 'a'.repeat(121) + '🚀tail', expected: 'a'.repeat(121) }, // 4-byte char straddles byte 123
    { reason: 'a'.repeat(122) + '€tail', expected: 'a'.repeat(122) }, // 3-byte char straddles byte 123
  ];
  for (const { reason, expected } of cases) {
    const parser = new WsFrameParser({ requireMasked: true });
    const frame = encodeWsCloseFrame(1000, reason, { mask: true });
    const res = parser.push(frame);
    assert.equal(res.error, null);
    assert.equal(res.frames.length, 1);
    assert.equal(res.frames[0].type, 'close');
    assert.equal(res.frames[0].code, 1000);
    assert.equal(res.frames[0].reason, expected);
    assert.ok(Buffer.byteLength(res.frames[0].reason, 'utf8') <= 123);
  }
});

test('createPgNotifyBridge refreshAccount falls through sessionIds[0] failure to sessionIds[1]', async () => {
  const hub = new ShardedRealtimeHub();
  const got = [];
  hub.subscribe({
    connectionId: 'c1',
    accountId: 'acc1',
    sessionId: 'sess-stale',
    channels: ['ch1'],
    send: e => got.push(e),
  });
  hub.subscribe({
    connectionId: 'c2',
    accountId: 'acc1',
    sessionId: 'sess-active',
    channels: ['ch1'],
    send: () => {},
  });

  const attempted = [];
  const errors = [];
  const workerPool = {
    async query(sql, params) {
      if (sql.includes('refresh_realtime_subscriber_state')) {
        const sid = params[0];
        attempted.push(sid);
        if (sid === 'sess-stale') {
          return { rows: [{ state: { ok: false, reason: 'SESSION_INVALID_OR_REVOKED' } }] };
        }
        return {
          rows: [{
            state: {
              ok: true,
              channels: ['ch1', 'ch2'],
              blockedIds: ['acc-blocked'],
              mutedIds: [],
              mutedThreads: [],
              customFilters: [],
            },
          }],
        };
      }
      return { rows: [] };
    },
  };

  const bridge = createPgNotifyBridge({
    pgConfig: { host: '127.0.0.1' },
    workerPool,
    hub,
    onError: err => errors.push(err),
  });

  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'filters_changed',
    event: 'filters_changed',
    table: 'mf_governance.custom_filter',
    op: 'INSERT',
    id: '00000000-0000-0000-0000-000000000010',
    recipientIds: ['acc1'],
  }));

  assert.deepEqual(attempted, ['sess-stale', 'sess-active']);
  assert.equal(errors.length, 0);

  // New channel 'ch2' is now active and author 'acc-blocked' is blocked
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'post',
    event: 'post.created',
    table: 'mf_community.channel_post',
    op: 'INSERT',
    id: '00000000-0000-0000-0000-000000000011',
    channelId: 'ch2',
    authorId: 'acc-allowed',
    payload: { body: 'allowed in ch2' },
  }));
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'post',
    event: 'post.created',
    table: 'mf_community.channel_post',
    op: 'INSERT',
    id: '00000000-0000-0000-0000-000000000012',
    channelId: 'ch2',
    authorId: 'acc-blocked',
    payload: { body: 'should be blocked' },
  }));

  assert.equal(got.length, 2);
  assert.equal(got[0].event, 'filters_changed');
  assert.equal(got[1].payload.id, '00000000-0000-0000-0000-000000000011');
});

test('ShardedRealtimeHub.publishTyping & WS { type: "typing" } frame verify membership inside hub', async t => {
  const hub = new ShardedRealtimeHub();
  const gotMember = [];
  const gotOutsider = [];
  hub.subscribe({ connectionId: 'c1', accountId: 'acc1', channels: ['ch1'], send: e => gotMember.push(e) });
  hub.subscribe({ connectionId: 'c2', accountId: 'acc2', channels: ['ch2'], send: e => gotOutsider.push(e) });

  const denied = hub.publishTyping({ connectionId: 'c1', accountId: 'acc1', channelId: 'ch2', isTyping: true });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'NOT_CHANNEL_MEMBER');
  assert.equal(gotOutsider.length, 0);

  const ok = hub.publishTyping({ connectionId: 'c1', accountId: 'acc1', channelId: 'ch1', rootPostId: 'root-1', isTyping: true });
  assert.equal(ok.ok, true);
  assert.equal(gotMember.length, 1);
  assert.equal(gotMember[0].event, 'typing.updated');
  assert.equal(gotMember[0].payload.accountId, 'acc1');
  assert.equal(gotMember[0].payload.rootPostId, 'root-1');
  assert.equal(gotMember[0].payload.isTyping, true);

  // Live WS server typing frame test
  const { server, hub: wsHub } = createRealtimeServer({
    allowedOrigins: ['http://127.0.0.1:3000'],
    pingIntervalMs: 0,
    authorize: async tok => (tok === 'ws-typing-tok-123456' ? { accountId: 'acc1', channels: ['ch1'] } : null),
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const sockets = [];
  t.after(() => {
    for (const s of sockets) s.destroy();
    server.closeAllConnections?.();
    server.close();
  });

  const peerEvents = [];
  wsHub.subscribe({ connectionId: 'peer-1', accountId: 'accPeer', channels: ['ch1'], send: e => peerEvents.push(e) });

  const { port } = server.address();
  const ws = await connectRawWs({
    port,
    path: '/api/v1/realtime/ws?ticket=ws-typing-tok-123456',
    origin: 'http://127.0.0.1:3000',
  });
  sockets.push(ws.socket);
  await ws.nextFrame(); // connected

  ws.sendMaskedText(JSON.stringify({ type: 'typing', channelId: 'ch-not-member', isTyping: true }));
  ws.sendMaskedText(JSON.stringify({ type: 'typing', channelId: 'ch1', rootPostId: 'r99', isTyping: true }));

  const frame = await ws.nextFrame();
  const parsed = JSON.parse(frame.text);
  assert.equal(parsed.event, 'typing.updated');
  assert.equal(parsed.channelId, 'ch1');
  assert.equal(parsed.payload.accountId, 'acc1');
  assert.equal(parsed.payload.rootPostId, 'r99');
  assert.equal(peerEvents.length, 1);
  assert.equal(peerEvents[0].event, 'typing.updated');
});

test('createPgNotifyBridge routes join_request.updated and server_draft with connectionId echo suppression', async () => {
  const hub = new ShardedRealtimeHub();
  const requesterEvents = [];
  const adminEvents = [];
  const outsiderEvents = [];

  hub.subscribe({ connectionId: 'conn-req', accountId: 'acc-req', channels: [], send: e => requesterEvents.push(e) });
  hub.subscribe({ connectionId: 'conn-adm', accountId: 'acc-adm', channels: ['ch-priv'], send: e => adminEvents.push(e) });
  hub.subscribe({ connectionId: 'conn-out', accountId: 'acc-out', channels: ['ch-other'], send: e => outsiderEvents.push(e) });

  const hydratedTables = [];
  const workerPool = {
    async query(sql, params) {
      if (sql.includes('hydrate_realtime_event')) {
        hydratedTables.push(params[0]);
        if (params[0] === 'mf_community.channel_join_request') {
          return {
            rows: [{
              data: {
                id: params[1],
                channelId: 'ch-priv',
                requesterId: 'acc-req',
                status: 'APPROVED',
                recipientIds: ['acc-req', 'acc-adm'],
              },
            }],
          };
        }
        if (params[0] === 'mf_community.server_draft') {
          return {
            rows: [{
              data: {
                id: params[1],
                ownerId: 'acc-req',
                scope: 'channel',
                targetId: 'ch-priv',
                version: 2,
                connectionId: 'conn-req',
              },
            }],
          };
        }
      }
      return { rows: [] };
    },
  };

  const bridge = createPgNotifyBridge({
    pgConfig: { host: '127.0.0.1' },
    workerPool,
    hub,
  });

  // join_request.updated has channelId=null at top-level so non-member requester receives it
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'channel',
    event: 'join_request.updated',
    table: 'mf_community.channel_join_request',
    op: 'UPDATE',
    id: '00000000-0000-0000-0000-000000000021',
    channelId: null,
    recipientIds: ['acc-req', 'acc-adm'],
  }));

  assert.equal(requesterEvents.length, 1);
  assert.equal(requesterEvents[0].event, 'join_request.updated');
  assert.equal(requesterEvents[0].payload.channelId, 'ch-priv');
  assert.equal(adminEvents.length, 1);
  assert.equal(outsiderEvents.length, 0);

  // server_draft upsert preserves connectionId
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'channel',
    event: 'draft.updated',
    table: 'mf_community.server_draft',
    op: 'UPDATE',
    id: '00000000-0000-0000-0000-000000000022',
    channelId: null,
    connectionId: 'conn-req',
    recipientIds: ['acc-req'],
  }));

  assert.equal(requesterEvents.length, 2);
  assert.equal(requesterEvents[1].event, 'draft.updated');
  assert.equal(requesterEvents[1].connectionId, 'conn-req');
  assert.equal(requesterEvents[1].payload.connectionId, 'conn-req');

  // server_draft DELETE skips hydration and preserves connectionId from top-level envelope
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'channel',
    event: 'draft.deleted',
    table: 'mf_community.server_draft',
    op: 'DELETE',
    id: '00000000-0000-0000-0000-000000000022',
    channelId: null,
    connectionId: 'conn-req',
    recipientIds: ['acc-req'],
    payload: { id: '00000000-0000-0000-0000-000000000022', targetId: 'ch-priv', connectionId: 'conn-req' },
  }));

  assert.equal(requesterEvents.length, 3);
  assert.equal(requesterEvents[2].event, 'draft.deleted');
  assert.equal(requesterEvents[2].connectionId, 'conn-req');
  assert.deepEqual(hydratedTables, ['mf_community.channel_join_request', 'mf_community.server_draft']);
});

test('createPgNotifyBridge hydrates M4 tables and delivers quote.detached (authorId=null) even across blockedIds', async () => {
  const hub = new ShardedRealtimeHub();
  const viewerEvents = [];
  const quotingEvents = [];
  const bystanderEvents = [];

  // Viewer has blocked BOTH quoting and quoted authors; quote.detached (authorId: null) must still arrive
  hub.subscribe({
    connectionId: 'conn-viewer',
    accountId: 'acc-viewer',
    channels: [],
    blockedIds: ['acc-quoting', 'acc-quoted'],
    send: e => viewerEvents.push(e),
  });
  hub.subscribe({
    connectionId: 'conn-quoting',
    accountId: 'acc-quoting',
    channels: [],
    send: e => quotingEvents.push(e),
  });
  hub.subscribe({
    connectionId: 'conn-bystander',
    accountId: 'acc-bystander',
    channels: [],
    send: e => bystanderEvents.push(e),
  });

  const hydratedTables = [];
  const workerPool = {
    async query(sql, params) {
      if (sql.includes('hydrate_realtime_event')) {
        const [tbl, id] = params;
        hydratedTables.push(tbl);
        if (tbl === 'mf_community.quote_post') {
          if (id === '00000000-0000-0000-0000-000000000101') {
            return {
              rows: [{
                data: {
                  id,
                  quotingPostId: 'q-post-1',
                  quotedPostId: 'p-post-1',
                  consentStatus: 'DETACHED_BY_AUTHOR',
                  detachedAt: '2026-12-24T06:00:00Z',
                  recipientIds: null,
                },
              }],
            };
          }
          return {
            rows: [{
              data: {
                id,
                quotingPostId: 'q-post-priv',
                quotedPostId: 'p-post-1',
                consentStatus: 'DETACHED_BY_AUTHOR',
                recipientIds: ['acc-quoting', 'acc-quoted'],
              },
            }],
          };
        }
        if (tbl === 'mf_community.threadgate_policy') {
          return { rows: [{ data: { postId: id, replyScope: 'MENTIONED', allowQuotes: true } }] };
        }
        if (tbl === 'mf_community.creative_poll') {
          return { rows: [{ data: { pollId: id, postId: 'p-post-1', votesCount: 3, skipsCount: 1 } }] };
        }
        if (tbl === 'mf_community.feed_like') {
          return { rows: [{ data: { postId: id, likeCount: 4 } }] };
        }
        if (tbl === 'mf_community.feed_repost') {
          return { rows: [{ data: { postId: id, repostCount: 2 } }] };
        }
      }
      return { rows: [] };
    },
  };

  const bridge = createPgNotifyBridge({
    pgConfig: { host: '127.0.0.1' },
    workerPool,
    hub,
  });

  // 1. Public quote.detached with authorId: null delivers to all open viewers even with mutual blocks
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'post',
    event: 'quote.detached',
    table: 'mf_community.quote_post',
    op: 'UPDATE',
    id: '00000000-0000-0000-0000-000000000101',
    authorId: null,
    recipientIds: null,
  }));

  assert.equal(viewerEvents.length, 1);
  assert.equal(viewerEvents[0].event, 'quote.detached');
  assert.equal(viewerEvents[0].payload.consentStatus, 'DETACHED_BY_AUTHOR');
  assert.equal(quotingEvents.length, 1);

  // 2. Scoped non-public quote.detached delivers only to quoting + quoted accounts
  await bridge.handleNotification(JSON.stringify({
    v: 1,
    category: 'post',
    event: 'quote.detached',
    table: 'mf_community.quote_post',
    op: 'UPDATE',
    id: '00000000-0000-0000-0000-000000000102',
    authorId: null,
    recipientIds: ['acc-quoting', 'acc-quoted'],
  }));
  assert.equal(quotingEvents.length, 2);
  assert.equal(bystanderEvents.length, 1); // Only got public detach #1, not scoped #2

  // 3. Remaining M4 HYDRATABLE_TABLES trigger hydration on INSERT/UPDATE
  for (const [evName, tableName, id] of [
    ['threadgate.updated', 'mf_community.threadgate_policy', '00000000-0000-0000-0000-000000000103'],
    ['poll.updated', 'mf_community.creative_poll', '00000000-0000-0000-0000-000000000104'],
    ['post.liked', 'mf_community.feed_like', '00000000-0000-0000-0000-000000000105'],
    ['post.reposted', 'mf_community.feed_repost', '00000000-0000-0000-0000-000000000106'],
  ]) {
    await bridge.handleNotification(JSON.stringify({
      v: 1,
      category: 'post',
      event: evName,
      table: tableName,
      op: 'INSERT',
      id,
      recipientIds: null,
    }));
  }

  assert.deepEqual(hydratedTables, [
    'mf_community.quote_post',
    'mf_community.quote_post',
    'mf_community.threadgate_policy',
    'mf_community.creative_poll',
    'mf_community.feed_like',
    'mf_community.feed_repost',
  ]);
  assert.ok(bystanderEvents.some(e => e.event === 'threadgate.updated' && e.payload.replyScope === 'MENTIONED'));
  assert.ok(bystanderEvents.some(e => e.event === 'poll.updated' && e.payload.votesCount === 3));
  assert.ok(bystanderEvents.some(e => e.event === 'post.liked' && e.payload.likeCount === 4));
  assert.ok(bystanderEvents.some(e => e.event === 'post.reposted' && e.payload.repostCount === 2));
});
