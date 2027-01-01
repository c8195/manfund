import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  clearBurnTimers,
  M3_CHANNEL_ROUTES,
  parsePngDataUrl,
  postgresChannels,
  scheduleBurnTimer,
  validateBookmarkUrl,
} from './postgres-channels.mjs';
import { createChannelsHttpHandler } from './channels-http.mjs';

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);

const ACTOR_ID = '00000000-0000-4000-8000-0000000000a1';
const CH_ID = '00000000-0000-4000-8000-0000000000c1';
const OTHER_CH_ID = '00000000-0000-4000-8000-0000000000c2';
const POST_ID = '00000000-0000-4000-8000-0000000000p1'.replace('p', 'f');

function makeMockPool(handler) {
  const queries = [];
  const pool = {
    queries,
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push({ sql, params });
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.startsWith('SET LOCAL')) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('require_active_actor')) {
            return { rows: [{ account_id: ACTOR_ID }], rowCount: 1 };
          }
          if (sql.includes('set_config')) {
            return { rows: [{ set_config: '' }], rowCount: 1 };
          }
          return handler(sql, params, queries);
        },
        release() {},
      };
    },
  };
  return pool;
}

test('M3_CHANNEL_ROUTES contains all 46 M3 channel and messaging endpoints', () => {
  assert.equal(M3_CHANNEL_ROUTES.size, 46);
  for (const r of [
    'channels',
    'channels/create',
    'channels/update',
    'channels/dm',
    'channels/members',
    'channels/members/invite',
    'channels/members/kick',
    'channels/members/role',
    'channels/read',
    'channels/typing',
    'categories',
    'categories/upsert',
    'categories/order',
    'categories/delete',
    'join-requests',
    'join-requests/create',
    'join-requests/decide',
    'join-requests/withdraw',
    'bookmarks',
    'bookmarks/upsert',
    'bookmarks/reorder',
    'bookmarks/delete',
    'channels/posts',
    'channels/posts/create',
    'channels/posts/edit',
    'channels/posts/revisions',
    'channels/posts/restore',
    'channels/posts/pin',
    'channels/posts/priority',
    'channels/posts/acknowledge',
    'channels/posts/reveal',
    'channels/posts/burn',
    'channels/posts/burn-audit',
    'emojis',
    'emojis/create',
    'emojis/delete',
    'reactions/toggle',
    'drafts',
    'drafts/upsert',
    'drafts/delete',
    'scheduled-posts',
    'scheduled-posts/create',
    'scheduled-posts/cancel',
    'reminders',
    'reminders/create',
    'reminders/complete',
  ]) {
    assert.equal(M3_CHANNEL_ROUTES.has(r), true, `Missing route ${r}`);
  }
});

test('parsePngDataUrl verifies PNG magic bytes, computes sha256, and rejects invalid inputs', () => {
  const dataUrl = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;
  const expectedSha = createHash('sha256').update(VALID_PNG_BYTES).digest('hex');

  const parsed = parsePngDataUrl(dataUrl, expectedSha);
  assert.equal(parsed.mediaSha256, expectedSha);
  assert.equal(parsed.bytes.equals(VALID_PNG_BYTES), true);

  assert.throws(() => parsePngDataUrl(dataUrl, '0'.repeat(64)), /MEDIA_SHA256_MISMATCH/);

  const notPng = `data:image/png;base64,${Buffer.from('GIF89a123456').toString('base64')}`;
  assert.throws(() => parsePngDataUrl(notPng), /INVALID_PNG_MAGIC/);

  assert.throws(() => parsePngDataUrl('data:image/jpeg;base64,/9j/'), /INVALID_PNG_IMAGE/);
  assert.throws(() => parsePngDataUrl(`data:image/png;base64,${'A'.repeat(70000)}`), /INVALID_PNG_IMAGE/);
});

