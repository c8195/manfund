import assert from 'node:assert/strict';
import test from 'node:test';
import {
  processNextScheduledPost,
  sweepExpiredBurnPosts,
  sweepExpiredPolls,
} from './scheduled-post-worker.mjs';

function createMockPool(handler) {
  const clientLog = [];
  let clientSeq = 0;

  const pool = {
    clientLog,
    async connect() {
      const id = ++clientSeq;
      const entry = { id, queries: [], released: false, discardArg: undefined };
      clientLog.push(entry);
      return {
        async query(sql, params = []) {
          entry.queries.push({ sql, params });
          return handler({ clientId: id, sql, params, entry });
        },
        release(discard = false) {
          entry.released = true;
          entry.discardArg = discard;
        },
      };
    },
  };

  return pool;
}

test('processNextScheduledPost & sweepExpiredBurnPosts & sweepExpiredPolls require pool or client', async () => {
  await assert.rejects(() => processNextScheduledPost(null), /WORKER_POOL_REQUIRED/);
  await assert.rejects(() => sweepExpiredBurnPosts(undefined), /WORKER_POOL_REQUIRED/);
  await assert.rejects(() => sweepExpiredPolls(null), /WORKER_POOL_REQUIRED/);
});

test('processNextScheduledPost rejects non-mf_processor or non-synthetic session and discards client', async () => {
  const pool = createMockPool(({ sql }) => {
    if (sql.includes('session_user')) {
      return { rows: [{ ok: false }] };
    }
    return { rows: [] };
  });

  await assert.rejects(() => processNextScheduledPost(pool), /UNSAFE_WORKER_POOL/);
  assert.equal(pool.clientLog.length, 1);
  assert.equal(pool.clientLog[0].released, true);
  assert.equal(pool.clientLog[0].discardArg, true);
  assert.ok(pool.clientLog[0].queries.some(q => q.sql === 'ROLLBACK'));
});

test('processNextScheduledPost returns idle when claim_next_scheduled_post returns null', async () => {
  const pool = createMockPool(({ sql }) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('claim_next_scheduled_post')) return { rows: [{ claimed: null }] };
    throw new Error(`Unexpected query: ${sql}`);
  });

  const result = await processNextScheduledPost(pool);
  assert.deepEqual(result, { processed: false, status: 'idle' });
  assert.equal(pool.clientLog.length, 1);
  assert.deepEqual(
    pool.clientLog[0].queries.map(q => q.sql),
    [
      'BEGIN',
      "SELECT current_database() = 'manfund_synthetic' AND session_user = 'mf_processor' AS ok",
      'SELECT mf_community.claim_next_scheduled_post() AS claimed',
      'COMMIT',
    ],
  );
  assert.equal(pool.clientLog[0].released, true);
  assert.equal(pool.clientLog[0].discardArg, false);
});

test('processNextScheduledPost commits claim in separate transaction before deliver_scheduled_post', async () => {
  const txEvents = [];
  const scheduledId = '00000000-0000-4000-8000-000000000101';
  const sentPostId = '00000000-0000-4000-8000-000000000202';
  const nextScheduledId = '00000000-0000-4000-8000-000000000303';

  const pool = createMockPool(({ clientId, sql, params }) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      txEvents.push(`${clientId}:${sql}`);
      return { rows: [] };
    }
    if (sql.includes('session_user')) {
      return { rows: [{ ok: true }] };
    }
    if (sql.includes('claim_next_scheduled_post')) {
      txEvents.push(`${clientId}:CLAIM`);
      return {
        rows: [{
          claimed: {
            id: scheduledId,
            ownerId: '00000000-0000-4000-8000-000000000010',
            channelId: '00000000-0000-4000-8000-000000000020',
            attempts: 1,
            status: 'SCHEDULED',
          },
        }],
      };
    }
    if (sql.includes('deliver_scheduled_post')) {
      assert.deepEqual(params, [scheduledId]);
      txEvents.push(`${clientId}:DELIVER`);
      return {
        rows: [{
          delivered: {
            scheduledPostId: scheduledId,
            sentPostId,
            nextScheduledId,
          },
        }],
      };
    }
    throw new Error(`Unexpected query: ${sql}`);
  });

  const result = await processNextScheduledPost(pool);
  assert.deepEqual(result, {
    processed: true,
    status: 'sent',
    scheduledPostId: scheduledId,
    sentPostId,
    nextScheduledId,
  });
  assert.deepEqual(txEvents, [
    '1:BEGIN',
    '1:CLAIM',
    '1:COMMIT',
    '2:BEGIN',
    '2:DELIVER',
    '2:COMMIT',
  ]);
  assert.equal(pool.clientLog[0].discardArg, false);
  assert.equal(pool.clientLog[1].discardArg, false);
});

