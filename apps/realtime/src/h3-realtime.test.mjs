import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { createValkeyCacheClient } from '../../../packages/platform/cache-valkey.mjs';
import { CircularRingBuffer, computeWebSocketAccept, ShardedRealtimeHub } from './hub.mjs';
import { startRealtimeGateway } from './main.mjs';
import { createPgNotifyBridge } from './pg-bridge.mjs';
import { createRealtimeServer, encodeWsTextFrame } from './server.mjs';
import { WsFrameParser } from './ws-protocol.mjs';

function connectRawWs({ port, path = '/api/v1/realtime/ws', origin = 'http://127.0.0.1:3000' }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    const key = Buffer.from('manfund-h3-test-key').toString('base64');
    const expectedAccept = computeWebSocketAccept(key);
    let headerBuf = Buffer.alloc(0);
    let upgraded = false;
    const parser = new WsFrameParser({ requireMasked: false, maxPayloadBytes: 1024 * 1024 });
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
      socket.write(
        `GET ${path} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Origin: ${origin}\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          'Sec-WebSocket-Version: 13\r\n\r\n',
      );
    });
  });
}

test('CircularRingBuffer provides O(1) fixed-capacity wraparound, shift, peek, and iteration', () => {
  const ring = new CircularRingBuffer(3);
  assert.equal(ring.capacity, 3);
  assert.equal(ring.length, 0);
  assert.equal(ring.peekFirst(), undefined);
  assert.equal(ring.peekLast(), undefined);
  assert.equal(ring.shift(), undefined);

  assert.equal(ring.push('a'), undefined);
  assert.equal(ring.push('b'), undefined);
  assert.equal(ring.push('c'), undefined);
  assert.equal(ring.length, 3);
  assert.equal(ring.peekFirst(), 'a');
  assert.equal(ring.peekLast(), 'c');

  // Wraparound eviction returns oldest item
  assert.equal(ring.push('d'), 'a');
  assert.equal(ring.push('e'), 'b');
  assert.deepEqual([...ring], ['c', 'd', 'e']);
  assert.equal(ring.at(0), 'c');
  assert.equal(ring.at(-1), 'e');
  assert.equal(ring.at(3), undefined);

  assert.equal(ring.shift(), 'c');
  assert.equal(ring.length, 2);
  assert.deepEqual(ring.toArray(), ['d', 'e']);

  assert.equal(ring.push('f'), undefined);
  assert.deepEqual(ring.toArray(), ['d', 'e', 'f']);

  ring.clear();
  assert.equal(ring.length, 0);
  assert.equal(ring.peekFirst(), undefined);

  const zeroRing = new CircularRingBuffer(0);
  assert.equal(zeroRing.push('x'), 'x');
  assert.equal(zeroRing.length, 0);
});

test('ShardedRealtimeHub uses CircularRingBuffer for deadQueue and inactiveConns queues and caps maxInactiveConns', async () => {
  const defaultHub = new ShardedRealtimeHub();
  assert.equal(defaultHub.maxInactiveConns, 10_000);
  assert.ok(defaultHub.deadQueue instanceof CircularRingBuffer);

  const hub = new ShardedRealtimeHub({ deadQueueSize: 3, deadQueueTtlMs: 50, maxInactiveConns: 2 });
  const u1 = hub.subscribe({ connectionId: 'c1', accountId: 'a1', channels: ['ch1'], send: () => {} });
  const u2 = hub.subscribe({ connectionId: 'c2', accountId: 'a2', channels: ['ch1'], send: () => {} });
  const u3 = hub.subscribe({ connectionId: 'c3', accountId: 'a3', channels: ['ch1'], send: () => {} });

  u1();
  const c1Entry = hub.inactiveConns.get('c1');
  assert.ok(c1Entry.queue instanceof CircularRingBuffer);

  // Wait for c1 to expire, then disconnect c2 and c3 -> expired c1 is pruned before evicting
  await new Promise(r => setTimeout(r, 70));
  u2();
  u3();
  assert.equal(hub.inactiveConns.has('c1'), false);
  assert.equal(hub.evictedInactiveConns, 0);
  assert.equal(hub.inactiveConns.size, 2);

  // Disconnect c4 while c2 and c3 are unexpired -> oldest (c2) is evicted
  const u4 = hub.subscribe({ connectionId: 'c4', accountId: 'a4', channels: ['ch1'], send: () => {} });
  u4();
  assert.equal(hub.inactiveConns.size, 2);
  assert.equal(hub.inactiveConns.has('c2'), false);
  assert.equal(hub.inactiveConns.has('c3'), true);
  assert.equal(hub.inactiveConns.has('c4'), true);
  assert.equal(hub.evictedInactiveConns, 1);

  assert.equal(hub.resumeConnection({ connectionId: 'c2', accountId: 'a2', lastSeq: 0 }).reason, 'conn_not_found');

  // Verify per-connection ring buffer eviction & replay
  hub.publish({ event: 'post.created', channelId: 'ch1', payload: { n: 1 } });
  hub.publish({ event: 'post.created', channelId: 'ch1', payload: { n: 2 } });
  hub.publish({ event: 'post.created', channelId: 'ch1', payload: { n: 3 } });
  const res3 = hub.resumeConnection({ connectionId: 'c3', accountId: 'a3', lastSeq: 0 });
  assert.equal(res3.ok, true);
  assert.deepEqual(res3.events.map(e => e.payload.n), [1, 2, 3]);

  hub.publish({ event: 'post.created', channelId: 'ch1', payload: { n: 4 } });
  const res4Evicted = hub.resumeConnection({ connectionId: 'c4', accountId: 'a4', lastSeq: 0 });
  assert.equal(res4Evicted.ok, false);
  assert.equal(res4Evicted.reason, 'missed_events_evicted');
});

test('createPgNotifyBridge enforces bounded concurrency, drop-newest backpressure, and drain on stop()', async () => {
  const hub = new ShardedRealtimeHub();
  const delivered = [];
  hub.subscribe({ connectionId: 'c1', accountId: 'acc1', channels: ['ch1'], send: e => delivered.push(e) });

  let activeHydrations = 0;
  let peakHydrations = 0;
  const resolvers = [];
  const workerPool = {
    async query(sql, params) {
      if (sql.includes('hydrate_realtime_event')) {
        activeHydrations += 1;
        peakHydrations = Math.max(peakHydrations, activeHydrations);
        await new Promise(resolve => resolvers.push(resolve));
        activeHydrations -= 1;
        return { rows: [{ data: { id: params[1], channelId: 'ch1' } }] };
      }
      return { rows: [] };
    },
  };

  const errors = [];
  const bridge = createPgNotifyBridge({
    pgConfig: { host: '127.0.0.1' },
    workerPool,
    hub,
    maxConcurrency: 2,
    maxQueueDepth: 2,
    onError: err => errors.push(err),
  });

  // 2 run immediately, 2 queue, 5th and 6th are drop-newest
  const tasks = [];
  for (let i = 1; i <= 6; i += 1) {
    tasks.push(
      bridge.handleNotification(
        JSON.stringify({
          event: 'post.created',
          table: 'mf_community.channel_post',
          id: `00000000-0000-0000-0000-00000000000${i}`,
          channelId: 'ch1',
          needsHydration: true,
        }),
      ),
    );
  }

  // Wait microtask for first 2 hydrations to enter workerPool.query
  await new Promise(r => setTimeout(r, 10));
  assert.equal(activeHydrations, 2);
  const midStats = bridge.getStats();
  assert.equal(midStats.inFlightCount, 2);
  assert.equal(midStats.queuedCount, 2);
  assert.equal(midStats.droppedCount, 2);
  assert.equal(errors.length, 2);
  assert.equal(errors[0].code, 'REALTIME_BRIDGE_BACKPRESSURE');
  assert.equal(errors[1].code, 'REALTIME_BRIDGE_BACKPRESSURE');

  // Start stop() before resolving tasks; stop() must wait for all 4 accepted tasks to finish
  let stopResolved = false;
  const stopPromise = bridge.stop().then(() => {
    stopResolved = true;
  });

  // Release first 2 tasks -> queued 3rd and 4th start
  while (resolvers.length < 2) await new Promise(r => setTimeout(r, 5));
  resolvers.shift()();
  resolvers.shift()();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(stopResolved, false);
  assert.equal(activeHydrations, 2);

  // Release 3rd and 4th tasks
  while (resolvers.length < 2) await new Promise(r => setTimeout(r, 5));
  resolvers.shift()();
  resolvers.shift()();

  const results = await Promise.all(tasks);
  await stopPromise;

  assert.equal(stopResolved, true);
  assert.equal(peakHydrations, 2);
  assert.equal(delivered.length, 4);
  assert.deepEqual(delivered.map(d => d.payload.id), [
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000004',
  ]);
  assert.equal(results[4].dropped, true);
  assert.equal(results[5].dropped, true);
  assert.equal(bridge.getStats().processedCount, 4);
  assert.equal(bridge.getStats().inFlightCount, 0);
  assert.equal(bridge.getStats().queuedCount, 0);
});

test('createPgNotifyBridge enforces control-plane ordering barriers and batched/deduped refresh with sequential session fallthrough', async () => {
  const hub = new ShardedRealtimeHub();
  const eventsA = [];
  const eventsB = [];

  hub.subscribe({ connectionId: 'ca1', accountId: 'accA', sessionId: 'sessA-stale', channels: ['ch1'], send: e => eventsA.push(e) });
  hub.subscribe({ connectionId: 'ca2', accountId: 'accA', sessionId: 'sessA-live', channels: ['ch1'], send: () => {} });
  hub.subscribe({ connectionId: 'cb1', accountId: 'accB', sessionId: 'sessB', channels: ['ch1'], send: e => eventsB.push(e) });

  // Extra 6 connected accounts to test deduped bounded batch refresh on safety_block
  for (let i = 1; i <= 6; i += 1) {
    hub.subscribe({ connectionId: `cx-${i}-1`, accountId: `accX-${i}`, sessionId: `sessX-${i}`, channels: ['ch1'], send: () => {} });
    hub.subscribe({ connectionId: `cx-${i}-2`, accountId: `accX-${i}`, sessionId: `sessX-${i}`, channels: ['ch1'], send: () => {} });
  }

  let releaseSlowPost;
  const slowPostGate = new Promise(resolve => {
    releaseSlowPost = resolve;
  });

  let activeRefresh = 0;
  let peakRefresh = 0;
  const refreshLog = [];
  const execOrder = [];

  let memberAddedToChAdded = false;
  const workerPool = {
    async query(sql, params) {
      if (sql.includes('hydrate_realtime_event')) {
        const id = params[1];
        if (id === '00000000-0000-0000-0000-000000000101') {
          await slowPostGate;
          execOrder.push('slow-post-before');
          return { rows: [{ data: { id, body: 'before barrier', channelId: 'ch1' } }] };
        }
        execOrder.push(`post-${id.slice(-3)}`);
        return { rows: [{ data: { id, body: 'after barrier', channelId: 'ch1' } }] };
      }
      if (sql.includes('refresh_realtime_subscriber_state')) {
        const sid = params[0];
        refreshLog.push(sid);
        activeRefresh += 1;
        peakRefresh = Math.max(peakRefresh, activeRefresh);
        await new Promise(r => setTimeout(r, 15));
        activeRefresh -= 1;

        if (sid === 'sessA-stale') {
          return { rows: [{ state: { ok: false, reason: 'SESSION_REVOKED' } }] };
        }
        if (sid === 'sessA-live') {
          execOrder.push('barrier-refresh-accA');
          return {
            rows: [{
              state: {
                ok: true,
                channels: ['ch1', 'ch-new'],
                blockedIds: ['accBlocked'],
                mutedIds: [],
                mutedThreads: [],
                customFilters: [],
              },
            }],
          };
        }
        if (sid === 'sessB') {
          return {
            rows: [{
              state: {
                ok: true,
                channels: memberAddedToChAdded ? ['ch1', 'ch-added'] : ['ch1'],
                blockedIds: [],
                mutedIds: [],
                mutedThreads: [],
                customFilters: [],
              },
            }],
          };
        }
        return {
          rows: [{
            state: {
              ok: true,
              channels: ['ch1'],
              blockedIds: [],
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
    maxConcurrency: 8,
    refreshConcurrency: 3,
  });

  // 1) Slow post enters in-flight
  const p1 = bridge.handleNotification({
    event: 'post.created',
    table: 'mf_community.channel_post',
    id: '00000000-0000-0000-0000-000000000101',
    channelId: 'ch1',
    authorId: 'accBlocked',
    needsHydration: true,
  });

  // 2) Control-plane barrier (filters_changed) arrives while slow post is in-flight
  const p2 = bridge.handleNotification({
    event: 'filters_changed',
    category: 'filters_changed',
    table: 'mf_profile.safety_block',
    id: '00000000-0000-0000-0000-000000000102',
    recipientIds: ['accA'],
    silentRefreshIds: [
      'accX-1', 'accX-1', 'accX-2', 'accX-3', 'accX-4', 'accX-5', 'accX-6', 'accB', 'accB',
    ],
  });

  // 3) Subsequent post from accBlocked and post in ch-new arrive behind barrier
  const p3 = bridge.handleNotification({
    event: 'post.created',
    table: 'mf_community.channel_post',
    id: '00000000-0000-0000-0000-000000000103',
    channelId: 'ch1',
    authorId: 'accBlocked',
    needsHydration: true,
  });
  const p4 = bridge.handleNotification({
    event: 'post.created',
    table: 'mf_community.channel_post',
    id: '00000000-0000-0000-0000-000000000104',
    channelId: 'ch-new',
    authorId: 'accOk',
    needsHydration: true,
  });

  // Before releasing slow post, barrier has NOT started!
  await new Promise(r => setTimeout(r, 20));
  assert.equal(refreshLog.length, 0);

  releaseSlowPost();
  await Promise.all([p1, p2, p3, p4]);

  // Barrier ran AFTER slow post and BEFORE posts 103 & 104
  assert.equal(execOrder[0], 'slow-post-before');
  assert.equal(execOrder[1], 'barrier-refresh-accA');
  assert.ok(execOrder.indexOf('post-103') > 1);
  assert.ok(execOrder.indexOf('post-104') > 1);

  // accA saw: post 101 (before block), filters_changed, post 104 (ch-new), and DROPPED post 103 (now blocked!)
  assert.deepEqual(
    eventsA.map(e => `${e.event}:${e.payload.id || ''}`),
    [
      'post.created:00000000-0000-0000-0000-000000000101',
      'filters_changed:00000000-0000-0000-0000-000000000102',
      'post.created:00000000-0000-0000-0000-000000000104',
    ],
  );

  // Sequential per-account fallthrough preserved: sessA-stale -> sessA-live
  const idxStale = refreshLog.indexOf('sessA-stale');
  const idxLive = refreshLog.indexOf('sessA-live');
  assert.ok(idxStale !== -1 && idxLive > idxStale);

  // Deduped: 8 unique accounts total (accA + accB + 6 accX), each refreshed once
  for (let i = 1; i <= 6; i += 1) {
    assert.equal(refreshLog.filter(s => s === `sessX-${i}`).length, 1);
  }
  assert.equal(refreshLog.filter(s => s === 'sessB').length, 1);
  // Bounded concurrent batching (peak > 1 and <= refreshConcurrency=3)
  assert.ok(peakRefresh >= 2 && peakRefresh <= 3, `Expected bounded peakRefresh in [2,3], got ${peakRefresh}`);

  // Also test channel.member_added barrier ordering: post on ch-added arrives after membership refresh
  memberAddedToChAdded = true;
  const p5 = bridge.handleNotification({
    event: 'channel.member_added',
    channelId: 'ch-added',
    recipientIds: ['accB'],
  });
  const p6 = bridge.handleNotification({
    event: 'post.created',
    channelId: 'ch-added',
    payload: { id: 'p-added-1', body: 'welcome' },
  });
  await Promise.all([p5, p6]);
  assert.ok(eventsB.some(e => e.event === 'channel.member_added'));
  assert.ok(eventsB.some(e => e.event === 'post.created' && e.payload.id === 'p-added-1'));
});

test('ShardedRealtimeHub replicates via Pub/Sub with loop prevention, syncs remote presence, and avoids PG double-delivery', async () => {
  const valkey = createValkeyCacheClient();
  const pubsub = valkey.createPubSubAdapter();

  let pubsubPublishCount = 0;
  const trackedPubSub = {
    get backend() {
      return pubsub.backend;
    },
    get connected() {
      return pubsub.connected;
    },
    publish(channel, message) {
      pubsubPublishCount += 1;
      return pubsub.publish(channel, message);
    },
    subscribe(channel, handler) {
      return pubsub.subscribe(channel, handler);
    },
    unsubscribe(channel, handler) {
      return pubsub.unsubscribe(channel, handler);
    },
    close() {
      return pubsub.close();
    },
  };

  const hubA = new ShardedRealtimeHub({ nodeId: 'node-a', pubsub: trackedPubSub });
  const hubB = new ShardedRealtimeHub({ nodeId: 'node-b', pubsub: trackedPubSub });
  await Promise.all([hubA.startPubSub(), hubB.startPubSub()]);

  const gotA = [];
  const gotB = [];
  hubA.subscribe({ connectionId: 'ca', accountId: 'accA', channels: ['ch1'], send: e => gotA.push(e) });
  hubB.subscribe({ connectionId: 'cb', accountId: 'accB', channels: ['ch1'], send: e => gotB.push(e) });

  // Local hubA publish replicates once to hubB and does not loop back into hubA
  hubA.publish({ event: 'post.created', channelId: 'ch1', payload: { id: 'p1' } });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(pubsubPublishCount, 1);
  assert.equal(gotA.length, 1);
  assert.equal(gotB.length, 1);
  assert.equal(gotB[0].payload.id, 'p1');

  // Presence sync across nodes via pubsub
  hubA.setPresence('accA', 'dnd', 'On stage');
  await new Promise(r => setTimeout(r, 15));
  assert.equal(pubsubPublishCount, 2);
  assert.equal(hubB.presence.get('accA')?.status, 'dnd');
  assert.equal(hubB.presence.get('accA')?.customText, 'On stage');
  assert.equal(gotB.at(-1).event, 'presence.updated');

  // Explicit { replicate: false } never publishes to pubsub
  hubA.publish({ event: 'local.only', channelId: 'ch1', payload: { id: 'p2' } }, { replicate: false });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(pubsubPublishCount, 2);
  assert.equal(gotA.length, 3);
  assert.equal(gotB.length, 2);

  // pg-bridge ALWAYS calls hub.publish(..., { replicate: false }) to avoid PG+Valkey double-delivery
  const bridge = createPgNotifyBridge({
    pgConfig: { host: '127.0.0.1' },
    hub: hubA,
  });
  await bridge.handleNotification({
    event: 'post.created',
    channelId: 'ch1',
    payload: { id: 'from-pg' },
  });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(pubsubPublishCount, 2);
  assert.equal(gotA.length, 4);
  assert.equal(gotB.length, 2);

  await bridge.stop();
  await hubA.stopPubSub();
  await hubB.stopPubSub();
  await valkey.close();
});

test('Batched HubDrain emits WS 1001 SERVER_DRAINING & SSE server.draining, updates health, and degrades cleanly on unreachable Valkey', async t => {
  const hub = new ShardedRealtimeHub({ nodeId: 'node-drain-1' });
  const fakeBridge = {
    isListening: () => true,
    getStats: () => ({
      listening: true,
      stopping: false,
      inFlightCount: 0,
      queuedCount: 0,
      processedCount: 7,
      droppedCount: 0,
      maxConcurrency: 8,
      maxQueueDepth: 1024,
    }),
  };
  const fakePubSub = { connected: true };

  const { server } = createRealtimeServer({
    hub,
    allowedOrigins: ['http://127.0.0.1:3000'],
    pingIntervalMs: 0,
    pgBridge: fakeBridge,
    pubsub: fakePubSub,
    authorize: async tok => ({ accountId: `acc-${tok}`, channels: ['ch1'] }),
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const openSockets = [];
  t.after(() => {
    for (const s of openSockets) s.destroy();
    server.closeAllConnections?.();
    server.close();
  });

  const { port } = server.address();

  // Check health exposes nodeId, draining, bridgeStats, pubsubConnected
  const healthRes = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/health`);
  assert.equal(healthRes.status, 200);
  const healthBody = await healthRes.json();
  assert.equal(healthBody.status, 'ok');
  assert.equal(healthBody.nodeId, 'node-drain-1');
  assert.equal(healthBody.draining, false);
  assert.equal(healthBody.pubsubConnected, true);
  assert.equal(healthBody.bridgeStats.processedCount, 7);

  // Connect 3 WS clients + 2 SSE clients (5 total)
  const wsClients = [];
  for (let i = 1; i <= 3; i += 1) {
    const ws = await connectRawWs({
      port,
      path: `/api/v1/realtime/ws?ticket=valid-ws-ticket-${i}-123456`,
      origin: 'http://127.0.0.1:3000',
    });
    openSockets.push(ws.socket);
    const conn = await ws.nextFrame();
    assert.equal(JSON.parse(conn.text).event, 'connected');
    wsClients.push(ws);
  }

  const sseStreams = [];
  for (let i = 1; i <= 2; i += 1) {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/stream?ticket=valid-sse-ticket-${i}-123456`, {
      headers: { origin: 'http://127.0.0.1:3000' },
    });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const firstChunk = await reader.read();
    assert.ok(new TextDecoder().decode(firstChunk.value).includes('event: connected'));
    sseStreams.push(reader);
  }

  assert.equal(hub.connectionCount, 5);

  // Batched drain: batchSize=2 over 5 connections -> 3 batches
  const drainResult = await hub.drain({
    batchSize: 2,
    batchDelayMs: 15,
    code: 1001,
    reason: 'SERVER_DRAINING',
  });
  assert.equal(drainResult.drained, 5);
  assert.equal(drainResult.batches, 3);
  assert.equal(hub.draining, true);
  assert.equal(hub.connectionCount, 0);

  // WS clients received 1001 SERVER_DRAINING
  for (const ws of wsClients) {
    const closeFrame = await ws.nextFrame();
    assert.equal(closeFrame.type, 'close');
    assert.equal(closeFrame.code, 1001);
    assert.equal(closeFrame.reason, 'SERVER_DRAINING');
  }

  // SSE clients received event: server.draining and closed
  const dec = new TextDecoder();
  for (const reader of sseStreams) {
    let text = '';
    while (true) {
      const { value, done } = await reader.read();
      if (value) text += dec.decode(value, { stream: true });
      if (done) break;
    }
    assert.ok(text.includes('event: server.draining'));
    assert.ok(text.includes('SERVER_DRAINING'));
  }

  // Health reports 503 + draining: true, and new connections are rejected with 503
  const drainingHealth = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/health`);
  assert.equal(drainingHealth.status, 503);
  const drainingBody = await drainingHealth.json();
  assert.equal(drainingBody.draining, true);

  const rejectedSse = await fetch(`http://127.0.0.1:${port}/api/v1/realtime/stream?ticket=valid-sse-ticket-9-123456`, {
    headers: { origin: 'http://127.0.0.1:3000' },
  });
  assert.equal(rejectedSse.status, 503);

  const rejectedWs = await connectRawWs({
    port,
    path: '/api/v1/realtime/ws?ticket=valid-ws-ticket-9-123456',
    origin: 'http://127.0.0.1:3000',
  });
  openSockets.push(rejectedWs.socket);
  assert.ok(rejectedWs.statusLine.startsWith('HTTP/1.1 503'));

  // startRealtimeGateway with unreachable VALKEY_URL degrades cleanly and closes gracefully via HubDrain
  const gw = await startRealtimeGateway({
    port: 0,
    enablePgBridge: false,
    pingIntervalMs: 0,
    valkeyUrl: 'redis://127.0.0.1:59999',
    drainBatchSize: 10,
    drainBatchDelayMs: 5,
    onError: () => {},
  });
  assert.ok(gw.nodeId);
  const gwHealth = await fetch(`${gw.url}/api/v1/realtime/health`);
  assert.equal(gwHealth.status, 200);
  const gwHealthJson = await gwHealth.json();
  assert.equal(gwHealthJson.nodeId, gw.nodeId);
  assert.equal(gwHealthJson.draining, false);
  await gw.close();
  assert.equal(gw.hub.draining, true);
});

test('ShardedRealtimeHub regression: inactiveConns pruning on disconnect is O(1) amortized instead of scanning all unexpired entries', () => {
  const hub = new ShardedRealtimeHub({ deadQueueTtlMs: 60_000, maxInactiveConns: 1000 });
  for (let i = 0; i < 500; i += 1) {
    const unsub = hub.subscribe({
      connectionId: `conn-pre-${i}`,
      accountId: `acc-${i}`,
      channels: ['ch1'],
      send: () => {},
    });
    unsub();
  }
  assert.equal(hub.inactiveConns.size, 500);

  const origIter = hub.inactiveConns[Symbol.iterator].bind(hub.inactiveConns);
  let steps = 0;
  hub.inactiveConns[Symbol.iterator] = function* () {
    for (const entry of origIter()) {
      steps += 1;
      yield entry;
    }
  };

  const unsubNext = hub.subscribe({
    connectionId: 'conn-next',
    accountId: 'acc-next',
    channels: ['ch1'],
    send: () => {},
  });
  unsubNext();

  assert.ok(steps <= 5, `Expected O(1) early stop on unexpired inactiveConns, got ${steps} map steps`);
});
