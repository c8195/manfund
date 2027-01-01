import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBackoffDelay,
  getQueryKeysForRealtimeEvent,
  RealtimeClient,
} from './realtime-client.ts';

test('computeBackoffDelay enforces bounded exponential backoff with jitter', () => {
  assert.equal(computeBackoffDelay(0, { baseMs: 1000, maxMs: 30_000, jitterRatio: 0.25, random: () => 0 }), 1000);
  assert.equal(computeBackoffDelay(1, { baseMs: 1000, maxMs: 30_000, jitterRatio: 0.25, random: () => 0 }), 2000);
  assert.equal(computeBackoffDelay(2, { baseMs: 1000, maxMs: 30_000, jitterRatio: 0.25, random: () => 0 }), 4000);
  assert.equal(computeBackoffDelay(10, { baseMs: 1000, maxMs: 30_000, jitterRatio: 0.25, random: () => 0 }), 30_000);
  assert.equal(computeBackoffDelay(0, { baseMs: 1000, maxMs: 30_000, jitterRatio: 0.25, random: () => 1 }), 1250);
  assert.equal(computeBackoffDelay(10, { baseMs: 1000, maxMs: 30_000, jitterRatio: 0.25, random: () => 1 }), 37_500);
  assert.equal(computeBackoffDelay(-3, { baseMs: 500, maxMs: 5000, jitterRatio: 0, random: () => 0.5 }), 500);
});