test('processNextScheduledPost supports passing a single pg client', async () => {
  const scheduledId = '00000000-0000-4000-8000-000000000111';
  const sentPostId = '00000000-0000-4000-8000-000000000222';
  const queries = [];
  const singleClient = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('session_user')) return { rows: [{ ok: true }] };
      if (sql.includes('claim_next_scheduled_post')) return { rows: [{ claimed: { id: scheduledId, attempts: 1 } }] };
      if (sql.includes('deliver_scheduled_post')) return { rows: [{ delivered: { scheduledPostId: scheduledId, sentPostId, nextScheduledId: null } }] };
      return { rows: [] };
    },
  };

  const result = await processNextScheduledPost(singleClient);
  assert.deepEqual(result, {
    processed: true,
    status: 'sent',
    scheduledPostId: scheduledId,
    sentPostId,
    nextScheduledId: null,
  });
  assert.equal(queries.filter(q => q.sql === 'COMMIT').length, 2);
});

test('processNextScheduledPost retries transient delivery error via fail_scheduled_post without rolling back claim', async () => {
  const scheduledId = '00000000-0000-4000-8000-000000000404';
  const failCalls = [];
  const txEvents = [];

  const pool = createMockPool(({ clientId, sql, params }) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      txEvents.push(`${clientId}:${sql}`);
      return { rows: [] };
    }
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('claim_next_scheduled_post')) {
      txEvents.push(`${clientId}:CLAIM`);
      return { rows: [{ claimed: { id: scheduledId, attempts: 1 } }] };
    }
    if (sql.includes('deliver_scheduled_post')) {
      txEvents.push(`${clientId}:DELIVER_FAIL`);
      throw Object.assign(new Error('could not serialize access due to concurrent update'), { code: '40001' });
    }
    if (sql.includes('fail_scheduled_post')) {
      txEvents.push(`${clientId}:FAIL_RPC`);
      failCalls.push(params);
      return { rows: [{ ok: true }] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  });

  const result = await processNextScheduledPost(pool);
  assert.equal(result.processed, true);
  assert.equal(result.status, 'retried');
  assert.equal(result.scheduledPostId, scheduledId);
  assert.match(result.reason ?? '', /could not serialize/);

  assert.deepEqual(failCalls, [
    [scheduledId, 'could not serialize access due to concurrent update', 30],
  ]);
  assert.deepEqual(txEvents, [
    '1:BEGIN',
    '1:CLAIM',
    '1:COMMIT',
    '2:BEGIN',
    '2:DELIVER_FAIL',
    '2:ROLLBACK',
    '3:BEGIN',
    '3:FAIL_RPC',
    '3:COMMIT',
  ]);
  assert.equal(pool.clientLog[0].discardArg, false);
  assert.equal(pool.clientLog[1].discardArg, false);
  assert.equal(pool.clientLog[2].discardArg, false);
});

test('processNextScheduledPost permanently fails forbidden/archived/inactive/non-member delivery errors', async () => {
  for (const errCase of [
    { message: 'NOT_CHANNEL_MEMBER', code: '42501' },
    { message: 'CHANNEL_ARCHIVED', code: 'P0001' },
    { message: 'ACCOUNT_INACTIVE', code: '42501' },
    { message: 'FORBIDDEN', code: '42501' },
  ]) {
    const scheduledId = '00000000-0000-4000-8000-000000000505';
    const failCalls = [];
    const pool = createMockPool(({ sql, params }) => {
      if (sql.includes('session_user')) return { rows: [{ ok: true }] };
      if (sql.includes('claim_next_scheduled_post')) return { rows: [{ claimed: { id: scheduledId, attempts: 1 } }] };
      if (sql.includes('deliver_scheduled_post')) {
        throw Object.assign(new Error(errCase.message), { code: errCase.code });
      }
      if (sql.includes('fail_scheduled_post')) {
        failCalls.push(params);
        return { rows: [{ ok: true }] };
      }
      return { rows: [] };
    });

    const result = await processNextScheduledPost(pool);
    assert.deepEqual(result, {
      processed: true,
      status: 'failed',
      scheduledPostId: scheduledId,
      reason: errCase.message,
    });
    assert.deepEqual(failCalls, [[scheduledId, errCase.message, null]]);
  }
});