test('validateBookmarkUrl enforces HTTPS without credentials', () => {
  assert.equal(validateBookmarkUrl('https://manfund.example/docs'), 'https://manfund.example/docs');
  assert.throws(() => validateBookmarkUrl('http://manfund.example/docs'), /INVALID_BOOKMARK_URL/);
  assert.throws(() => validateBookmarkUrl('https://user:pass@manfund.example/'), /INVALID_BOOKMARK_URL/);
  assert.throws(() => validateBookmarkUrl('javascript:alert(1)'), /INVALID_BOOKMARK_URL/);
});

test('scheduleBurnTimer fires burn_expired_post, swallows pool errors, and clearBurnTimers cancels pending timers', async () => {
  clearBurnTimers();
  const called = [];
  const pool = {
    async connect() {
      return {
        async query(sql, params) {
          called.push({ sql, params });
          return { rows: [{ burn_expired_post: true }] };
        },
        release() {},
      };
    },
  };

  scheduleBurnTimer(pool, POST_ID, 20);
  await new Promise(r => setTimeout(r, 120));
  assert.equal(called.length, 1);
  assert.ok(called[0].sql.includes('burn_expired_post'));
  assert.deepEqual(called[0].params, [POST_ID]);

  // Pool-closed error is swallowed cleanly without unhandledRejection
  const closedPool = {
    async connect() {
      throw new Error('Cannot use a pool after calling end on the pool');
    },
  };
  scheduleBurnTimer(closedPool, POST_ID, 10);
  await new Promise(r => setTimeout(r, 100));

  // clearBurnTimers cancels un-fired timers
  const neverCalled = [];
  const slowPool = {
    async connect() {
      neverCalled.push(true);
      return { async query() {}, release() {} };
    },
  };
  scheduleBurnTimer(slowPool, POST_ID, 5000);
  clearBurnTimers();
  await new Promise(r => setTimeout(r, 30));
  assert.equal(neverCalled.length, 0);
});

test('postgresChannels rejects missing auth/pool and validates channel creation & DM boundaries', async () => {
  const [s503] = await postgresChannels(null, { route: 'channels', method: 'GET', token: 'tok_123456' });
  assert.equal(s503, 503);

  const pool = makeMockPool(async () => ({ rows: [], rowCount: 0 }));
  const [s401] = await postgresChannels(pool, { route: 'channels', method: 'GET', token: '' });
  assert.equal(s401, 401);

  const [sDmCreate, dDmCreate] = await postgresChannels(pool, {
    route: 'channels/create',
    method: 'POST',
    token: 'tok_123456',
    body: { slug: 'my-dm', displayName: 'My DM', channelType: 'dm' },
  });
  assert.equal(sDmCreate, 400);
  assert.equal(dDmCreate.error, 'USE_DM_ENDPOINT');

  const [sDiscPub, dDiscPub] = await postgresChannels(pool, {
    route: 'channels/create',
    method: 'POST',
    token: 'tok_123456',
    body: { slug: 'pub-room', displayName: 'Public Room', channelType: 'public', discoverable: true },
  });
  assert.equal(sDiscPub, 400);
  assert.equal(dDiscPub.error, 'DISCOVERABLE_PRIVATE_ONLY');
});