test('getQueryKeysForRealtimeEvent maps all M2 event categories to TanStack Query keys', () => {
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('post.created', { channelId: 'ch-1' }),
    [['community-feed'], ['channels'], ['channel-posts', 'ch-1'], ['feed-post'], ['bookmarks']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('post.updated', {}),
    [['community-feed'], ['channels'], ['channel-posts'], ['feed-post'], ['bookmarks']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('post.deleted', {}),
    [['community-feed'], ['channels'], ['channel-posts'], ['feed-post'], ['bookmarks']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('post.burned', {}),
    [['community-feed'], ['channels'], ['channel-posts']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('dm.message', { threadId: 'th-9' }),
    [['dm-threads'], ['dm-messages', 'th-9']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('dm.inquiry', { applicationId: 'app-7' }),
    [['hiring-messages', 'app-7'], ['notifications']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('channel.updated', { channelId: 'ch-2' }),
    [['channels'], ['channel-posts', 'ch-2']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('notification.created', {}),
    [['notifications'], ['dashboard-progress']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('presence.updated', {}),
    [['presence']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('filters_changed', {}),
    [['filters'], ['moderation-filters'], ['community-feed'], ['feed-post'], ['discover'], ['channels'], ['notifications']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('reconnect_diagnostic', { reason: 'ok', resyncRequired: false }),
    [],
  );
  // M3 query key mappings
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('typing.updated', { channelId: 'ch-1', accountId: 'a1', isTyping: true }),
    [],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('draft.updated', { targetId: 'ch-1' }),
    [['drafts'], ['drafts', 'ch-1']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('draft.deleted', {}),
    [['drafts']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('reaction.added', { channelId: 'ch-2' }),
    [['channel-posts', 'ch-2']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('reaction.removed', {}),
    [['channel-posts']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('bookmark.updated', { channelId: 'ch-3' }),
    [['channel-bookmarks', 'ch-3']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('join_request.updated', { channelId: 'ch-4' }),
    [['join-requests'], ['channels'], ['channel-join-requests', 'ch-4']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('post.acknowledged', { channelId: 'ch-5' }),
    [['channel-posts', 'ch-5']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('channel.post', { channelId: 'ch-6' }),
    [['channels'], ['channel-posts', 'ch-6']],
  );
  // M4 query key mappings
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('quote.detached', { quotedPostId: 'p-1', quotingPostId: 'p-2' }),
    [['community-feed'], ['feed-post'], ['bookmarks']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('quote.created', {}),
    [['community-feed'], ['feed-post'], ['bookmarks']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('quote.updated', {}),
    [['community-feed'], ['feed-post'], ['bookmarks']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('threadgate.updated', { postId: 'p-1' }),
    [['community-feed'], ['feed-post']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('poll.updated', { pollId: 'poll-1' }),
    [['community-feed'], ['feed-post'], ['poll']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('post.liked', { postId: 'p-1' }),
    [['community-feed'], ['feed-post'], ['bookmarks']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('post.reposted', { postId: 'p-1' }),
    [['community-feed'], ['feed-post'], ['bookmarks']],
  );
  const resyncKeys = getQueryKeysForRealtimeEvent('reconnect_diagnostic', { reason: 'missed_events_evicted', resyncRequired: true });
  assert.ok(resyncKeys.some(k => k[0] === 'community-feed'));
  assert.ok(resyncKeys.some(k => k[0] === 'feed-post'));
  assert.ok(resyncKeys.some(k => k[0] === 'bookmarks'));
  assert.ok(resyncKeys.some(k => k[0] === 'poll'));
  assert.ok(resyncKeys.some(k => k[0] === 'dm-threads'));
  assert.ok(resyncKeys.some(k => k[0] === 'notifications'));
  assert.ok(resyncKeys.some(k => k[0] === 'filters'));
});

test('RealtimeClient sendTyping uses WS when readyState === 1 and falls back to HTTP POST otherwise', async () => {
  const sentFrames = [];
  const postCalls = [];
  const sockets = [];

  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      sockets.push(this);
    }
    send(data) {
      sentFrames.push(JSON.parse(data));
    }
    close() {
      this.readyState = 3;
    }
  }

  const client = new RealtimeClient({
    fetchImpl: async (url, init) => {
      if (url.includes('realtime/ticket')) {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            enabled: true,
            ticket: 'tok-typing',
            wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
            sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
          }),
        };
      }
      postCalls.push({ url, method: init?.method, body: JSON.parse(init?.body || '{}') });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
    WebSocketImpl: MockWebSocket,
  });

  await client.connect();
  assert.equal(sockets.length, 1);

  // WS readyState === 1 sends over WS directly, no HTTP fallback
  await client.sendTyping('ch-10', true, 'root-99');
  assert.equal(sentFrames.length, 1);
  assert.deepEqual(sentFrames[0], {
    type: 'typing',
    channelId: 'ch-10',
    rootPostId: 'root-99',
    isTyping: true,
  });
  assert.equal(postCalls.length, 0);

  // When WS is not OPEN (readyState !== 1), falls back to POST /api/proxy/community/channels/typing
  sockets[0].readyState = 0;
  assert.equal(client.send({ type: 'typing' }), false);
  await client.sendTyping('ch-10', false);
  assert.equal(sentFrames.length, 1);
  assert.equal(postCalls.length, 1);
  assert.equal(postCalls[0].url, '/api/proxy/community/channels/typing');
  assert.equal(postCalls[0].method, 'POST');
  assert.deepEqual(postCalls[0].body, {
    channelId: 'ch-10',
    rootPostId: null,
    isTyping: false,
  });

  client.disconnect();
});

test('RealtimeClient stops cleanly as disabled no-op when gateway is disabled', async () => {
  let fetchCalls = 0;
  let scheduledTimers = 0;
  const statuses = [];
  const client = new RealtimeClient({
    fetchImpl: async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 201,
        json: async () => ({ ticket: 't1', enabled: false, wsUrl: null, sseUrl: null }),
      };
    },
    setTimeoutImpl: () => {
      scheduledTimers += 1;
      return 1;
    },
    onStatusChange: (s) => statuses.push(s),
  });

  await client.connect();
  assert.equal(fetchCalls, 1);
  assert.equal(scheduledTimers, 0);
  assert.equal(client.getStatus(), 'disabled');
  assert.deepEqual(statuses, ['connecting', 'disabled']);
  client.disconnect();
  assert.equal(client.getStatus(), 'disconnected');
});

test('RealtimeClient WS primary tracks connectionId/seq, invalidates queries, and resumes on reconnect', async () => {
  const createdSockets = [];
  const invalidated = [];
  const scheduled = [];
  let ticketCounter = 0;

  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      this.closed = false;
      createdSockets.push(this);
    }
    close(code, reason) {
      this.closed = true;
      this.closeCode = code;
      this.closeReason = reason;
    }
  }

  const client = new RealtimeClient({
    queryClient: {
      invalidateQueries: ({ queryKey }) => invalidated.push(queryKey),
    },
    fetchImpl: async () => {
      ticketCounter += 1;
      return {
        ok: true,
        status: 201,
        json: async () => ({
          enabled: true,
          ticket: `tok-${ticketCounter}`,
          wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
          sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
        }),
      };
    },
    WebSocketImpl: MockWebSocket,
    backoff: { baseMs: 250, maxMs: 1000, jitterRatio: 0, random: () => 0 },
    setTimeoutImpl: (fn, ms) => {
      const id = scheduled.length + 1;
      scheduled.push({ id, fn, ms });
      return id;
    },
    clearTimeoutImpl: (id) => {
      const item = scheduled.find(x => x.id === id);
      if (item) item.cancelled = true;
    },
  });

  await client.connect();
  assert.equal(createdSockets.length, 1);
  assert.equal(createdSockets[0].url, 'ws://127.0.0.1:4100/api/v1/realtime/ws?ticket=tok-1');

  // Connected frame sets connectionId and seq
  createdSockets[0].onmessage({
    data: JSON.stringify({ seq: 10, event: 'connected', payload: { connectionId: 'conn-abc' } }),
  });
  assert.equal(client.getStatus(), 'connected');
  assert.equal(client.getConnectionId(), 'conn-abc');
  assert.equal(client.getLastSeq(), 10);

  // Incoming post event with top-level channelId invalidates query keys
  createdSockets[0].onmessage({
    data: JSON.stringify({ seq: 12, event: 'post.created', channelId: 'ch-55', payload: { id: 'p-1' } }),
  });
  assert.equal(client.getLastSeq(), 12);
  assert.deepEqual(invalidated, [
    ['community-feed'],
    ['channels'],
    ['channel-posts', 'ch-55'],
    ['feed-post'],
    ['bookmarks'],
  ]);

  // Drop socket -> schedules reconnect with backoff -> reconnect passes connectionId & seq
  createdSockets[0].onclose({ code: 1006 });
  assert.equal(client.getStatus(), 'reconnecting');
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ms, 250);

  scheduled[0].fn();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(createdSockets.length, 2);
  const reconnectUrl = new URL(createdSockets[1].url);
  assert.equal(reconnectUrl.searchParams.get('ticket'), 'tok-2');
  assert.equal(reconnectUrl.searchParams.get('connectionId'), 'conn-abc');
  assert.equal(reconnectUrl.searchParams.get('seq'), '12');

  client.disconnect();
});

test('RealtimeClient falls back to SSE when WebSocket fails before connected', async () => {
  const createdSources = [];
  const receivedEvents = [];
  const diagnostics = [];
  const invalidated = [];
  let ticketCounter = 0;

  class FailingWebSocket {
    constructor(url) {
      this.url = url;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
    }
    close() {}
  }

  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.closed = false;
      createdSources.push(this);
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    }
    emit(type, data, lastEventId = '') {
      const fn = this.listeners.get(type);
      if (fn) fn({ data: JSON.stringify(data), lastEventId });
    }
    close() {
      this.closed = true;
    }
  }

  const sockets = [];
  class CapturingFailingWebSocket extends FailingWebSocket {
    constructor(url) {
      super(url);
      sockets.push(this);
    }
  }

  const client = new RealtimeClient({
    queryClient: { invalidateQueries: ({ queryKey }) => invalidated.push(queryKey) },
    fetchImpl: async () => {
      ticketCounter += 1;
      return {
        ok: true,
        status: 201,
        json: async () => ({
          enabled: true,
          ticket: `t-${ticketCounter}`,
          wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
          sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
        }),
      };
    },
    WebSocketImpl: CapturingFailingWebSocket,
    EventSourceImpl: MockEventSource,
    onEvent: (ev) => receivedEvents.push(ev),
    onDiagnostic: (d) => diagnostics.push(d),
  });

  await client.connect();
  assert.equal(sockets.length, 1);

  // Fail WS before receiving `connected`
  sockets[0].onerror(new Error('WS blocked'));
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.equal(createdSources.length, 1);
  assert.equal(client.getActiveTransport(), 'sse');
  createdSources[0].emit('reconnect_diagnostic', {
    seq: 20,
    event: 'reconnect_diagnostic',
    payload: { reason: 'missed_events_evicted', resyncRequired: true },
  });
  createdSources[0].emit('connected', {
    seq: 20,
    event: 'connected',
    payload: { connectionId: 'sse-conn-1' },
  });

  assert.equal(client.getStatus(), 'connected');
  assert.equal(client.getConnectionId(), 'sse-conn-1');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].reason, 'missed_events_evicted');
  assert.ok(invalidated.some(k => k[0] === 'community-feed'));
  assert.ok(invalidated.some(k => k[0] === 'notifications'));
  assert.equal(receivedEvents.length, 2);

  client.disconnect();
  assert.equal(createdSources[0].closed, true);
});

test('RealtimeClient stops permanently on 4001 WS close and session.revoked SSE event', async () => {
  let revokedCount = 0;
  let scheduledTimers = 0;
  const sockets = [];

  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      sockets.push(this);
    }
    close() {}
  }

  const wsClient = new RealtimeClient({
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        enabled: true,
        ticket: 'tok-ws',
        wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
        sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
      }),
    }),
    WebSocketImpl: MockWebSocket,
    setTimeoutImpl: () => {
      scheduledTimers += 1;
      return 1;
    },
    onSessionRevoked: () => {
      revokedCount += 1;
    },
  });

  await wsClient.connect();
  sockets[0].onmessage({ data: JSON.stringify({ seq: 1, event: 'connected', payload: { connectionId: 'c1' } }) });
  sockets[0].onclose({ code: 4001, reason: 'SESSION_REVOKED' });

  assert.equal(wsClient.getStatus(), 'revoked');
  assert.equal(revokedCount, 1);
  assert.equal(scheduledTimers, 0);
  // Subsequent connect() after revocation is ignored
  await wsClient.connect();
  assert.equal(sockets.length, 1);

  const sources = [];
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      this.closed = false;
      sources.push(this);
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    }
    emit(type, data) {
      const fn = this.listeners.get(type);
      if (fn) fn({ data: JSON.stringify(data) });
    }
    close() {
      this.closed = true;
    }
  }

  let sseRevoked = 0;
  const sseClient = new RealtimeClient({
    transport: 'sse',
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        enabled: true,
        ticket: 'tok-sse',
        wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
        sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
      }),
    }),
    EventSourceImpl: MockEventSource,
    setTimeoutImpl: () => {
      scheduledTimers += 1;
      return 1;
    },
    onSessionRevoked: () => {
      sseRevoked += 1;
    },
  });

  await sseClient.connect();
  sources[0].emit('session.revoked', { event: 'session.revoked' });
  assert.equal(sseClient.getStatus(), 'revoked');
  assert.equal(sources[0].closed, true);
  assert.equal(sseRevoked, 1);
  assert.equal(scheduledTimers, 0);
});