test('processNextScheduledPost permanently fails transient error once maxAttempts is reached', async () => {
  const scheduledId = '00000000-0000-4000-8000-000000000606';
  const failCalls = [];
  const pool = createMockPool(({ sql, params }) => {
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('claim_next_scheduled_post')) return { rows: [{ claimed: { id: scheduledId, attempts: 5 } }] };
    if (sql.includes('deliver_scheduled_post')) {
      throw Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' });
    }
    if (sql.includes('fail_scheduled_post')) {
      failCalls.push(params);
      return { rows: [{ ok: true }] };
    }
    return { rows: [] };
  });

  const result = await processNextScheduledPost(pool);
  assert.deepEqual(result, {
    processed: true,
    status: 'failed',
    scheduledPostId: scheduledId,
    reason: 'ETIMEDOUT',
  });
  assert.deepEqual(failCalls, [[scheduledId, 'ETIMEDOUT', null]]);
});

test('processNextScheduledPost discards broken pool client when rollback fails', async () => {
  const scheduledId = '00000000-0000-4000-8000-000000000707';
  const failCalls = [];

  const pool = createMockPool(({ clientId, sql, params }) => {
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('claim_next_scheduled_post')) return { rows: [{ claimed: { id: scheduledId, attempts: 1 } }] };
    if (sql.includes('deliver_scheduled_post')) {
      throw Object.assign(new Error('Connection terminated unexpectedly'), { code: '08006' });
    }
    if (sql === 'ROLLBACK' && clientId === 2) {
      throw new Error('Client already closed');
    }
    if (sql.includes('fail_scheduled_post')) {
      failCalls.push(params);
      return { rows: [{ ok: true }] };
    }
    return { rows: [] };
  });

  const result = await processNextScheduledPost(pool);
  assert.equal(result.processed, true);
  assert.equal(result.status, 'retried');
  assert.equal(pool.clientLog.length, 3);
  assert.equal(pool.clientLog[0].discardArg, false);
  assert.equal(pool.clientLog[1].released, true);
  assert.equal(pool.clientLog[1].discardArg, true);
  assert.equal(pool.clientLog[2].discardArg, false);
  assert.deepEqual(failCalls, [[scheduledId, 'Connection terminated unexpectedly', 30]]);
});

test('sweepExpiredBurnPosts enforces mf_processor guard and returns burnedCount', async () => {
  const pool = createMockPool(({ sql }) => {
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('sweep_expired_burn_posts')) return { rows: [{ burned_count: 3 }] };
    return { rows: [] };
  });

  const res = await sweepExpiredBurnPosts(pool);
  assert.deepEqual(res, { burnedCount: 3 });
  assert.equal(pool.clientLog.length, 1);
  assert.equal(pool.clientLog[0].discardArg, false);

  const unsafePool = createMockPool(({ sql }) => {
    if (sql.includes('session_user')) return { rows: [{ ok: false }] };
    return { rows: [] };
  });
  await assert.rejects(() => sweepExpiredBurnPosts(unsafePool), /UNSAFE_WORKER_POOL/);
  assert.equal(unsafePool.clientLog[0].discardArg, true);
});

test('processNextScheduledPost skips SCHEDULED_POST_NOT_PENDING without invoking fail_scheduled_post', async () => {
  const scheduledId = '00000000-0000-4000-8000-000000000808';
  let failInvoked = false;

  const pool = createMockPool(({ sql }) => {
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('claim_next_scheduled_post')) {
      return { rows: [{ claimed: { id: scheduledId, attempts: 1 } }] };
    }
    if (sql.includes('deliver_scheduled_post')) {
      throw Object.assign(new Error('SCHEDULED_POST_NOT_PENDING'), { code: 'P0001' });
    }
    if (sql.includes('fail_scheduled_post')) {
      failInvoked = true;
      return { rows: [{ ok: { id: scheduledId, status: 'FAILED' } }] };
    }
    return { rows: [] };
  });

  const result = await processNextScheduledPost(pool);
  assert.deepEqual(result, {
    processed: false,
    status: 'skipped',
    scheduledPostId: scheduledId,
    reason: 'SCHEDULED_POST_NOT_PENDING',
  });
  assert.equal(failInvoked, false);
  assert.equal(pool.clientLog.length, 2);
});