test('postgresChannels forbids invite/kick on 1:1 DM and validates same-channel non-burned thread parents', async () => {
  const dmPool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'dm', my_role: 'owner' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const [sInv, dInv] = await postgresChannels(dmPool, {
    route: 'channels/members/invite',
    method: 'POST',
    token: 'tok_123456',
    body: { channelId: CH_ID, accountId: ACTOR_ID },
  });
  assert.equal(sInv, 403);
  assert.equal(dInv.error, 'DM_INVITE_FORBIDDEN');

  const [sKick, dKick] = await postgresChannels(dmPool, {
    route: 'channels/members/kick',
    method: 'POST',
    token: 'tok_123456',
    body: { channelId: CH_ID, accountId: ACTOR_ID },
  });
  assert.equal(sKick, 403);
  assert.equal(dKick.error, 'DM_KICK_FORBIDDEN');

  // Cross-channel rootPostId rejected
  const crossPool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'public', my_role: 'member', archived_at: null }], rowCount: 1 };
    }
    if (sql.includes('FROM mf_community.channel_post WHERE id = $1')) {
      return { rows: [{ id: POST_ID, channel_id: OTHER_CH_ID, root_post_id: null, burned_at: null }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const [sCross, dCross] = await postgresChannels(crossPool, {
    route: 'channels/posts/create',
    method: 'POST',
    token: 'tok_123456',
    body: { channelId: CH_ID, body: 'Reply', rootPostId: POST_ID },
  });
  assert.equal(sCross, 400);
  assert.equal(dCross.error, 'CROSS_CHANNEL_THREAD_FORBIDDEN');
});

test('postgresChannels rejects edit/restore on burn_on_read posts and schedules burn timer on reveal', async () => {
  const burnPool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.channel_post WHERE id = $1')) {
      return {
        rows: [{
          id: POST_ID,
          channel_id: CH_ID,
          author_id: ACTOR_ID,
          burn_on_read: true,
          is_ephemeral: true,
          burned_at: null,
          revision: 1,
          body: 'secret',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'private', my_role: 'owner', archived_at: null }], rowCount: 1 };
    }
    if (sql.includes('reveal_burn_post')) {
      return {
        rows: [{
          res: {
            found: true,
            burned: false,
            id: POST_ID,
            channelId: CH_ID,
            body: 'top secret',
            burnTtlSeconds: 5,
            revealedAt: new Date().toISOString(),
            burnExpiresAt: new Date(Date.now() + 5000).toISOString(),
          },
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  const [sEdit, dEdit] = await postgresChannels(burnPool, {
    route: 'channels/posts/edit',
    method: 'POST',
    token: 'tok_123456',
    body: { postId: POST_ID, body: 'updated' },
  });
  assert.equal(sEdit, 400);
  assert.equal(dEdit.error, 'CANNOT_EDIT_BURN_POST');

  const [sRestore, dRestore] = await postgresChannels(burnPool, {
    route: 'channels/posts/restore',
    method: 'POST',
    token: 'tok_123456',
    body: { postId: POST_ID, revision: 1 },
  });
  assert.equal(sRestore, 400);
  assert.equal(dRestore.error, 'CANNOT_RESTORE_BURN_POST');

  const scheduled = [];
  const [sRev, dRev] = await postgresChannels(burnPool, {
    route: 'channels/posts/reveal',
    method: 'POST',
    token: 'tok_123456',
    body: { postId: POST_ID },
    scheduleBurnTimer: (_pool, postId, ttlMs) => {
      scheduled.push({ postId, ttlMs });
    },
  });
  assert.equal(sRev, 200);
  assert.equal(dRev.body, 'top secret');
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].postId, POST_ID);
  assert.ok(scheduled[0].ttlMs > 4000 && scheduled[0].ttlMs <= 5000);
});

test('postgresChannels handles drafts connectionId GUC, optimistic 409, bookmarks, and scheduled-posts validation', async () => {
  const draftPool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.server_draft')) {
      return { rows: [{ id: POST_ID, owner_id: ACTOR_ID, scope: 'channel', target_id: CH_ID, version: 3 }], rowCount: 1 };
    }
    if (sql.includes('DELETE FROM mf_community.server_draft')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'public', my_role: 'guest', archived_at: null }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const [s409, d409] = await postgresChannels(draftPool, {
    route: 'drafts/upsert',
    method: 'POST',
    token: 'tok_123456',
    connectionId: 'conn-tab-1',
    body: { scope: 'channel', targetId: CH_ID, payload: { body: 'hi' }, expectedVersion: 2 },
  });
  assert.equal(s409, 409);
  assert.equal(d409.error, 'DRAFT_VERSION_CONFLICT');
  assert.equal(d409.currentVersion, 3);

  const [sDel] = await postgresChannels(draftPool, {
    route: 'drafts/delete',
    method: 'POST',
    token: 'tok_123456',
    connectionId: 'conn-tab-del',
    body: { scope: 'channel', targetId: CH_ID },
  });
  assert.equal(sDel, 200);
  assert.ok(
    draftPool.queries.some(
      q => q.sql.includes("set_config('manfund.connection_id'") && q.params[0] === 'conn-tab-del',
    ),
  );

  // Guest denied on bookmarks/upsert
  const [sBmGuest, dBmGuest] = await postgresChannels(draftPool, {
    route: 'bookmarks/upsert',
    method: 'POST',
    token: 'tok_123456',
    body: { channelId: CH_ID, displayName: 'Spec', url: 'https://manfund.example/spec' },
  });
  assert.equal(sBmGuest, 403);
  assert.equal(dBmGuest.error, 'GUEST_FORBIDDEN');

  // scheduled-posts/create requires non-null channelId and active membership
  const [sNoChan, dNoChan] = await postgresChannels(draftPool, {
    route: 'scheduled-posts/create',
    method: 'POST',
    token: 'tok_123456',
    body: { body: 'Hello later', scheduledAt: new Date(Date.now() + 60_000).toISOString() },
  });
  assert.equal(sNoChan, 400);
  assert.equal(dNoChan.error, 'CHANNEL_REQUIRED');

  const nonMemberPool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'public', my_role: null, archived_at: null }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const [sNotMem, dNotMem] = await postgresChannels(nonMemberPool, {
    route: 'scheduled-posts/create',
    method: 'POST',
    token: 'tok_123456',
    body: { channelId: CH_ID, body: 'Hello later', scheduledAt: new Date(Date.now() + 60_000).toISOString() },
  });
  assert.equal(sNotMem, 403);
  assert.equal(dNotMem.error, 'NOT_CHANNEL_MEMBER');
});