test('RealtimeClient disconnect() cancels pending timer and clears state safely', async () => {
  let cleared = false;
  let ticketCalls = 0;
  const client = new RealtimeClient({
    fetchImpl: async () => {
      ticketCalls += 1;
      return { ok: false, status: 503, json: async () => ({}) };
    },
    setTimeoutImpl: () => 42,
    clearTimeoutImpl: (id) => {
      if (id === 42) cleared = true;
    },
  });

  await client.connect();
  assert.equal(ticketCalls, 1);
  assert.equal(client.getStatus(), 'reconnecting');
  assert.equal(client.getAttempt(), 1);

  client.disconnect();
  assert.equal(cleared, true);
  assert.equal(client.getStatus(), 'disconnected');
  assert.equal(client.getAttempt(), 0);
  assert.equal(client.getConnectionId(), null);
  assert.equal(client.getLastSeq(), 0);
});

test('RealtimeClient guards connecting flag across connect -> disconnect -> connect generation changes', async () => {
  const resolvers = [];
  let fetchCalls = 0;

  const client = new RealtimeClient({
    fetchImpl: () => {
      fetchCalls += 1;
      return new Promise((resolve) => {
        resolvers.push(resolve);
      });
    },
  });

  const p1 = client.connect();
  assert.equal(fetchCalls, 1);

  client.disconnect();
  const p2 = client.connect();
  assert.equal(fetchCalls, 2);

  // Settle fetch #1 while fetch #2 is still pending; gen 1 finally must not clear gen 3 connecting flag.
  resolvers[0]({
    ok: true,
    status: 201,
    json: async () => ({ enabled: false, wsUrl: null, sseUrl: null }),
  });
  await p1;

  const p3 = client.connect();
  assert.equal(fetchCalls, 2);

  resolvers[1]({
    ok: true,
    status: 201,
    json: async () => ({ enabled: false, wsUrl: null, sseUrl: null }),
  });
  await Promise.all([p2, p3]);
  assert.equal(fetchCalls, 2);
  assert.equal(client.getStatus(), 'disabled');
});

