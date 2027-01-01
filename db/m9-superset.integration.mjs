import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import { Client } from 'pg';
import { createChannelsHttpHandler, M3_CHANNEL_ROUTES } from '../packages/community/channels-http.mjs';
import { createCommunityHttpHandler } from '../packages/community/community-http.mjs';
import { createFeedHttpHandler, M4_FEED_ROUTES } from '../packages/community/feed-http.mjs';
import { postgresSpacesBots } from '../packages/community/postgres-spaces-bots.mjs';
import { computePkceS256Challenge } from '../packages/community/spaces-bots.mjs';
import { createSpacesBotsHttpHandler, M9_SPACES_BOTS_ROUTES } from '../packages/community/spaces-bots-http.mjs';
import { createCreditsHttpHandler } from '../packages/credits/credits-http.mjs';
import { createEventsHttpHandler } from '../packages/events/events-http.mjs';
import { processNextPodcastIngest, runScheduledCatalogIngest } from '../packages/events/podcast-ingest-worker.mjs';
import { createHiringHttpHandler } from '../packages/hiring/hiring-http.mjs';
import { createModerationHttpHandler } from '../packages/moderation/moderation-http.mjs';
import { verifyWebhookSignature } from '../packages/platform/moderation-filters.mjs';
import { createProfileHttpHandler } from '../packages/profile/profile-http.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUDIENCE = 'manfund-web';

const shaHex = val => createHash('sha256').update(val).digest('hex');

function makeUser(opts) {
  return {
    accountId: randomUUID(),
    sessionId: randomUUID(),
    token: randomBytes(24).toString('base64url'),
    ...opts,
  };
}

function buildUserSeedSql(u) {
  const sub = `m9-sub-${u.handle}`;
  return `
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status, created_at)
    VALUES ('${u.accountId}', '${u.email}', now(), now(), true, 'ACTIVE', now() - interval '30 days');

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at)
    VALUES ('${ISSUER}', '${sub}', '${u.accountId}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at)
    VALUES ('${u.sessionId}', '${u.accountId}', 'dev-${u.handle}', 1, decode('${shaHex(u.token)}', 'hex'), '${ISSUER}', '${sub}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical)
    VALUES ('${u.accountId}', '${u.handle}');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio)
    VALUES ('${u.accountId}', '${u.stageName}', 'Synthetic M9 test account');
  `;
}