test('createChannelsHttpHandler rejects unknown routes and passes x-mf-connection-id cleanly', async () => {
  const pool = makeMockPool(async sql => {
    if (sql.includes('DELETE FROM mf_community.server_draft')) {
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const handler = createChannelsHttpHandler({ authPool: pool });

  let statusCode = 0;
  let headers = {};
  let bodyText = '';
  const makeRes = () => ({
    writeHead(st, hdrs) {
      statusCode = st;
      headers = hdrs;
    },
    end(txt) {
      bodyText = txt;
    },
  });

  await handler(
    {
      url: '/api/v1/community/unknown-route',
      method: 'GET',
      headers: {},
    },
    makeRes(),
  );
  assert.equal(statusCode, 404);
  assert.ok(headers['content-type'].includes('problem+json'));

  const payload = Buffer.from(JSON.stringify({ scope: 'channel', targetId: CH_ID }));
  await handler(
    {
      url: '/api/v1/community/drafts/delete',
      method: 'POST',
      headers: {
        authorization: 'Bearer valid_tok_123456',
        'x-mf-connection-id': 'ws-conn-abc',
      },
      on(ev, cb) {
        if (ev === 'data') cb(payload);
        if (ev === 'end') cb();
      },
    },
    makeRes(),
  );
  assert.equal(statusCode, 200);
  assert.deepEqual(JSON.parse(bodyText), { deleted: true });
  assert.ok(
    pool.queries.some(
      q => q.sql.includes("set_config('manfund.connection_id'") && q.params[0] === 'ws-conn-abc',
    ),
  );
});

test('postgresChannels surgical fixes: SELF_DM_FORBIDDEN=400, filter_active_account_ids, join-requests/decide 403 before FOR UPDATE, pin casts', async () => {
  // 1. SELF_DM_FORBIDDEN -> 400
  const selfDmPool = makeMockPool(async sql => {
    if (sql.includes('find_or_create_dm_channel')) {
      const err = new Error('SELF_DM_FORBIDDEN');
      err.code = '22023';
      throw err;
    }
    return { rows: [], rowCount: 0 };
  });
  const [sSelfDm, dSelfDm] = await postgresChannels(selfDmPool, {
    route: 'channels/dm',
    method: 'POST',
    token: 'tok_123456',
    body: { peerAccountIds: [ACTOR_ID] },
  });
  assert.equal(sSelfDm, 400);
  assert.equal(dSelfDm.error, 'SELF_DM_FORBIDDEN');

  // 2. channels/members/invite uses filter_active_account_ids
  const invitePool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'private', my_role: 'owner' }], rowCount: 1 };
    }
    if (sql.includes('filter_active_account_ids')) {
      return { rows: [{ id: OTHER_CH_ID }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const [sInvite] = await postgresChannels(invitePool, {
    route: 'channels/members/invite',
    method: 'POST',
    token: 'tok_123456',
    body: { channelId: CH_ID, accountId: OTHER_CH_ID },
  });
  assert.equal(sInvite, 200);
  assert.ok(invitePool.queries.some(q => q.sql.includes('mf_community.filter_active_account_ids')));

  // 3. join-requests/decide checks SELECT (without FOR UPDATE) + is_channel_admin -> 403 before FOR UPDATE
  const reqId = '00000000-0000-4000-8000-0000000000r1'.replace('r', 'a');
  const decidePool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.channel_join_request WHERE id = $1') && !sql.includes('FOR UPDATE')) {
      return { rows: [{ id: reqId, channel_id: CH_ID, requester_id: ACTOR_ID, status: 'PENDING' }], rowCount: 1 };
    }
    if (sql.includes('is_channel_admin')) {
      return { rows: [{ ok: false }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const [sDecide, dDecide] = await postgresChannels(decidePool, {
    route: 'join-requests/decide',
    method: 'POST',
    token: 'tok_123456',
    body: { requestId: reqId, decision: 'APPROVED' },
  });
  assert.equal(sDecide, 403);
  assert.equal(dDecide.error, 'FORBIDDEN');
  assert.equal(decidePool.queries.some(q => q.sql.includes('FOR UPDATE')), false);

  // 4. channels/posts/pin uses explicit $2::boolean and $3::uuid casts
  const pinPool = makeMockPool(async sql => {
    if (sql.includes('SELECT * FROM mf_community.channel_post WHERE id = $1 FOR UPDATE')) {
      return { rows: [{ id: POST_ID, channel_id: CH_ID, author_id: ACTOR_ID, burned_at: null }], rowCount: 1 };
    }
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'public', my_role: 'owner' }], rowCount: 1 };
    }
    if (sql.includes('UPDATE mf_community.channel_post')) {
      return { rows: [{ id: POST_ID, channel_id: CH_ID, author_id: ACTOR_ID, is_pinned: true }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const [sPin, dPin] = await postgresChannels(pinPool, {
    route: 'channels/posts/pin',
    method: 'POST',
    token: 'tok_123456',
    body: { postId: POST_ID, pinned: true },
  });
  assert.equal(sPin, 200);
  assert.equal(dPin.post.isPinned, true);
  assert.ok(pinPool.queries.some(q => q.sql.includes('$2::boolean') && q.sql.includes('$3::uuid')));
});

test('postgresChannels Gate 2 regressions: 22003/int32 range, non-admin kick=403, guest invite=403, archived channel=409', async () => {
  // 1. SQLSTATE 22003 -> 400 INVALID_INTEGER_RANGE
  const overflowErrPool = makeMockPool(async sql => {
    if (sql.includes('INSERT INTO mf_community.sidebar_category')) {
      throw Object.assign(new Error('integer out of range'), { code: '22003' });
    }
    return { rows: [], rowCount: 0 };
  });
  const [s22003, d22003] = await postgresChannels(overflowErrPool, {
    route: 'categories/upsert',
    method: 'POST',
    token: 'tok_123456',
    body: { displayName: 'Cat', sortOrder: 1 },
  });
  assert.equal(s22003, 400);
  assert.equal(d22003.error, 'INVALID_INTEGER_RANGE');

  // 32-bit sortOrder / revision overflow rejected before SQL
  const [sSortCat, dSortCat] = await postgresChannels(overflowErrPool, {
    route: 'categories/upsert',
    method: 'POST',
    token: 'tok_123456',
    body: { displayName: 'Cat', sortOrder: 2147483648 },
  });
  assert.equal(sSortCat, 400);
  assert.equal(dSortCat.error, 'INVALID_SORT_ORDER');

  const bmPool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'public', my_role: 'member', archived_at: null }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const [sSortBm, dSortBm] = await postgresChannels(bmPool, {
    route: 'bookmarks/upsert',
    method: 'POST',
    token: 'tok_123456',
    body: { channelId: CH_ID, displayName: 'Docs', url: 'https://manfund.example/docs', sortOrder: -2147483649 },
  });
  assert.equal(sSortBm, 400);
  assert.equal(dSortBm.error, 'INVALID_SORT_ORDER');

  const [sRevOv, dRevOv] = await postgresChannels(bmPool, {
    route: 'channels/posts/restore',
    method: 'POST',
    token: 'tok_123456',
    body: { postId: POST_ID, revision: 2147483648 },
  });
  assert.equal(sRevOv, 400);
  assert.equal(dRevOv.error, 'INVALID_REVISION');

  // 2. Non-admin channels/members/kick -> 403 FORBIDDEN (not 404)
  const memberPool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'private', my_role: 'member', archived_at: null }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const [sKick403, dKick403] = await postgresChannels(memberPool, {
    route: 'channels/members/kick',
    method: 'POST',
    token: 'tok_123456',
    body: { channelId: CH_ID, accountId: OTHER_CH_ID },
  });
  assert.equal(sKick403, 403);
  assert.equal(dKick403.error, 'FORBIDDEN');

  // 3. Guest channels/members/invite -> 403 FORBIDDEN
  const guestPool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return { rows: [{ id: CH_ID, channel_type: 'public', my_role: 'guest', archived_at: null }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const [sGuestInv, dGuestInv] = await postgresChannels(guestPool, {
    route: 'channels/members/invite',
    method: 'POST',
    token: 'tok_123456',
    body: { channelId: CH_ID, accountId: OTHER_CH_ID },
  });
  assert.equal(sGuestInv, 403);
  assert.equal(dGuestInv.error, 'FORBIDDEN');

  // 4. Archived channel -> 409 CHANNEL_ARCHIVED on restore/pin/priority/acknowledge/reactions/toggle
  const archivedPool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.channel_post')) {
      return {
        rows: [{
          id: POST_ID,
          channel_id: CH_ID,
          author_id: ACTOR_ID,
          burn_on_read: false,
          is_ephemeral: false,
          burned_at: null,
          revision: 2,
          body: 'v2',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM mf_community.workspace_channel')) {
      return {
        rows: [{
          id: CH_ID,
          channel_type: 'public',
          my_role: 'owner',
          archived_at: '2026-01-01T00:00:00.000Z',
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  for (const [route, body] of [
    ['channels/posts/restore', { postId: POST_ID, revision: 1 }],
    ['channels/posts/pin', { postId: POST_ID, pinned: true }],
    ['channels/posts/priority', { postId: POST_ID, priority: 'urgent' }],
    ['channels/posts/acknowledge', { postId: POST_ID, acknowledged: true }],
    ['reactions/toggle', { postId: POST_ID, emojiName: 'thumbsup' }],
  ]) {
    const [st, d] = await postgresChannels(archivedPool, {
      route,
      method: 'POST',
      token: 'tok_123456',
      body,
    });
    assert.equal(st, 409, `Expected 409 CHANNEL_ARCHIVED for ${route}`);
    assert.equal(d.error, 'CHANNEL_ARCHIVED');
  }
});