test('RealtimeClient transitions cleanly to disabled on 403/404 from ticketEndpoint without scheduling retries', async () => {
  for (const status of [403, 404]) {
    let fetchCalls = 0;
    let scheduledTimers = 0;
    const statuses = [];

    const client = new RealtimeClient({
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: false, status, json: async () => ({ error: status === 403 ? 'ORIGIN_NOT_ALLOWED' : 'ROUTE_NOT_ALLOWED' }) };
      },
      setTimeoutImpl: () => {
        scheduledTimers += 1;
        return 1;
      },
      onStatusChange: (s) => statuses.push(s),
    });

    await client.connect();
    assert.equal(fetchCalls, 1);
    assert.equal(scheduledTimers, 0);
    assert.equal(client.getStatus(), 'disabled');
    assert.deepEqual(statuses, ['connecting', 'disabled']);
  }
});

test('RealtimeClient registers and dispatches M4 SSE event types (quote.detached, threadgate.updated, poll.updated, post.liked, post.reposted)', async () => {
  const sources = [];
  const invalidated = [];
  const received = [];

  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      sources.push(this);
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    }
    emit(type, data) {
      const fn = this.listeners.get(type);
      if (fn) fn({ data: JSON.stringify(data) });
    }
    close() {}
  }

  const client = new RealtimeClient({
    transport: 'sse',
    queryClient: { invalidateQueries: ({ queryKey }) => invalidated.push(queryKey) },
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        enabled: true,
        ticket: 'tok-m4-sse',
        wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
        sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
      }),
    }),
    EventSourceImpl: MockEventSource,
    onEvent: ev => received.push(ev.event),
  });

  await client.connect();
  assert.equal(sources.length, 1);
  for (const evType of ['quote.created', 'quote.updated', 'quote.detached', 'threadgate.updated', 'poll.updated', 'post.liked', 'post.reposted']) {
    assert.equal(sources[0].listeners.has(evType), true, `Missing SSE listener for ${evType}`);
  }

  sources[0].emit('quote.detached', { seq: 1, event: 'quote.detached', payload: { quotingPostId: 'q1', quotedPostId: 'p1' } });
  sources[0].emit('threadgate.updated', { seq: 2, event: 'threadgate.updated', payload: { postId: 'p1' } });
  sources[0].emit('poll.updated', { seq: 3, event: 'poll.updated', payload: { pollId: 'poll-1' } });
  sources[0].emit('post.liked', { seq: 4, event: 'post.liked', payload: { postId: 'p1' } });
  sources[0].emit('post.reposted', { seq: 5, event: 'post.reposted', payload: { postId: 'p1' } });

  assert.deepEqual(received, ['quote.detached', 'threadgate.updated', 'poll.updated', 'post.liked', 'post.reposted']);
  assert.ok(invalidated.some(k => k[0] === 'feed-post'));
  assert.ok(invalidated.some(k => k[0] === 'bookmarks'));
  assert.ok(invalidated.some(k => k[0] === 'poll'));
  client.disconnect();
});