test('Milestone M9 PG19 integration: Subcommunities, Bots/Commands/OAuth2 PKCE, Podcasts/RSS, Multi-Session Events/ICS/MF-065, Org Showcases/Leads, MF-076 & LISTEN/NOTIFY', async t => {
  const db = await localPostgres(t, { auth: true });
  assert.equal(fixtureDb, 'manfund_synthetic');

  const userA = makeUser({ handle: 'm9_alpha', stageName: 'M9 Alpha', email: 'm9-alpha@example.invalid' });
  const userB = makeUser({ handle: 'm9_bravo', stageName: 'M9 Bravo', email: 'm9-bravo@example.invalid' });
  const userC = makeUser({ handle: 'm9_charlie', stageName: 'M9 Charlie', email: 'm9-charlie@example.invalid' });
  const preSeededBot = makeUser({ handle: 'm9_preseed_bot', stageName: 'M9 Preseed Bot', email: 'm9-preseed.bot@example.invalid' });

  // Verify idempotent 0058 replay & seed deterministic synthetic users
  const migration0058 = readFileSync(resolve('db/migrations/0058_m9_spaces_bots_podcasts_events_orgs.sql'), 'utf8');
  db.stop();
  db.sql(migration0058);
  db.sql(`
    BEGIN;
    ${[userA, userB, userC].map(buildUserSeedSql).join('\n')}
    ${buildUserSeedSql(preSeededBot)}
    UPDATE mf_identity.account SET is_bot = true WHERE id = '${preSeededBot.accountId}';
    COMMIT;
  `);
  // F1 superuser regression: guard_bot_account_row blocks bot_account pointing to human account (is_bot = false)
  db.sql(`
    DO $f1$
    BEGIN
      INSERT INTO mf_community.bot_account (account_id, owner_id, bot_handle, display_name, token_sha256)
      VALUES ('${userB.accountId}', '${userA.accountId}', 'f1_human_target_bot', 'Human Target Bot', decode('${shaHex('f1-human-target')}', 'hex'));
      RAISE EXCEPTION 'EXPECTED_INVALID_BOT_ACCOUNT_42501';
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM NOT LIKE '%INVALID_BOT_ACCOUNT%' THEN
          RAISE EXCEPTION 'UNEXPECTED_42501: %', SQLERRM;
        END IF;
    END $f1$;
  `);
  db.start();

  // PG LISTEN on mf_realtime using mf_processor role
  const notifies = [];
  const listenClient = new Client({
    host: db.workerPool.options.host,
    port: db.workerPool.options.port,
    database: fixtureDb,
    user: 'mf_processor',
    ssl: false,
  });
  listenClient.on('error', () => {});
  await listenClient.connect();
  listenClient.on('notification', msg => {
    if (msg.channel === 'mf_realtime') {
      assert.ok(Buffer.byteLength(msg.payload, 'utf8') <= 8000, 'pg_notify exceeded 8000 bytes');
      notifies.push(JSON.parse(msg.payload));
    }
  });
  await listenClient.query('LISTEN mf_realtime');
  t.after(() => listenClient.end().catch(() => {}));

  // In-process API server wiring M9 + supporting M3/M4/profile/moderation/hiring/events/credits handlers
  const spacesBotsHandler = createSpacesBotsHttpHandler({ authPool: db.authPool });
  const feedHandler = createFeedHttpHandler({ authPool: db.authPool });
  const channelsHandler = createChannelsHttpHandler({ authPool: db.authPool });
  const communityHandler = createCommunityHttpHandler({ authPool: db.authPool });
  const profileHandler = createProfileHttpHandler({ authPool: db.authPool });
  const moderationHandler = createModerationHttpHandler({ authPool: db.authPool });
  const hiringHandler = createHiringHttpHandler({ authPool: db.authPool });
  const eventsHandler = createEventsHttpHandler({ authPool: db.authPool, allowLoopbackHttp: true });
  const creditsHandler = createCreditsHttpHandler({ authPool: db.authPool });

  const apiSrv = createHttpServer((req, res) => {
    const u = req.url || '/';
    if (u.startsWith('/api/v1/community/')) {
      const pathname = new URL(u, 'http://127.0.0.1').pathname;
      const subPath = pathname.slice('/api/v1/community/'.length);
      if (M9_SPACES_BOTS_ROUTES.has(subPath)) return spacesBotsHandler(req, res);
      if (M4_FEED_ROUTES.has(subPath)) return feedHandler(req, res);
      if (M3_CHANNEL_ROUTES.has(subPath)) return channelsHandler(req, res);
      return communityHandler(req, res);
    }
    if (u.startsWith('/api/v1/profile/')) return profileHandler(req, res);
    if (u.startsWith('/api/v1/moderation/')) return moderationHandler(req, res);
    if (u.startsWith('/api/v1/hiring/')) return hiringHandler(req, res);
    if (u.startsWith('/api/v1/events/')) return eventsHandler(req, res);
    if (u.startsWith('/api/v1/credits/')) return creditsHandler(req, res);
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => apiSrv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => apiSrv.close(r)));
  const apiBase = `http://127.0.0.1:${apiSrv.address().port}`;

  // Loopback mock server for slash commands and RSS feeds (zero external network calls)
  const receivedSlashCalls = [];
  let loopbackPort = 0;
  const mockLoopbackSrv = createHttpServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks).toString('utf8');
    const urlPath = (req.url || '').split('?')[0];

    if (req.method === 'POST' && urlPath === '/slash-ok') {
      receivedSlashCalls.push({ headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ responseType: 'in_channel', text: 'Camera check passed [GREEN]' }));
      return;
    }

    if (req.method === 'GET' && urlPath === '/rss-valid.xml') {
      res.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
          <channel>
            <title>Indie Craft Dispatch</title>
            <description>Cinematography and sound notes.</description>
            <language>en</language>
            <itunes:author>M9 Studio</itunes:author>
            <item>
              <guid>ep-guid-001</guid>
              <title>Episode 1: Lens Testing</title>
              <description>Anamorphic flare benchmarks.</description>
              <enclosure url="http://127.0.0.1:${loopbackPort}/audio/ep1.mp3" type="audio/mpeg" length="1024000" />
              <itunes:duration>12:34</itunes:duration>
              <itunes:episode>1</itunes:episode>
              <pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate>
            </item>
            <item>
              <guid>ep-guid-002</guid>
              <title>Episode 2: Boom Placement</title>
              <description>Dialogue clarity on location.</description>
              <enclosure url="http://127.0.0.1:${loopbackPort}/audio/ep2.mp3" type="audio/mpeg" length="2048000" />
              <itunes:duration>01:02:03</itunes:duration>
              <itunes:episode>2</itunes:episode>
              <pubDate>Mon, 08 Dec 2025 10:00:00 GMT</pubDate>
            </item>
          </channel>
        </rss>`);
      return;
    }

    if (req.method === 'GET' && urlPath === '/rss-dedup.xml') {
      res.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
          <channel>
            <title>Indie Craft Dispatch</title>
            <description>Cinematography and sound notes.</description>
            <item>
              <guid>ep-guid-001</guid>
              <title>Renamed Duplicate By Guid</title>
              <enclosure url="http://127.0.0.1:${loopbackPort}/audio/ep1-alt.mp3" type="audio/mpeg" length="1024000" />
            </item>
            <item>
              <guid>ep-guid-dup-audio</guid>
              <title>Different Title Duplicate By AudioUrl</title>
              <enclosure url="http://127.0.0.1:${loopbackPort}/audio/ep2.mp3" type="audio/mpeg" length="2048000" />
            </item>
            <item>
              <guid>ep-guid-dup-title</guid>
              <title>  episode 1: lens testing  </title>
              <enclosure url="http://127.0.0.1:${loopbackPort}/audio/ep1-titledup.mp3" type="audio/mpeg" length="1024000" />
            </item>
          </channel>
        </rss>`);
      return;
    }

    if (req.method === 'GET' && urlPath === '/rss-ssrf-enclosure.xml') {
      res.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0">
          <channel>
            <title>SSRF Trap Feed</title>
            <item>
              <guid>ssrf-1</guid>
              <title>Private IP Enclosure</title>
              <enclosure url="http://169.254.169.254/latest/meta-data" type="audio/mpeg" length="512" />
            </item>
          </channel>
        </rss>`);
      return;
    }

    if (req.method === 'GET' && urlPath === '/rss-redirect-ssrf') {
      res.writeHead(302, { location: 'http://10.0.0.1/internal-feed.xml' });
      res.end();
      return;
    }

    res.writeHead(404);
    res.end();
  });
  await new Promise(r => mockLoopbackSrv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => mockLoopbackSrv.close(r)));
  loopbackPort = mockLoopbackSrv.address().port;

  const callApi = async (path, { method = 'GET', token, botToken, authHeader, body, rawBody, contentType } = {}) => {
    const headers = {};
    if (authHeader) headers.authorization = authHeader;
    else if (botToken) headers.authorization = `Bot ${botToken}`;
    else if (token) headers.authorization = `Bearer ${token}`;

    let reqBody;
    if (rawBody !== undefined) {
      headers['content-type'] = contentType || 'text/plain';
      reqBody = rawBody;
    } else if (body !== undefined) {
      headers['content-type'] = contentType || 'application/json';
      reqBody = JSON.stringify(body);
    }
    const res = await fetch(`${apiBase}${path}`, { method, headers, body: reqBody });
    const text = await res.text();
    const ct = res.headers.get('content-type') || '';
    const json = (ct.includes('application/json') || ct.includes('application/problem+json')) && text
      ? JSON.parse(text)
      : null;
    return { status: res.status, headers: res.headers, text, json };
  };

  const asAccount = async (accountId, sqlText, params = []) => {
    const client = await db.authPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_catalog.set_config('manfund.account_id', $1, true)`, [accountId]);
      const res = await client.query(sqlText, params);
      await client.query('COMMIT');
      return res;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  };

  const waitForNotify = async (predicate, timeoutMs = 4000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const hit = notifies.find(predicate);
      if (hit) return hit;
      await new Promise(r => setTimeout(r, 40));
    }
    return null;
  };

  // Shared fixtures captured across tests for final M9 realtime/summary checks
  const shared = {};

  // ── 1. Subcommunity Spaces + Cache Sentinel + Private Isolation ─────────────
  await t.test('1. Subcommunity spaces, cache sentinel generation/version, private isolation, invite & discoverable join', async () => {
    const initialList = await callApi('/api/v1/community/spaces');
    assert.equal(initialList.status, 200);
    const gen0 = initialList.json.sentinel.generation;

    // Create discoverable space (bumps sentinel)
    const pubCreate = await callApi('/api/v1/community/spaces/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        slug: 'sound-design-guild',
        displayName: 'Sound Design Guild',
        description: 'Open sound craft hub.',
        domain: 'sound.manfund.invalid',
        discoverable: true,
        rulesMarkdown: '1. Be constructive.',
      },
    });
    assert.equal(pubCreate.status, 201);
    const pubSpace = pubCreate.json.space;
    assert.equal(pubSpace.cacheVersion, 1);
    assert.ok(pubCreate.json.sentinel.generation > gen0);
    const genAfterPubCreate = pubCreate.json.sentinel.generation;

    // Update discoverable space (increments cache_version and sentinel generation)
    const pubUpdate = await callApi('/api/v1/community/spaces/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        id: pubSpace.id,
        slug: 'sound-design-guild',
        displayName: 'Sound Design Guild v2',
        description: 'Updated open sound craft hub.',
        domain: 'sound.manfund.invalid',
        discoverable: true,
      },
    });
    assert.equal(pubUpdate.status, 200);
    assert.equal(pubUpdate.json.space.cacheVersion, 2);
    assert.ok(pubUpdate.json.sentinel.generation > genAfterPubCreate);

    // Create disposable temp space and delete it -> sentinel generation increments on DELETE too
    const tempCreate = await callApi('/api/v1/community/spaces/upsert', {
      method: 'POST',
      token: userA.token,
      body: { slug: 'temp-delete-space', displayName: 'Temp Delete Space', discoverable: true },
    });
    assert.equal(tempCreate.status, 201);
    const genBeforeDel = tempCreate.json.sentinel.generation;
    await asAccount(userA.accountId, 'DELETE FROM mf_community.subcommunity WHERE id = $1', [tempCreate.json.space.id]);
    const afterDelList = await callApi('/api/v1/community/spaces');
    assert.ok(afterDelList.json.sentinel.generation > genBeforeDel, 'Sentinel generation must increment on DELETE');

    // Create private (discoverable = false) space
    const privCreate = await callApi('/api/v1/community/spaces/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        slug: 'writers-room-secret',
        displayName: 'Secret Writers Room',
        description: 'Private script workshop.',
        discoverable: false,
      },
    });
    assert.equal(privCreate.status, 201);
    const privSpace = privCreate.json.space;
    assert.equal(privSpace.discoverable, false);
    shared.privSpaceId = privSpace.id;

    // Owner posts into private space
    const privPostRes = await callApi('/api/v1/community/feed/posts/create', {
      method: 'POST',
      token: userA.token,
      body: {
        title: 'Confidential Episode Outline',
        body: 'Private space post body for invited members only.',
        visibility: 'PUBLIC',
        subcommunityId: privSpace.id,
      },
    });
    assert.equal(privPostRes.status, 201);
    const privPostId = privPostRes.json.post.id;
    shared.privPostId = privPostId;

    // Non-member (userB) & anonymous cannot read private space, member list, or private feed_post
    const detailAnon = await callApi(`/api/v1/community/spaces/detail?slug=${privSpace.slug}`);
    assert.equal(detailAnon.status, 404);
    const detailB = await callApi(`/api/v1/community/spaces/detail?slug=${privSpace.slug}`, { token: userB.token });
    assert.equal(detailB.status, 404);

    const listB = await callApi('/api/v1/community/spaces', { token: userB.token });
    assert.equal(listB.json.spaces.some(s => s.id === privSpace.id), false);

    // Direct SQL as mf_auth for userB: private subcommunity, subcommunity_member, feed_post, and public_feed are all hidden
    const memSqlB = await asAccount(
      userB.accountId,
      'SELECT * FROM mf_community.subcommunity_member WHERE subcommunity_id = $1',
      [privSpace.id],
    );
    assert.equal(memSqlB.rowCount, 0, 'Non-member must not read private space subcommunity_member rows');

    const postSqlB = await asAccount(
      userB.accountId,
      'SELECT id FROM mf_community.feed_post WHERE id = $1',
      [privPostId],
    );
    assert.equal(postSqlB.rowCount, 0, 'Non-member must not read private space feed_post via RLS');

    const pubFeedSqlB = await asAccount(
      userB.accountId,
      'SELECT id FROM mf_community.public_feed WHERE id = $1',
      [privPostId],
    );
    assert.equal(pubFeedSqlB.rowCount, 0, 'Private space feed_post must be excluded from public_feed');

    const tlB = await callApi(`/api/v1/community/feed/timeline?subcommunityId=${privSpace.id}`, { token: userB.token });
    assert.equal(tlB.status, 200);
    assert.equal(tlB.json.posts.length, 0);

    // Non-member cannot post into private space (API 403 and direct SQL 42501)
    const nonMemberPostApi = await callApi('/api/v1/community/feed/posts/create', {
      method: 'POST',
      token: userB.token,
      body: {
        body: 'Intruder post in private space.',
        visibility: 'PUBLIC',
        subcommunityId: privSpace.id,
      },
    });
    assert.equal(nonMemberPostApi.status, 403);
    assert.equal(nonMemberPostApi.json.error, 'SUBCOMMUNITY_MEMBERSHIP_REQUIRED');

    await assert.rejects(
      () => asAccount(
        userB.accountId,
        `INSERT INTO mf_community.feed_post (author_id, post_kind, body, visibility, subcommunity_id)
         VALUES ($1, 'UPDATE', 'Direct SQL intruder post', 'PUBLIC', $2)`,
        [userB.accountId, privSpace.id],
      ),
      err => err.code === '42501' && /SUBCOMMUNITY_MEMBERSHIP_REQUIRED/.test(err.message),
    );

    // Non-member cannot self-join private space (RLS hides existence -> 404, or 403 PRIVATE_SPACE_INVITE_REQUIRED)
    const privSelfJoin = await callApi('/api/v1/community/spaces/join', {
      method: 'POST',
      token: userB.token,
      body: { subcommunityId: privSpace.id },
    });
    assert.ok(privSelfJoin.status === 403 || privSelfJoin.status === 404, `Expected 403 or 404, got ${privSelfJoin.status}`);
    const stillNoMember = await asAccount(
      userA.accountId,
      'SELECT 1 FROM mf_community.subcommunity_member WHERE subcommunity_id = $1 AND account_id = $2',
      [privSpace.id, userB.accountId],
    );
    assert.equal(stillNoMember.rowCount, 0);

    // Discoverable self-join works for userB
    const pubJoin = await callApi('/api/v1/community/spaces/join', {
      method: 'POST',
      token: userB.token,
      body: { slug: pubSpace.slug },
    });
    assert.equal(pubJoin.status, 200);
    assert.equal(pubJoin.json.joined, true);

    // Owner invites userB to private space -> userB can now read & post
    const inviteRes = await callApi('/api/v1/community/spaces/members/manage', {
      method: 'POST',
      token: userA.token,
      body: { subcommunityId: privSpace.id, handle: `@${userB.handle}`, action: 'invite', role: 'MEMBER' },
    });
    assert.equal(inviteRes.status, 200);
    assert.equal(inviteRes.json.member.status, 'ACTIVE');

    const detailBAfter = await callApi(`/api/v1/community/spaces/detail?slug=${privSpace.slug}`, { token: userB.token });
    assert.equal(detailBAfter.status, 200);
    assert.equal(detailBAfter.json.space.isMember, true);

    const tlBAfter = await callApi(`/api/v1/community/feed/timeline?subcommunityId=${privSpace.id}`, { token: userB.token });
    assert.equal(tlBAfter.status, 200);
    assert.equal(tlBAfter.json.posts.some(p => p.id === privPostId), true);

    const memberPostRes = await callApi('/api/v1/community/feed/posts/create', {
      method: 'POST',
      token: userB.token,
      body: {
        body: 'Invited member feedback on outline.',
        visibility: 'PUBLIC',
        subcommunityId: privSpace.id,
      },
    });
    assert.equal(memberPostRes.status, 201);
  });

  // ── 2. Bot Accounts + Bot Badge + Scoped botToken ───────────────────────────
  await t.test('2. Bot accounts, token_sha256 hidden from mf_auth, non-bot creator guard, scoped botToken, Bot badges across surfaces', async () => {
    // Create primary posting bot
    const botCreate = await callApi('/api/v1/community/bots/create', {
      method: 'POST',
      token: userA.token,
      body: {
        botHandle: 'm9_dailies_bot',
        displayName: 'M9 Dailies Bot',
        description: 'Automated set dailies announcer',
        scopes: ['post:write', 'channel:write', 'channel:read'],
      },
    });
    assert.equal(botCreate.status, 201);
    const bot = botCreate.json.bot;
    const botToken = botCreate.json.botToken;
    assert.ok(botToken.startsWith('mfb_'));
    assert.equal(bot.botHandle, 'm9_dailies_bot');

    // token_sha256 is NOT selectable by mf_auth
    await assert.rejects(
      () => asAccount(userA.accountId, 'SELECT token_sha256 FROM mf_community.bot_account LIMIT 1'),
      err => err.code === '42501',
    );
    // F1 regression: mf_auth cannot directly INSERT into bot_account (must go through SECURITY DEFINER create_bot_account)
    await assert.rejects(
      () => asAccount(
        userA.accountId,
        `INSERT INTO mf_community.bot_account (account_id, owner_id, bot_handle, display_name, token_sha256)
         VALUES ($1, $2, 'hijack_human_bot', 'Hijack Human', $3)`,
        [userB.accountId, userA.accountId, randomBytes(32)],
      ),
      err => err.code === '42501',
    );
    // Safe columns ARE selectable
    const safeBotSql = await asAccount(userA.accountId, 'SELECT id, bot_handle FROM mf_community.bot_account WHERE id = $1', [bot.botId]);
    assert.equal(safeBotSql.rowCount, 1);

    // Duplicate bot handle -> 409 BOT_HANDLE_TAKEN
    const dupBot = await callApi('/api/v1/community/bots/create', {
      method: 'POST',
      token: userB.token,
      body: { botHandle: 'm9_dailies_bot', displayName: 'Duplicate Bot' },
    });
    assert.equal(dupBot.status, 409);
    assert.equal(dupBot.json.error, 'BOT_HANDLE_TAKEN');

    // Bot account itself CANNOT create another bot -> 42501 / 403 BOT_CANNOT_CREATE_BOT
    await assert.rejects(
      () => asAccount(
        bot.accountId,
        'SELECT mf_community.create_bot_account($1::uuid, $2::text, $3::text, $4::text, $5::bytea, $6::text[])',
        [bot.accountId, 'nested_bot_9', 'Nested Bot', 'Should fail', randomBytes(32), ['post:write']],
      ),
      err => err.code === '42501' && /BOT_CANNOT_CREATE_BOT/.test(err.message),
    );
    const botSelfCreateApi = await callApi('/api/v1/community/bots/create', {
      method: 'POST',
      token: preSeededBot.token,
      body: { botHandle: 'nested_bot_api', displayName: 'Nested Bot API' },
    });
    assert.equal(botSelfCreateApi.status, 403);
    assert.equal(botSelfCreateApi.json.error, 'BOT_CANNOT_CREATE_BOT');

    // Create a channel and invite the bot + userB
    const chanRes = await callApi('/api/v1/community/channels/create', {
      method: 'POST',
      token: userA.token,
      body: {
        slug: 'm9-bot-stage',
        displayName: 'M9 Bot Stage',
        channelType: 'public',
        purpose: 'Channel for bot and slash command testing',
      },
    });
    assert.equal(chanRes.status, 201);
    const channelId = chanRes.json.channel.id;
    shared.channelId = channelId;

    const invBot = await callApi('/api/v1/community/channels/members/invite', {
      method: 'POST',
      token: userA.token,
      body: { channelId, accountIds: [bot.accountId, userB.accountId] },
    });
    assert.equal(invBot.status, 200);

    // Bot posts to channel and feed via Authorization: Bot <token>
    const botChanPost = await callApi('/api/v1/community/bots/post', {
      method: 'POST',
      botToken,
      body: { channelId, body: 'Dailies upload batch #12 ready for review.' },
    });
    assert.equal(botChanPost.status, 201);
    assert.equal(botChanPost.json.target, 'channel');
    assert.equal(botChanPost.json.post.authorIsBot, true);

    const botFeedPost = await callApi('/api/v1/community/bots/post', {
      method: 'POST',
      botToken,
      body: { title: 'Bot Production Bulletin', body: 'Automated camera slate report for Stage 3.', visibility: 'PUBLIC' },
    });
    assert.equal(botFeedPost.status, 201);
    assert.equal(botFeedPost.json.target, 'feed');
    assert.equal(botFeedPost.json.post.authorIsBot, true);

    // Create read-only bot -> insufficient scope rejected (403 BOT_SCOPE_REQUIRED)
    const roBotRes = await callApi('/api/v1/community/bots/create', {
      method: 'POST',
      token: userA.token,
      body: {
        botHandle: 'm9_readonly_bot',
        displayName: 'M9 ReadOnly Bot',
        scopes: ['channel:read'],
      },
    });
    assert.equal(roBotRes.status, 201);
    const roPostReject = await callApi('/api/v1/community/bots/post', {
      method: 'POST',
      botToken: roBotRes.json.botToken,
      body: { body: 'Read-only bot should not post to feed.' },
    });
    assert.equal(roPostReject.status, 403);
    assert.equal(roPostReject.json.error, 'BOT_SCOPE_REQUIRED');

    // Hiring / vault route rejects Authorization: Bot <token> -> 401
    const hiringBotReject = await callApi('/api/v1/hiring/applications', {
      method: 'GET',
      botToken,
    });
    assert.equal(hiringBotReject.status, 401);
    const vaultBotReject = await callApi('/api/v1/hiring/vaults', {
      method: 'GET',
      botToken,
    });
    assert.equal(vaultBotReject.status, 401);

    // Set userA notification policy to accept new accounts & bots so bot notification delivers straight to inbox
    const polRes = await callApi('/api/v1/moderation/notifications/policy', {
      method: 'POST',
      token: userA.token,
      body: {
        forNotFollowing: 'accept',
        forNotFollowers: 'accept',
        forNewAccounts: 'accept',
        forPrivateMentions: 'accept',
        forLimitedAccounts: 'accept',
        forBots: 'accept',
      },
    });
    assert.equal(polRes.status, 200);

    // Deliver a notification authored by the bot account to userA so inbox shows actorIsBot: true
    const delivRes = await asAccount(
      bot.accountId,
      `SELECT mf_hiring.deliver_policy_notification(
         $1::uuid, $2::uuid, 'SOCIAL_MENTION', 'SOCIAL',
         'Bot Dailies Alert', 'Batch #12 ready', '/community', $3::text, false, true
       ) AS res`,
      [userA.accountId, bot.accountId, `m9-bot-notif-${randomUUID()}`],
    );
    assert.equal(delivRes.rows[0].res.delivered, true);

    // Verify Bot badge appears on:
    // (a) Feed timeline
    const tl = await callApi('/api/v1/community/feed/timeline', { token: userA.token });
    assert.equal(tl.status, 200);
    const tlBotPost = tl.json.posts.find(p => p.id === botFeedPost.json.post.id);
    assert.ok(tlBotPost);
    assert.equal(tlBotPost.authorIsBot, true);

    // (b) Channel posts & members
    const chPosts = await callApi(`/api/v1/community/channels/posts?channelId=${channelId}`, { token: userA.token });
    assert.equal(chPosts.status, 200);
    const chBotPost = chPosts.json.posts.find(p => p.id === botChanPost.json.post.id);
    assert.ok(chBotPost);
    assert.equal(chBotPost.authorIsBot, true);

    const chMembers = await callApi(`/api/v1/community/channels/members?channelId=${channelId}`, { token: userA.token });
    assert.equal(chMembers.status, 200);
    const chBotMember = chMembers.json.members.find(m => m.accountId === bot.accountId);
    assert.ok(chBotMember);
    assert.equal(chBotMember.isBot, true);

    // (c) Profile public card
    const pubCard = await callApi(`/api/v1/profile/public?handle=${bot.botHandle}`);
    assert.equal(pubCard.status, 200);
    assert.equal(pubCard.json.isBot, true);
    assert.equal(pubCard.json.json.isBot, true);

    // (d) Notification inbox
    const inbox = await callApi('/api/v1/moderation/notifications/inbox', { token: userA.token });
    assert.equal(inbox.status, 200);
    const botNotif = inbox.json.notifications.find(n => n.actorId === bot.accountId);
    assert.ok(botNotif);
    assert.equal(botNotif.actorIsBot, true);

    // (e) Space detail member roster (spaces/detail isBot flag)
    const spaceInvBot = await callApi('/api/v1/community/spaces/members/manage', {
      method: 'POST',
      token: userA.token,
      body: { slug: 'sound-design-guild', accountId: bot.accountId, action: 'invite', role: 'MEMBER' },
    });
    assert.equal(spaceInvBot.status, 200);

    const spaceDetailWithBot = await callApi('/api/v1/community/spaces/detail?slug=sound-design-guild', {
      token: userA.token,
    });
    assert.equal(spaceDetailWithBot.status, 200);
    const spaceBotMember = spaceDetailWithBot.json.members.find(m => m.accountId === bot.accountId);
    const spaceHumanOwner = spaceDetailWithBot.json.members.find(m => m.accountId === userA.accountId);
    const spaceHumanMember = spaceDetailWithBot.json.members.find(m => m.accountId === userB.accountId);
    assert.ok(spaceBotMember);
    assert.equal(spaceBotMember.isBot, true);
    assert.ok(spaceHumanOwner);
    assert.equal(spaceHumanOwner.isBot, false);
    assert.ok(spaceHumanMember);
    assert.equal(spaceHumanMember.isBot, false);

    // Disable bot -> bots/post rejected 401 INVALID_BOT_TOKEN
    const toggleOff = await callApi('/api/v1/community/bots/toggle', {
      method: 'POST',
      token: userA.token,
      body: { botId: bot.botId, disabled: true },
    });
    assert.equal(toggleOff.status, 200);
    assert.equal(toggleOff.json.bot.active, false);

    const disabledPost = await callApi('/api/v1/community/bots/post', {
      method: 'POST',
      botToken,
      body: { body: 'Disabled bot must be rejected.' },
    });
    assert.equal(disabledPost.status, 401);
  });

  // ── 3. Slash Commands (SSRF Guard + HMAC-SHA256) ────────────────────────────
  await t.test('3. Slash commands: SSRF & DNS-rebind blocks, HMAC-SHA256 signature verification, disabled & non-member guards, execution log RLS', async () => {
    // Reject private/metadata SSRF targets at upsert
    for (const badUrl of [
      'http://169.254.169.254/hook',
      'https://169.254.169.254/hook',
      'http://10.0.0.1/hook',
      'https://10.0.0.1/hook',
    ]) {
      const ssrfUpsert = await callApi('/api/v1/community/commands/upsert', {
        method: 'POST',
        token: userA.token,
        body: { triggerWord: 'ssrfbad', targetUrl: badUrl },
      });
      assert.equal(ssrfUpsert.status, 400, `Expected 400 for SSRF URL ${badUrl}`);
    }

    // Secret columns on slash_command are NOT selectable by mf_auth
    for (const col of ['token_sha256', 'hmac_secret_envelope', 'hmac_secret_sha256']) {
      await assert.rejects(
        () => asAccount(userA.accountId, `SELECT ${col} FROM mf_community.slash_command LIMIT 1`),
        err => err.code === '42501',
      );
    }

    // F2 regression: slash_owner WITH CHECK blocks attaching slash_command to unjoined channel_id or subcommunity_id
    for (const [col, targetId] of [
      ['channel_id', shared.channelId],
      ['subcommunity_id', shared.privSpaceId],
    ]) {
      await assert.rejects(
        () => asAccount(
          userC.accountId,
          `INSERT INTO mf_community.slash_command (
             owner_id, ${col}, trigger_word, target_url, token_sha256, hmac_secret_sha256, enabled
           ) VALUES ($1, $2, 'f2outsider', 'https://hooks.example.invalid/cmd', $3, $4, true)`,
          [userC.accountId, targetId, randomBytes(32), randomBytes(32)],
        ),
        err => err.code === '42501',
      );
    }
    const soloSpace = await callApi('/api/v1/community/spaces/upsert', {
      method: 'POST',
      token: userA.token,
      body: { slug: 'f2-solo-slash-space', displayName: 'F2 Solo Space', discoverable: false },
    });
    assert.equal(soloSpace.status, 201);
    await assert.rejects(
      () => asAccount(
        userB.accountId,
        `INSERT INTO mf_community.slash_command (
           owner_id, subcommunity_id, trigger_word, target_url, token_sha256, hmac_secret_sha256, enabled
         ) VALUES ($1, $2, 'f2userboutsider', 'https://hooks.example.invalid/cmd', $3, $4, true)`,
        [userB.accountId, soloSpace.json.space.id, randomBytes(32), randomBytes(32)],
      ),
      err => err.code === '42501',
    );

    const prevLoopback = process.env.MANFUND_TEST_LOOPBACK_TARGETS;
    process.env.MANFUND_TEST_LOOPBACK_TARGETS = '1';
    try {
      // Create enabled channel-scoped slash command targeting local loopback mock server
      const cmdRes = await callApi('/api/v1/community/commands/upsert', {
        method: 'POST',
        token: userA.token,
        body: {
          triggerWord: 'slatecheck',
          displayName: '/slatecheck',
          description: 'Run camera slate check',
          channelId: shared.channelId,
          targetUrl: `http://127.0.0.1:${loopbackPort}/slash-ok`,
          autoComplete: true,
          autoCompleteHint: '[scene]',
          enabled: true,
        },
      });
      assert.equal(cmdRes.status, 201);
      const cmdId = cmdRes.json.command.id;
      const hmacSecret = cmdRes.json.hmacSecret;
      assert.ok(hmacSecret && hmacSecret.length >= 16);

      // Execute enabled command as channel member (userB)
      const execOk = await callApi('/api/v1/community/commands/execute', {
        method: 'POST',
        token: userB.token,
        body: { commandId: cmdId, channelId: shared.channelId, commandText: '/slatecheck scene-4b' },
      });
      assert.equal(execOk.status, 200);
      assert.equal(execOk.json.ok, true);
      assert.equal(execOk.json.execution.responseType, 'in_channel');
      assert.equal(execOk.json.execution.responseText, 'Camera check passed [GREEN]');
      assert.equal(receivedSlashCalls.length, 1);

      const sigHeader = receivedSlashCalls[0].headers['x-manfund-signature-256'];
      assert.match(String(sigHeader), /^t=\d+,v1=[0-9a-f]{64}$/);
      assert.equal(
        verifyWebhookSignature(hmacSecret, sigHeader, receivedSlashCalls[0].body),
        true,
        'Slash command HMAC-SHA256 signature must verify with returned hmacSecret',
      );

      // Non-member (userC) cannot execute channel-scoped command -> 403
      const nonMemExec = await callApi('/api/v1/community/commands/execute', {
        method: 'POST',
        token: userC.token,
        body: { commandId: cmdId, channelId: shared.channelId, commandText: '/slatecheck intruder' },
      });
      assert.equal(nonMemExec.status, 403);

      // Execution log RLS: userC (neither caller nor owner) sees 0 rows; userB (caller) & userA (owner) see it
      const execRowsC = await asAccount(
        userC.accountId,
        'SELECT id FROM mf_community.slash_command_execution WHERE command_id = $1',
        [cmdId],
      );
      assert.equal(execRowsC.rowCount, 0);
      const execRowsB = await asAccount(
        userB.accountId,
        'SELECT id FROM mf_community.slash_command_execution WHERE command_id = $1',
        [cmdId],
      );
      assert.equal(execRowsB.rowCount, 1);

      // DNS-rebind attempt during execution -> blockedSsrf / 403
      const rebindCmd = await callApi('/api/v1/community/commands/upsert', {
        method: 'POST',
        token: userA.token,
        body: {
          triggerWord: 'rebindhook',
          targetUrl: 'https://rebind.example.invalid/hook',
          enabled: true,
        },
      });
      assert.equal(rebindCmd.status, 201);
      const [rebindStatus, rebindBody] = await postgresSpacesBots(db.authPool, {
        route: 'commands/execute',
        method: 'POST',
        token: userA.token,
        body: { commandId: rebindCmd.json.command.id, commandText: '/rebindhook test' },
        dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
      });
      assert.equal(rebindStatus, 403);
      assert.equal(rebindBody.blockedSsrf, true);

      // Disable command -> 403 COMMAND_DISABLED
      const disableCmd = await callApi('/api/v1/community/commands/upsert', {
        method: 'POST',
        token: userA.token,
        body: {
          id: cmdId,
          triggerWord: 'slatecheck',
          channelId: shared.channelId,
          targetUrl: `http://127.0.0.1:${loopbackPort}/slash-ok`,
          enabled: false,
        },
      });
      assert.equal(disableCmd.status, 200);
      const execDisabledOwner = await callApi('/api/v1/community/commands/execute', {
        method: 'POST',
        token: userA.token,
        body: { commandId: cmdId, channelId: shared.channelId, commandText: '/slatecheck after-disable' },
      });
      assert.equal(execDisabledOwner.status, 403);
      assert.equal(execDisabledOwner.json.error, 'COMMAND_DISABLED');

      const execDisabledMember = await callApi('/api/v1/community/commands/execute', {
        method: 'POST',
        token: userB.token,
        body: { commandId: cmdId, channelId: shared.channelId, commandText: '/slatecheck after-disable' },
      });
      assert.ok(execDisabledMember.status === 403 || execDisabledMember.status === 404);
    } finally {
      if (prevLoopback === undefined) delete process.env.MANFUND_TEST_LOOPBACK_TARGETS;
      else process.env.MANFUND_TEST_LOOPBACK_TARGETS = prevLoopback;
    }
  });

  // ── 4. OAuth2 PKCE (S256) Consent Lifecycle ─────────────────────────────────
  await t.test('4. OAuth2 PKCE (S256): reject isTrusted/non-loopback http, consent, verifier/redirect/secret checks, userinfo, replay & revoke', async () => {
    // secret_sha256 is NOT selectable by mf_auth
    await assert.rejects(
      () => asAccount(userA.accountId, 'SELECT secret_sha256 FROM mf_community.oauth_client_app LIMIT 1'),
      err => err.code === '42501',
    );

    // Reject isTrusted: true
    const trustedReject = await callApi('/api/v1/community/oauth/apps/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        displayName: 'Trusted Bypass Attempt',
        redirectUris: ['http://127.0.0.1:4321/cb'],
        scopes: ['read'],
        isTrusted: true,
      },
    });
    assert.equal(trustedReject.status, 400);

    // Reject non-loopback http:// redirect URI
    const httpReject = await callApi('/api/v1/community/oauth/apps/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        displayName: 'Insecure Redirect App',
        redirectUris: ['http://evil.example.invalid/cb'],
        scopes: ['read'],
      },
    });
    assert.equal(httpReject.status, 400);

    // Register valid PKCE app
    const redirectUri = 'http://127.0.0.1:4999/oauth/callback';
    const appRes = await callApi('/api/v1/community/oauth/apps/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        displayName: 'M9 Studio Companion',
        description: 'Local PKCE companion app',
        redirectUris: [redirectUri],
        scopes: ['read', 'write'],
      },
    });
    assert.equal(appRes.status, 201);
    const app = appRes.json.app;
    assert.equal(app.isTrusted, false);
    assert.equal(app.requirePkce, true);

    // User B loads consent/info
    const consentInfo = await callApi(`/api/v1/community/oauth/consent/info?clientId=${encodeURIComponent(app.clientId)}`, {
      token: userB.token,
    });
    assert.equal(consentInfo.status, 200);
    assert.equal(consentInfo.json.app.clientId, app.clientId);

    // Generate S256 PKCE verifier & challenge
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = computePkceS256Challenge(codeVerifier);

    // User B approves consent & issues code
    const authRes = await callApi('/api/v1/community/oauth/authorize', {
      method: 'POST',
      token: userB.token,
      body: {
        clientId: app.clientId,
        redirectUri,
        codeChallenge,
        codeChallengeMethod: 'S256',
        scopes: ['read'],
        state: 'm9-state-123',
      },
    });
    assert.equal(authRes.status, 201);
    const authCode = authRes.json.code;
    assert.ok(authCode);

    // Wrong codeVerifier -> 401
    const wrongVerifier = await callApi('/api/v1/community/oauth/token', {
      method: 'POST',
      body: {
        clientId: app.clientId,
        code: authCode,
        codeVerifier: randomBytes(32).toString('base64url'),
        redirectUri,
      },
    });
    assert.equal(wrongVerifier.status, 401);

    // Mismatched redirectUri -> 401
    const wrongRedirect = await callApi('/api/v1/community/oauth/token', {
      method: 'POST',
      body: {
        clientId: app.clientId,
        code: authCode,
        codeVerifier,
        redirectUri: 'http://127.0.0.1:4999/other-cb',
      },
    });
    assert.equal(wrongRedirect.status, 401);

    // Client-secret bypass rejected -> 401
    const secretBypass = await callApi('/api/v1/community/oauth/token', {
      method: 'POST',
      body: {
        clientId: app.clientId,
        code: authCode,
        clientSecret: 'forged-client-secret-bypass',
        redirectUri,
      },
    });
    assert.equal(secretBypass.status, 401);

    // Valid S256 exchange -> accessToken
    const tokenRes = await callApi('/api/v1/community/oauth/token', {
      method: 'POST',
      body: {
        clientId: app.clientId,
        code: authCode,
        codeVerifier,
        redirectUri,
      },
    });
    assert.equal(tokenRes.status, 200);
    const accessToken = tokenRes.json.accessToken;
    assert.ok(accessToken);
    assert.deepEqual(tokenRes.json.scopes, ['read']);

    // GET oauth/userinfo -> 200
    const userinfoOk = await callApi('/api/v1/community/oauth/userinfo', { token: accessToken });
    assert.equal(userinfoOk.status, 200);
    assert.equal(userinfoOk.json.accountId, userB.accountId);
    assert.equal(userinfoOk.json.handle, userB.handle);

    // Replay same code -> 401
    const replayRes = await callApi('/api/v1/community/oauth/token', {
      method: 'POST',
      body: {
        clientId: app.clientId,
        code: authCode,
        codeVerifier,
        redirectUri,
      },
    });
    assert.equal(replayRes.status, 401);

    // Revoke consent & tokens -> oauth/userinfo returns 401
    const revokeRes = await callApi('/api/v1/community/oauth/revoke', {
      method: 'POST',
      token: userB.token,
      body: { clientAppId: app.id },
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.json.ok, true);

    const userinfoRevoked = await callApi('/api/v1/community/oauth/userinfo', { token: accessToken });
    assert.equal(userinfoRevoked.status, 401);
  });

  // ── 5. Podcast Shows/Episodes & RSS Ingest Worker Deduplication ─────────────
  await t.test('5. Podcasts: ADR-012 non-monetized, SSRF guards, worker RSS ingest & guid/audio_url/title deduplication', async () => {
    // Reject monetizationEnabled: true -> 403 ADR_012_DISABLED
    const monetizeReject = await callApi('/api/v1/events/podcasts/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        slug: 'paid-podcast',
        title: 'Paid Podcast Attempt',
        feedUrl: `http://127.0.0.1:${loopbackPort}/rss-valid.xml`,
        monetizationEnabled: true,
      },
    });
    assert.equal(monetizeReject.status, 403);
    assert.equal(monetizeReject.json.error, 'ADR_012_DISABLED');

    // Reject private feedUrl SSRF -> 400 (SSRF_NON_PUBLIC_IP / PRIVATE_HOST_BLOCKED)
    for (const badFeed of ['https://169.254.169.254/feed.xml', 'https://10.0.0.1/feed.xml']) {
      const ssrfFeed = await callApi('/api/v1/events/podcasts/upsert', {
        method: 'POST',
        token: userA.token,
        body: { slug: 'ssrf-pod', title: 'SSRF Pod', feedUrl: badFeed },
      });
      assert.equal(ssrfFeed.status, 400, `Expected 400 for private feedUrl ${badFeed}`);
    }

    // Create valid show pointing to loopback RSS server
    const showCreate = await callApi('/api/v1/events/podcasts/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        slug: 'indie-craft-dispatch',
        title: 'Indie Craft Dispatch',
        feedUrl: `http://127.0.0.1:${loopbackPort}/rss-valid.xml`,
        published: true,
      },
    });
    assert.equal(showCreate.status, 201);
    const showId = showCreate.json.show.id;
    assert.equal(showCreate.json.show.monetizationEnabled, false);

    // Queue ingest & run worker
    const q1 = await callApi('/api/v1/events/podcasts/ingest', {
      method: 'POST',
      token: userA.token,
      body: { showId },
    });
    assert.equal(q1.status, 200);
    assert.equal(q1.json.status, 'QUEUED');

    const w1 = await processNextPodcastIngest(db.workerPool, { allowLoopbackHttp: true });
    assert.equal(w1.processed, true);
    assert.equal(w1.status, 'SUCCEEDED');
    assert.equal(w1.insertedCount, 2);

    const detail1 = await callApi(`/api/v1/events/podcasts/detail?showId=${showId}`);
    assert.equal(detail1.status, 200);
    assert.equal(detail1.json.episodes.length, 2);

    // Point show to deduplication test feed (colliding on guid, audio_url, and title) & re-run worker
    const showDupUpdate = await callApi('/api/v1/events/podcasts/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        id: showId,
        slug: 'indie-craft-dispatch',
        title: 'Indie Craft Dispatch',
        feedUrl: `http://127.0.0.1:${loopbackPort}/rss-dedup.xml`,
        published: true,
      },
    });
    assert.equal(showDupUpdate.status, 200);

    await callApi('/api/v1/events/podcasts/ingest', {
      method: 'POST',
      token: userA.token,
      body: { showId },
    });
    const w2 = await processNextPodcastIngest(db.workerPool, { allowLoopbackHttp: true });
    assert.equal(w2.processed, true);
    assert.equal(w2.status, 'SUCCEEDED');
    assert.equal(w2.insertedCount, 0);
    assert.equal(w2.deduplicatedCount, 3);

    const detail2 = await callApi(`/api/v1/events/podcasts/detail?showId=${showId}`);
    assert.equal(detail2.json.episodes.length, 2, 'Zero duplicate episodes allowed across guid, audio_url, and title collisions');

    // SSRF enclosure & redirect hop -> BLOCKED_SSRF
    const ssrfShow = await callApi('/api/v1/events/podcasts/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        slug: 'ssrf-enclosure-pod',
        title: 'SSRF Enclosure Pod',
        feedUrl: `http://127.0.0.1:${loopbackPort}/rss-ssrf-enclosure.xml`,
        published: false,
      },
    });
    assert.equal(ssrfShow.status, 201);
    await callApi('/api/v1/events/podcasts/ingest', {
      method: 'POST',
      token: userA.token,
      body: { showId: ssrfShow.json.show.id },
    });
    const wSsrfEnc = await processNextPodcastIngest(db.workerPool, { allowLoopbackHttp: true });
    assert.equal(wSsrfEnc.processed, true);
    assert.equal(wSsrfEnc.status, 'BLOCKED_SSRF');

    const ssrfRedirShow = await callApi('/api/v1/events/podcasts/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        slug: 'ssrf-redir-pod',
        title: 'SSRF Redirect Pod',
        feedUrl: `http://127.0.0.1:${loopbackPort}/rss-redirect-ssrf`,
        published: false,
      },
    });
    assert.equal(ssrfRedirShow.status, 201);
    await callApi('/api/v1/events/podcasts/ingest', {
      method: 'POST',
      token: userA.token,
      body: { showId: ssrfRedirShow.json.show.id },
    });
    const wSsrfRedir = await processNextPodcastIngest(db.workerPool, { allowLoopbackHttp: true });
    assert.equal(wSsrfRedir.processed, true);
    assert.equal(wSsrfRedir.status, 'BLOCKED_SSRF');
  });

  // ── 6. Multi-Session Events, .ics, Live-Now & MF-065 ────────────────────────
  await t.test('6. Multi-session events: hierarchy, ADR-012 & cycle guards, MF-065 stream_url privacy, .ics parent+child VEVENTs, LIVE_NOW', async () => {
    const now = Date.now();
    const evStart = new Date(now - 10 * 60_000).toISOString();
    const evEnd = new Date(now + 120 * 60_000).toISOString();
    const childStart = new Date(now - 5 * 60_000).toISOString();
    const childEnd = new Date(now + 55 * 60_000).toISOString();
    const streamUrl = 'https://stream.manfund.invalid/stage-live-4k';

    const evCreate = await callApi('/api/v1/events/create', {
      method: 'POST',
      token: userA.token,
      body: {
        title: 'M9 Indie Cinematography Summit',
        description: 'Multi-track craft workshop.',
        startsAt: evStart,
        endsAt: evEnd,
        capacity: 150,
        isOnline: true,
        publicArea: 'Online Stage',
        venuePrivate: 'Secret Green Room Pin 4412',
        meetingUrl: 'https://meet.google.com/abc-defg-hij',
      },
    });
    assert.equal(evCreate.status, 201);
    const eventId = evCreate.json.id;
    assert.equal(evCreate.json.liveState, 'LIVE_NOW');

    // Paid ticketing rejected -> 403
    const paidSessReject = await callApi('/api/v1/events/sessions/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        eventId,
        title: 'Paid VIP Session',
        startsAt: evStart,
        endsAt: evEnd,
        ticketPrice: 25,
      },
    });
    assert.equal(paidSessReject.status, 403);
    assert.equal(paidSessReject.json.error, 'PAID_TICKETING_DISABLED_ADR012');

    // Create parent & child event_session hierarchy
    const parentSess = await callApi('/api/v1/events/sessions/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        eventId,
        title: 'Main Camera Track',
        trackName: 'Camera & Lighting',
        speakerNames: ['Asha Rao'],
        speakerHandles: [userA.handle],
        streamUrl,
        roomOrArea: 'Stage A',
        startsAt: evStart,
        endsAt: evEnd,
        sortOrder: 1,
      },
    });
    assert.equal(parentSess.status, 201);
    const parentSessId = parentSess.json.session.id;

    const childSess = await callApi('/api/v1/events/sessions/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        eventId,
        parentSessionId: parentSessId,
        title: 'Anamorphic Focus Pulling',
        trackName: 'Camera & Lighting',
        speakerNames: ['Bravo Tech'],
        speakerHandles: [userB.handle],
        streamUrl,
        roomOrArea: 'Breakout B',
        startsAt: childStart,
        endsAt: childEnd,
        sortOrder: 2,
      },
    });
    assert.equal(childSess.status, 201);
    const childSessId = childSess.json.session.id;
    shared.eventSessionId = childSessId;

    // Reject hierarchy cycle (parentSess -> childSess -> parentSess) -> 409 SESSION_HIERARCHY_CYCLE
    const cycleReject = await callApi('/api/v1/events/sessions/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        id: parentSessId,
        eventId,
        parentSessionId: childSessId,
        title: 'Main Camera Track',
        startsAt: evStart,
        endsAt: evEnd,
      },
    });
    assert.equal(cycleReject.status, 409);
    assert.equal(cycleReject.json.error, 'SESSION_HIERARCHY_CYCLE');

    // MF-065: non-RSVP caller (userB) sees streamUrl = null and .ics omits streamUrl
    const detailNoRsvp = await callApi(`/api/v1/events/detail?eventId=${eventId}`, { token: userB.token });
    assert.equal(detailNoRsvp.status, 200);
    assert.equal(detailNoRsvp.json.event.liveState, 'LIVE_NOW');
    assert.equal(detailNoRsvp.json.event.meetingUrl, null);
    assert.equal(detailNoRsvp.json.sessions.every(s => s.streamUrl === null), true);

    const icsNoRsvp = await callApi(`/api/v1/events/ics?eventId=${eventId}`, { token: userB.token });
    assert.equal(icsNoRsvp.status, 200);
    assert.doesNotMatch(icsNoRsvp.json.ics, /stream\.manfund\.invalid/);
    assert.equal((icsNoRsvp.json.ics.match(/BEGIN:VEVENT/g) || []).length, 3);

    // Organizer sees streamUrl
    const detailOrg = await callApi(`/api/v1/events/detail?eventId=${eventId}`, { token: userA.token });
    assert.equal(detailOrg.status, 200);
    assert.equal(detailOrg.json.sessions.every(s => s.streamUrl === streamUrl), true);

    // User B RSVPs -> CONFIRMED -> streamUrl visible in detail and .ics (incl. parent + child VEVENTs)
    const rsvpB = await callApi('/api/v1/events/rsvp', {
      method: 'POST',
      token: userB.token,
      body: { eventId },
    });
    assert.equal(rsvpB.status, 200);
    assert.equal(rsvpB.json.status, 'CONFIRMED');

    const detailAfterRsvp = await callApi(`/api/v1/events/detail?eventId=${eventId}`, { token: userB.token });
    assert.equal(detailAfterRsvp.status, 200);
    assert.equal(detailAfterRsvp.json.sessions.every(s => s.streamUrl === streamUrl), true);
    assert.equal(detailAfterRsvp.json.sessionTree.length, 1);
    assert.equal(detailAfterRsvp.json.sessionTree[0].children.length, 1);

    const icsAfterRsvp = await callApi(`/api/v1/events/ics?eventId=${eventId}`, { token: userB.token });
    assert.equal(icsAfterRsvp.status, 200);
    assert.match(icsAfterRsvp.json.ics, /stream\.manfund\.invalid/);
    assert.match(icsAfterRsvp.json.ics, /Main Camera Track/);
    assert.match(icsAfterRsvp.json.ics, /Anamorphic Focus Pulling/);
    assert.equal((icsAfterRsvp.json.ics.match(/BEGIN:VEVENT/g) || []).length, 3);
  });

  // ── 7. Org Showcases & Owner-Only Lead Inbox ────────────────────────────────
  await t.test('7. Org showcases (draft & PRIVATE isolation) & owner-only lead inbox + consent + immutable fields', async () => {
    const pubOrgRes = await callApi('/api/v1/credits/orgs', {
      method: 'POST',
      token: userA.token,
      body: {
        orgType: 'COMPANY_STUDIO',
        displayName: 'Alpha Light Pictures',
        region: 'Mumbai',
        summary: 'Independent feature studio.',
        websiteUrl: 'https://alphalight.example.invalid',
        visibility: 'PUBLIC',
      },
    });
    assert.equal(pubOrgRes.status, 201);
    const pubOrgId = pubOrgRes.json.id;

    const privOrgRes = await callApi('/api/v1/credits/orgs', {
      method: 'POST',
      token: userA.token,
      body: {
        orgType: 'SPONSOR_VENDOR',
        displayName: 'Stealth Slate Studio',
        region: 'Bengaluru',
        summary: 'Private org.',
        visibility: 'PRIVATE',
      },
    });
    assert.equal(privOrgRes.status, 201);
    const privOrgId = privOrgRes.json.id;

    // Unpublished draft showcase on PUBLIC org + published showcase on PRIVATE org
    const draftShowcase = await callApi('/api/v1/credits/orgs/showcases/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        orgId: pubOrgId,
        slug: 'slate-2026',
        title: 'Alpha Light 2026 Slate',
        bodyMarkdown: '## Upcoming Slate\nLooking for sound mixers.',
        published: false,
      },
    });
    assert.equal(draftShowcase.status, 201);

    const privOrgShowcase = await callApi('/api/v1/credits/orgs/showcases/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        orgId: privOrgId,
        slug: 'stealth-deck',
        title: 'Stealth Deck',
        bodyMarkdown: 'Private org showcase.',
        published: true,
      },
    });
    assert.equal(privOrgShowcase.status, 201);

    // Non-owner gets 404 on unpublished draft showcase and PRIVATE org showcase
    const nonOwnerDraft = await callApi(`/api/v1/credits/orgs/showcases/detail?id=${draftShowcase.json.showcase.id}`, {
      token: userB.token,
    });
    assert.equal(nonOwnerDraft.status, 404);

    const nonOwnerPrivOrg = await callApi(`/api/v1/credits/orgs/showcases/detail?id=${privOrgShowcase.json.showcase.id}`, {
      token: userB.token,
    });
    assert.equal(nonOwnerPrivOrg.status, 404);

    // Publish PUBLIC org showcase
    const pubPublish = await callApi('/api/v1/credits/orgs/showcases/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        id: draftShowcase.json.showcase.id,
        orgId: pubOrgId,
        slug: 'slate-2026',
        title: 'Alpha Light 2026 Slate',
        bodyMarkdown: '## Upcoming Slate\nLooking for sound mixers.',
        published: true,
        leadFormEnabled: true,
      },
    });
    assert.equal(pubPublish.status, 200);
    const showcaseId = pubPublish.json.showcase.id;

    // Lead submit without contactConsent: true -> 400 CONSENT_REQUIRED
    const noConsent = await callApi('/api/v1/credits/orgs/leads/submit', {
      method: 'POST',
      token: userB.token,
      body: {
        orgId: pubOrgId,
        showcasePageId: showcaseId,
        message: 'Interested in collaborating on your upcoming slate.',
        contactConsent: false,
      },
    });
    assert.equal(noConsent.status, 400);
    assert.equal(noConsent.json.error, 'CONSENT_REQUIRED');

    // Submit valid lead from userB
    const leadSubmit = await callApi('/api/v1/credits/orgs/leads/submit', {
      method: 'POST',
      token: userB.token,
      body: {
        orgId: pubOrgId,
        showcasePageId: showcaseId,
        message: 'Production sound mixer available Q2 with full field kit.',
        contactConsent: true,
        preferredContact: 'IN_APP',
      },
    });
    assert.equal(leadSubmit.status, 201);
    const leadId = leadSubmit.json.lead.id;
    shared.orgId = pubOrgId;
    shared.leadId = leadId;

    // Submitter (userB) receives 403 on orgs/leads/inbox and orgs/leads/status
    const inboxB = await callApi(`/api/v1/credits/orgs/leads/inbox?orgId=${pubOrgId}`, { token: userB.token });
    assert.equal(inboxB.status, 403);

    const statusB = await callApi('/api/v1/credits/orgs/leads/status', {
      method: 'POST',
      token: userB.token,
      body: { orgId: pubOrgId, leadId, status: 'REVIEWED' },
    });
    assert.equal(statusB.status, 403);

    // Unrelated userC sees 0 rows via direct SQL RLS
    const sqlC = await asAccount(userC.accountId, 'SELECT id FROM mf_orgs.org_lead_submission');
    assert.equal(sqlC.rowCount, 0);

    // Org Owner (userA) reads inbox and updates status to REVIEWED
    const inboxA = await callApi(`/api/v1/credits/orgs/leads/inbox?orgId=${pubOrgId}`, { token: userA.token });
    assert.equal(inboxA.status, 200);
    assert.equal(inboxA.json.leads.length, 1);
    assert.equal(inboxA.json.leads[0].id, leadId);

    const statusA = await callApi('/api/v1/credits/orgs/leads/status', {
      method: 'POST',
      token: userA.token,
      body: { orgId: pubOrgId, leadId, status: 'REVIEWED' },
    });
    assert.equal(statusA.status, 200);
    assert.equal(statusA.json.lead.status, 'REVIEWED');

    // Org Owner CANNOT mutate immutable lead message (42501)
    await assert.rejects(
      () => asAccount(
        userA.accountId,
        'UPDATE mf_orgs.org_lead_submission SET message = $2 WHERE id = $1',
        [leadId, 'Tampered lead message'],
      ),
      err => err.code === '42501',
    );
  });

  // ── 8. MF-076 Scheduler & M9 PG LISTEN/NOTIFY ───────────────────────────────
  await t.test('8. MF-076 runScheduledCatalogIngest (SKIPPED_LICENSE_DISABLED + THROTTLED_HOURLY) & PG LISTEN/NOTIFY scoping', async () => {
    const forced = await runScheduledCatalogIngest(db.workerPool, { force: true });
    assert.equal(forced.status, 'SKIPPED_LICENSE_DISABLED');
    assert.ok(forced.sourcesChecked >= 1);

    // Verify all licensed_source_gate.enabled remain false and catalog_ingest_run recorded SKIPPED_LICENSE_DISABLED
    const gatesRes = await db.authPool.query('SELECT source_key, enabled FROM mf_events.licensed_source_gate');
    assert.ok(gatesRes.rowCount >= 1);
    assert.equal(gatesRes.rows.every(g => g.enabled === false), true);

    const runsRes = await callApi('/api/v1/events/catalog-ingest-runs');
    assert.equal(runsRes.status, 200);
    assert.ok(runsRes.json.runs.some(r => r.status === 'SKIPPED_LICENSE_DISABLED'));

    // Non-forced second call within 1 hour -> THROTTLED_HOURLY
    const throttled = await runScheduledCatalogIngest(db.workerPool);
    assert.equal(throttled.status, 'THROTTLED_HOURLY');
    assert.equal(throttled.sourcesChecked, 0);

    // PG LISTEN/NOTIFY verification: org_lead.created strictly scoped to org owner (userA)
    const leadNotify = await waitForNotify(
      n => n.table === 'mf_orgs.org_lead_submission' && n.id === shared.leadId && n.event === 'org_lead.created',
    );
    assert.ok(leadNotify, 'Expected org_lead.created NOTIFY');
    assert.deepEqual(leadNotify.recipientIds, [userA.accountId]);

    const hydratedLead = await db.workerPool.query(
      "SELECT mf_platform.hydrate_realtime_event('mf_orgs.org_lead_submission', $1::uuid) AS data",
      [shared.leadId],
    );
    assert.deepEqual(hydratedLead.rows[0].data.recipientIds, [userA.accountId]);
    assert.equal(hydratedLead.rows[0].data.message, undefined);

    // Private-subcommunity feed_post recipientIds excludes non-member userC
    const privPostNotify = await waitForNotify(
      n => n.table === 'mf_community.feed_post' && n.id === shared.privPostId,
    );
    assert.ok(privPostNotify, 'Expected private-subcommunity feed_post NOTIFY');
    assert.ok(Array.isArray(privPostNotify.recipientIds));
    assert.ok(privPostNotify.recipientIds.includes(userA.accountId));
    assert.equal(privPostNotify.recipientIds.includes(userC.accountId), false);

    const hydratedPrivPost = await db.workerPool.query(
      "SELECT mf_platform.hydrate_realtime_event('mf_community.feed_post', $1::uuid) AS data",
      [shared.privPostId],
    );
    assert.ok(Array.isArray(hydratedPrivPost.rows[0].data.recipientIds));
    assert.equal(hydratedPrivPost.rows[0].data.recipientIds.includes(userC.accountId), false);

    // event_session realtime hydration redacts streamUrl (MF-065)
    const hydratedSession = await db.workerPool.query(
      "SELECT mf_platform.hydrate_realtime_event('mf_events.event_session', $1::uuid) AS data",
      [shared.eventSessionId],
    );
    assert.equal(hydratedSession.rows[0].data.streamUrl, null);
  });
});