test('sweepExpiredPolls enforces mf_processor + manfund_synthetic guard and discards client on failure', async () => {
  let guardSql = '';
  const unsafePool = createMockPool(({ sql }) => {
    if (sql.includes('session_user')) {
      guardSql = sql;
      return { rows: [{ ok: false }] };
    }
    return { rows: [] };
  });

  await assert.rejects(() => sweepExpiredPolls(unsafePool), /UNSAFE_WORKER_POOL/);
  assert.match(guardSql, /current_database\(\)\s*=\s*'manfund_synthetic'/);
  assert.match(guardSql, /session_user\s*=\s*'mf_processor'/);
  assert.equal(unsafePool.clientLog.length, 1);
  assert.ok(unsafePool.clientLog[0].queries.some(q => q.sql === 'ROLLBACK'));
  assert.equal(unsafePool.clientLog[0].released, true);
  assert.equal(unsafePool.clientLog[0].discardArg, true);
});

test('sweepExpiredPolls returns idle 0 and positive closedCount with clean release(false)', async () => {
  const idlePool = createMockPool(({ sql }) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('sweep_expired_polls')) return { rows: [{ closed_count: 0 }] };
    throw new Error(`Unexpected query: ${sql}`);
  });

  const idleRes = await sweepExpiredPolls(idlePool);
  assert.deepEqual(idleRes, { closedCount: 0 });
  assert.equal(idlePool.clientLog.length, 1);
  assert.deepEqual(
    idlePool.clientLog[0].queries.map(q => q.sql),
    [
      'BEGIN',
      "SELECT current_database() = 'manfund_synthetic' AND session_user = 'mf_processor' AS ok",
      'SELECT mf_community.sweep_expired_polls() AS closed_count',
      'COMMIT',
    ],
  );
  assert.equal(idlePool.clientLog[0].released, true);
  assert.equal(idlePool.clientLog[0].discardArg, false);

  const activePool = createMockPool(({ sql }) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('sweep_expired_polls')) return { rows: [{ closed_count: 4 }] };
    throw new Error(`Unexpected query: ${sql}`);
  });

  const activeRes = await sweepExpiredPolls(activePool);
  assert.deepEqual(activeRes, { closedCount: 4 });
  assert.equal(activePool.clientLog.length, 1);
  assert.equal(activePool.clientLog[0].released, true);
  assert.equal(activePool.clientLog[0].discardArg, false);
});

test('sweepExpiredPolls rolls back and discards client (release(true)) on DB error', async () => {
  const failingPool = createMockPool(({ sql }) => {
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('sweep_expired_polls')) {
      throw Object.assign(new Error('lock timeout'), { code: '55P03' });
    }
    return { rows: [] };
  });

  await assert.rejects(() => sweepExpiredPolls(failingPool), /lock timeout/);
  assert.equal(failingPool.clientLog.length, 1);
  assert.ok(failingPool.clientLog[0].queries.some(q => q.sql === 'ROLLBACK'));
  assert.equal(failingPool.clientLog[0].released, true);
  assert.equal(failingPool.clientLog[0].discardArg, true);

  const brokenRollbackPool = createMockPool(({ sql }) => {
    if (sql.includes('session_user')) return { rows: [{ ok: true }] };
    if (sql.includes('sweep_expired_polls')) throw new Error('connection lost');
    if (sql === 'ROLLBACK') throw new Error('client closed');
    return { rows: [] };
  });

  await assert.rejects(() => sweepExpiredPolls(brokenRollbackPool), /connection lost/);
  assert.equal(brokenRollbackPool.clientLog.length, 1);
  assert.equal(brokenRollbackPool.clientLog[0].released, true);
  assert.equal(brokenRollbackPool.clientLog[0].discardArg, true);
});