test('getQueryKeysForRealtimeEvent and SSE listeners handle M6 starter_pack.* and collection.* events', async () => {
  for (const ev of ['starter_pack.created', 'starter_pack.updated', 'starter_pack.deleted']) {
    assert.deepEqual(
      getQueryKeysForRealtimeEvent(ev, { slug: 'sound-pack' }),
      [['starter-packs'], ['starter-pack'], ['discover']],
    );
  }
  for (const ev of ['collection.created', 'collection.updated', 'collection.deleted']) {
    assert.deepEqual(
      getQueryKeysForRealtimeEvent(ev, { id: 'col-1' }),
      [['collections'], ['collection'], ['discover']],
    );
  }

  const sources = [];
  const invalidated = [];
  const received = [];

  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      sources.push(this);
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    }
    emit(type, data) {
      const fn = this.listeners.get(type);
      if (fn) fn({ data: JSON.stringify(data) });
    }
    close() {}
  }

  const client = new RealtimeClient({
    transport: 'sse',
    queryClient: { invalidateQueries: ({ queryKey }) => invalidated.push(queryKey) },
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        enabled: true,
        ticket: 'tok-m6-sse',
        wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
        sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
      }),
    }),
    EventSourceImpl: MockEventSource,
    onEvent: ev => received.push(ev.event),
  });

  await client.connect();
  assert.equal(sources.length, 1);
  for (const evType of [
    'starter_pack.created',
    'starter_pack.updated',
    'starter_pack.deleted',
    'collection.created',
    'collection.updated',
    'collection.deleted',
  ]) {
    assert.equal(sources[0].listeners.has(evType), true, `Missing SSE listener for ${evType}`);
  }

  sources[0].emit('starter_pack.updated', { seq: 1, event: 'starter_pack.updated', payload: { slug: 'sound-pack' } });
  sources[0].emit('collection.created', { seq: 2, event: 'collection.created', payload: { id: 'col-1' } });

  assert.deepEqual(received, ['starter_pack.updated', 'collection.created']);
  assert.ok(invalidated.some(k => k[0] === 'starter-packs'));
  assert.ok(invalidated.some(k => k[0] === 'starter-pack'));
  assert.ok(invalidated.some(k => k[0] === 'collections'));
  assert.ok(invalidated.some(k => k[0] === 'collection'));
  assert.ok(invalidated.some(k => k[0] === 'discover'));
  client.disconnect();
});

test('getQueryKeysForRealtimeEvent and SSE listeners handle M8 moderation, notification_request, warning, flag, and compliance events', async () => {
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('notification_request.updated', {}),
    [['notification-requests'], ['notifications']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('warning.updated', {}),
    [['moderation-warnings'], ['notifications']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('content_flag.updated', {}),
    [['moderation-flags'], ['notifications']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('compliance_job.updated', {}),
    [['compliance-jobs'], ['notifications']],
  );

  const sources = [];
  const invalidated = [];
  const received = [];

  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      sources.push(this);
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    }
    emit(type, data) {
      const fn = this.listeners.get(type);
      if (fn) fn({ data: JSON.stringify(data) });
    }
    close() {}
  }

  const client = new RealtimeClient({
    transport: 'sse',
    queryClient: { invalidateQueries: ({ queryKey }) => invalidated.push(queryKey) },
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        enabled: true,
        ticket: 'tok-m8-sse',
        wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
        sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
      }),
    }),
    EventSourceImpl: MockEventSource,
    onEvent: ev => received.push(ev.event),
  });

  await client.connect();
  assert.equal(sources.length, 1);
  for (const evType of [
    'notification_request.updated',
    'warning.updated',
    'content_flag.updated',
    'compliance_job.updated',
  ]) {
    assert.equal(sources[0].listeners.has(evType), true, `Missing SSE listener for ${evType}`);
  }

  sources[0].emit('notification_request.updated', { seq: 1, event: 'notification_request.updated' });
  sources[0].emit('warning.updated', { seq: 2, event: 'warning.updated' });
  sources[0].emit('content_flag.updated', { seq: 3, event: 'content_flag.updated' });
  sources[0].emit('compliance_job.updated', { seq: 4, event: 'compliance_job.updated' });

  assert.deepEqual(received, [
    'notification_request.updated',
    'warning.updated',
    'content_flag.updated',
    'compliance_job.updated',
  ]);
  assert.ok(invalidated.some(k => k[0] === 'notification-requests'));
  assert.ok(invalidated.some(k => k[0] === 'moderation-warnings'));
  assert.ok(invalidated.some(k => k[0] === 'moderation-flags'));
  assert.ok(invalidated.some(k => k[0] === 'compliance-jobs'));
  client.disconnect();
});

test('getQueryKeysForRealtimeEvent, resync keys, and SSE listeners handle M9 subcommunity, command, podcast, event_session, and org_lead events', async () => {
  const m9QueryKeys = [
    ['community-spaces'],
    ['community-spaces-options'],
    ['space-detail'],
    ['space-feed'],
    ['space-articles'],
    ['community-commands'],
    ['podcasts-shows'],
    ['podcast-detail'],
    ['events-list'],
    ['event-detail'],
    ['org-showcases'],
    ['org-showcase-detail'],
    ['org-lead-inbox'],
  ];

  for (const ev of ['subcommunity.updated', 'subcommunity.deleted']) {
    assert.deepEqual(
      getQueryKeysForRealtimeEvent(ev, { slug: 'sound-design-guild' }),
      [['community-spaces'], ['community-spaces-options'], ['space-detail'], ['space-feed'], ['space-articles']],
    );
  }
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('command.executed', { commandId: 'cmd-1' }),
    [['community-commands']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('podcast.updated', { showId: 'show-1' }),
    [['podcasts-shows'], ['podcast-detail']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('event_session.updated', { eventId: 'ev-1' }),
    [['events-list'], ['event-detail']],
  );
  for (const ev of ['org_lead.created', 'org_lead.updated']) {
    assert.deepEqual(
      getQueryKeysForRealtimeEvent(ev, { orgId: 'org-1' }),
      [['org-lead-inbox'], ['org-showcases'], ['org-showcase-detail']],
    );
  }

  for (const resyncEvent of [
    getQueryKeysForRealtimeEvent('stream.truncated', {}),
    getQueryKeysForRealtimeEvent('reconnect_diagnostic', { reason: 'missed_events_evicted', resyncRequired: true }),
  ]) {
    for (const expectedKey of m9QueryKeys) {
      assert.ok(
        resyncEvent.some(k => JSON.stringify(k) === JSON.stringify(expectedKey)),
        `Missing M9 resync query key ${JSON.stringify(expectedKey)}`,
      );
    }
  }

  const sources = [];
  const invalidated = [];
  const received = [];

  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      sources.push(this);
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    }
    emit(type, data) {
      const fn = this.listeners.get(type);
      if (fn) fn({ data: JSON.stringify(data) });
    }
    close() {}
  }

  const client = new RealtimeClient({
    transport: 'sse',
    queryClient: { invalidateQueries: ({ queryKey }) => invalidated.push(queryKey) },
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        enabled: true,
        ticket: 'tok-m9-sse',
        wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
        sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
      }),
    }),
    EventSourceImpl: MockEventSource,
    onEvent: ev => received.push(ev.event),
  });

  await client.connect();
  assert.equal(sources.length, 1);

  const m9SseEventTypes = [
    'subcommunity.updated',
    'subcommunity.deleted',
    'command.executed',
    'podcast.updated',
    'event_session.updated',
    'org_lead.created',
    'org_lead.updated',
  ];
  for (const evType of m9SseEventTypes) {
    assert.equal(sources[0].listeners.has(evType), true, `Missing SSE listener for ${evType}`);
  }

  m9SseEventTypes.forEach((evType, idx) => {
    sources[0].emit(evType, { seq: idx + 1, event: evType, payload: { id: `m9-${idx + 1}` } });
  });

  assert.deepEqual(received, m9SseEventTypes);
  for (const expectedKey of m9QueryKeys) {
    assert.ok(
      invalidated.some(k => JSON.stringify(k) === JSON.stringify(expectedKey)),
      `Expected SSE invalidation for ${JSON.stringify(expectedKey)}`,
    );
  }
  client.disconnect();
});

test('getQueryKeysForRealtimeEvent and stream.truncated cover all M1-M9, hiring, notification, dashboard, and article keys', () => {
  const requiredKeys = [
    ['dashboard-progress'],
    ['notifications'],
    ['community-feed'],
    ['channels'],
    ['channel-posts'],
    ['dm-threads'],
    ['dm-messages'],
    ['hiring-messages'],
    ['discover'],
    ['media-library'],
    ['moderation-filters'],
    ['community-spaces'],
    ['podcasts-shows'],
    ['events-list'],
    ['org-showcases'],
    ['articles'],
    ['article-detail'],
  ];
  const resyncKeys = getQueryKeysForRealtimeEvent('stream.truncated', {});
  for (const expected of requiredKeys) {
    assert.ok(
      resyncKeys.some(k => JSON.stringify(k) === JSON.stringify(expected)),
      `stream.truncated missing ${JSON.stringify(expected)}`,
    );
  }
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('article.published', { slug: 'camera-craft' }),
    [['articles'], ['article-detail'], ['space-articles'], ['discover']],
  );
  assert.deepEqual(
    getQueryKeysForRealtimeEvent('context_note.updated', { articleId: 'art-1' }),
    [['article-detail'], ['notifications']],
  );
});

test('RealtimeClient immediately transitions to revoked with zero retries on 401 from ticketEndpoint', async () => {
  let revokedCount = 0;
  let scheduledTimers = 0;
  let fetchCalls = 0;
  const client = new RealtimeClient({
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: false, status: 401, json: async () => ({ error: 'SESSION_REQUIRED' }) };
    },
    setTimeoutImpl: () => {
      scheduledTimers += 1;
      return 1;
    },
    onSessionRevoked: () => {
      revokedCount += 1;
    },
  });

  await client.connect();
  assert.equal(fetchCalls, 1);
  assert.equal(client.getStatus(), 'revoked');
  assert.equal(revokedCount, 1);
  assert.equal(scheduledTimers, 0);

  // Subsequent connect attempts after 401 revocation are ignored
  await client.connect();
  assert.equal(fetchCalls, 1);
});

test('RealtimeClient invalidationDebounceMs: 250 coalesces burst invalidations and clears pending timers on disconnect()', async () => {
  const sockets = [];
  const invalidated = [];

  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      sockets.push(this);
    }
    close() {}
  }

  const client = new RealtimeClient({
    queryClient: { invalidateQueries: ({ queryKey }) => invalidated.push(queryKey) },
    invalidationDebounceMs: 250,
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        enabled: true,
        ticket: 'tok-debounce',
        wsUrl: 'ws://127.0.0.1:4100/api/v1/realtime/ws',
        sseUrl: 'http://127.0.0.1:4100/api/v1/realtime/stream',
      }),
    }),
    WebSocketImpl: MockWebSocket,
  });

  await client.connect();
  assert.equal(sockets.length, 1);
  sockets[0].onmessage({ data: JSON.stringify({ seq: 1, event: 'connected', payload: { connectionId: 'c-deb' } }) });

  // Emit burst of 3 post.liked events within the 250ms window
  for (let i = 1; i <= 3; i += 1) {
    sockets[0].onmessage({ data: JSON.stringify({ seq: 1 + i, event: 'post.liked', payload: { postId: 'p-1' } }) });
  }
  // Not flushed synchronously
  assert.equal(invalidated.length, 0);

  // Wait > 250ms for coalesced flush -> only one set of keys (['community-feed'], ['feed-post'], ['bookmarks']) fires
  await new Promise(resolve => setTimeout(resolve, 310));
  assert.deepEqual(invalidated, [['community-feed'], ['feed-post'], ['bookmarks']]);

  // Emit another event and disconnect() immediately -> pending debounce timer must be cleared
  sockets[0].onmessage({ data: JSON.stringify({ seq: 5, event: 'post.created', channelId: 'ch-9', payload: { id: 'p-2' } }) });
  client.disconnect();
  await new Promise(resolve => setTimeout(resolve, 310));
  assert.deepEqual(invalidated, [['community-feed'], ['feed-post'], ['bookmarks']]);
});
