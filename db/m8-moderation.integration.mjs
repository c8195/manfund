import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import { Client } from 'pg';
import { postgresDiscovery } from '../packages/community/postgres-discovery.mjs';
import { processNextEmailOutbox } from '../packages/hiring/email-outbox-worker.mjs';
import { processNextComplianceJob } from '../packages/moderation/compliance-worker.mjs';
import { parseCsv } from '../packages/moderation/csv-codec.mjs';
import { createWebhookKeyRing, verifyVapidJwt } from '../packages/moderation/moderation.mjs';
import { createModerationHttpHandler } from '../packages/moderation/moderation-http.mjs';
import { processNextWebPushDelivery } from '../packages/moderation/web-push-worker.mjs';
import { processNextWebhookDelivery } from '../packages/moderation/webhook-worker.mjs';
import { verifyWebhookSignature } from '../packages/platform/moderation-filters.mjs';
import { createSupersetHttpHandler } from '../packages/superset/superset-http.mjs';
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
  const sub = `m8-sub-${u.handle}`;
  const createdExpr = u.newAccount ? 'now()' : "now() - interval '30 days'";
  return `
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status, created_at)
    VALUES ('${u.accountId}', '${u.email}', now(), now(), true, 'ACTIVE', ${createdExpr});

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at)
    VALUES ('${ISSUER}', '${sub}', '${u.accountId}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at)
    VALUES ('${u.sessionId}', '${u.accountId}', 'dev-${u.handle}', 1, decode('${shaHex(u.token)}', 'hex'), '${ISSUER}', '${sub}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical)
    VALUES ('${u.accountId}', '${u.handle}');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio)
    VALUES ('${u.accountId}', '${u.stageName}', 'Synthetic M8 test account');

    ${u.mfa ? `
      INSERT INTO mf_identity.mfa_assertion (id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${u.sessionId}', '${u.accountId}', '${ISSUER}', '${sub}', '${AUDIENCE}', ARRAY['totp'], now(), now() + interval '5 minutes');
    ` : ''}

    ${u.gov ? `
      INSERT INTO mf_profile.admin_capability (account_id, capability, starts_at, expires_at)
      VALUES ('${u.accountId}', 'governance', now() - interval '1 minute', now() + interval '2 hours');
    ` : ''}
  `;
}

test('Milestone M8 PG19 integration: 0057 RLS/grants, CustomFilter v2 + NOTIFY, NotificationPolicy v2, labelers max-20, flags/warnings/appeals, domain blocks, compliance export, webhooks SSRF/HMAC, Web Push + RFC 8058 & Prometheus metrics', async t => {
  const db = await localPostgres(t, { auth: true });
  assert.equal(fixtureDb, 'manfund_synthetic');

  const userA = makeUser({ handle: 'm8_alpha', stageName: 'M8 Alpha', email: 'm8-alpha@example.invalid' });
  const userB = makeUser({ handle: 'm8_bravo', stageName: 'M8 Bravo', email: 'm8-bravo@example.invalid' });
  const userNew = makeUser({ handle: 'm8_newbie', stageName: 'M8 Newbie', email: 'm8-newbie@example.invalid', newAccount: true });
  const userErased = makeUser({ handle: 'm8_erased', stageName: 'M8 Erased', email: 'm8-erased@example.invalid' });
  const mod1 = makeUser({ handle: 'm8_mod1', stageName: 'M8 Mod 1', email: 'm8-mod1@example.invalid', mfa: true, gov: true });
  const mod2 = makeUser({ handle: 'm8_mod2', stageName: 'M8 Mod 2', email: 'm8-mod2@example.invalid', mfa: true, gov: true });

  const postRecentId = randomUUID();
  const postOldId = randomUUID();
  const replyPostId = randomUUID();
  const erasedPostId = randomUUID();
  const outboxOptionalId = `m8-opt-${randomUUID()}`;
  const outboxMandatoryId = `m8-mand-${randomUUID()}`;

  const migration0057 = readFileSync(resolve('db/migrations/0057_m8_moderation_notifications_compliance.sql'), 'utf8');

  // Verify idempotent 0057 replay and seed deterministic synthetic accounts & fixtures
  db.stop();
  db.sql(migration0057);
  db.sql(`
    BEGIN;
    ${[userA, userB, userNew, userErased, mod1, mod2].map(buildUserSeedSql).join('\n')}

    INSERT INTO mf_community.feed_post (id, author_id, post_kind, title, body, visibility, created_at)
    VALUES
      ('${postRecentId}', '${userA.accountId}', 'UPDATE', 'Recent Set Note', 'Recent camera bench test on Stage 2.', 'PUBLIC', now() - interval '2 days'),
      ('${postOldId}', '${userA.accountId}', 'UPDATE', 'Expired Retention Note', 'Very old production call sheet note.', 'PUBLIC', now() - interval '120 days'),
      ('${replyPostId}', '${userB.accountId}', 'UPDATE', '', 'Thread reply referencing Recent Set Note.', 'PUBLIC', now() - interval '1 day'),
      ('${erasedPostId}', '${userErased.accountId}', 'UPDATE', 'Erased User Post', 'Tombstoned author post must not appear in exports.', 'PUBLIC', now() - interval '1 day');

    UPDATE mf_community.feed_post SET root_post_id = '${postRecentId}', reply_to_post_id = '${postRecentId}' WHERE id = '${replyPostId}';

    INSERT INTO mf_governance.deletion_tombstone (subject_type, subject_id, reason)
    VALUES ('ACCOUNT', '${userErased.accountId}', 'Synthetic GDPR erasure tombstone');

    INSERT INTO mf_platform.outbox_event (event_id, event_type, payload, status)
    VALUES
      ('${outboxOptionalId}', 'INQUIRY_MESSAGE', jsonb_build_object('recipientId', '${userA.accountId}', 'subject', 'New studio inquiry', 'summary', 'Check your inquiry thread'), 'PENDING'),
      ('${outboxMandatoryId}', 'VAULT_SECURITY', jsonb_build_object('recipientId', '${userA.accountId}', 'subject', 'Security notice', 'summary', 'Vault key rotated'), 'PENDING');
    COMMIT;
  `);
  db.start();

  // PG LISTEN on mf_realtime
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

  // In-process HTTP server exposing M8 moderation, /metrics, and superset /metrics
  const modHandler = createModerationHttpHandler({ authPool: db.authPool });
  const supHandler = createSupersetHttpHandler({ authPool: db.authPool });
  const apiSrv = createHttpServer((req, res) => {
    const u = req.url || '/';
    if (u === '/metrics' || u.startsWith('/metrics?') || u.startsWith('/api/v1/moderation/')) {
      return modHandler(req, res);
    }
    if (u.startsWith('/api/v1/superset/')) {
      return supHandler(req, res);
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => apiSrv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => apiSrv.close(r)));
  const apiBase = `http://127.0.0.1:${apiSrv.address().port}`;

  // Mock loopback HTTP receiver for outbound webhooks & Web Push deliveries
  const mockReceivedHooks = [];
  const mockReceivedPushes = [];
  const mockTargetSrv = createHttpServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks).toString('utf8');
    if (req.url === '/hook') {
      mockReceivedHooks.push({ headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    if (req.url === '/push') {
      mockReceivedPushes.push({ headers: req.headers, body });
      res.writeHead(201);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => mockTargetSrv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => mockTargetSrv.close(r)));
  const targetPort = mockTargetSrv.address().port;

  const callApi = async (path, { method = 'GET', token, body, rawBody, contentType } = {}) => {
    const headers = {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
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

  // ── 1. FORCE RLS & mf_auth vs mf_processor Boundaries ───────────────────────
  await t.test('0057 FORCE RLS, domain_block.private_comment exclusion, and mf_processor-only RPC guards', async () => {
    const rlsRes = await db.authPool.query(
      `SELECT n.nspname || '.' || c.relname AS tbl, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_catalog.pg_class c
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE (n.nspname = 'mf_governance' AND c.relname IN (
                'labeler_catalog', 'labeler_subscription', 'custom_filter', 'custom_filter_keyword',
                'custom_filter_status', 'content_flag', 'account_warning', 'domain_block',
                'data_retention_policy', 'compliance_export_job'
             ))
          OR (n.nspname = 'mf_hiring' AND c.relname IN (
                'notification_policy', 'notification_request', 'email_unsubscribe_token',
                'web_push_subscription', 'web_push_delivery'
             ))
          OR (n.nspname = 'mf_platform' AND c.relname IN ('outbound_webhook', 'outbound_webhook_delivery'))
       ORDER BY 1`,
    );
    assert.equal(rlsRes.rowCount, 17);
    for (const row of rlsRes.rows) {
      assert.equal(row.relrowsecurity, true, `${row.tbl} must enable RLS`);
      assert.equal(row.relforcerowsecurity, true, `${row.tbl} must FORCE RLS`);
    }

    // mf_auth cannot SELECT private_comment from domain_block (42501)
    await assert.rejects(
      () => asAccount(userA.accountId, 'SELECT private_comment FROM mf_governance.domain_block LIMIT 1'),
      err => err.code === '42501',
    );
    // Safe columns on domain_block ARE selectable by mf_auth
    await asAccount(userA.accountId, 'SELECT domain, severity, public_comment FROM mf_governance.domain_block LIMIT 1');

    // mf_auth cannot directly INSERT/UPDATE account_warning (42501)
    await assert.rejects(
      () => asAccount(
        userA.accountId,
        `INSERT INTO mf_governance.account_warning (account_id, issuer_id, severity, reason)
         VALUES ($1, $2, 'LIMITED', 'forged direct insert')`,
        [userB.accountId, userA.accountId],
      ),
      err => err.code === '42501',
    );

    // mf_processor-only functions fail with 42501 when called by mf_auth
    for (const [sqlText, params] of [
      ['SELECT mf_governance.collect_compliance_export_data($1::uuid)', [randomUUID()]],
      ['SELECT mf_governance.claim_next_compliance_job()', []],
      ['SELECT mf_hiring.claim_next_web_push()', []],
      ['SELECT mf_platform.claim_next_webhook_delivery()', []],
      ['SELECT mf_hiring.issue_email_unsubscribe_token($1::uuid, $2::text, $3::bytea)', [userA.accountId, 'INQUIRY_MESSAGE', randomBytes(32)]],
    ]) {
      await assert.rejects(
        () => asAccount(userA.accountId, sqlText, params),
        err => err.code === '42501',
      );
    }
  });

  // ── 2. CustomFilter v2 + PG NOTIFY + build_realtime_subscriber_state ────────
  await t.test('CustomFilter v2 CRUD (title, keywords, statusIds, 5 contexts, expiry) + live filters_changed NOTIFY + subscriber state', async () => {
    const startNotifyIdx = notifies.length;
    const upsertRes = await callApi('/api/v1/moderation/filters/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        title: 'Spoiler & C++ Guard',
        action: 'blur',
        contexts: ['home', 'notifications', 'public', 'thread', 'account'],
        expiresInSeconds: 3600,
        keywords: [
          { keyword: 'c++', wholeWord: true },
          { keyword: '[leak]', wholeWord: false },
        ],
        statusIds: [postRecentId],
      },
    });
    assert.equal(upsertRes.status, 201);
    const fId = upsertRes.json.filter.id;
    assert.equal(upsertRes.json.filter.title, 'Spoiler & C++ Guard');
    assert.equal(upsertRes.json.filter.action, 'blur');
    assert.equal(upsertRes.json.filter.keywords.length, 2);
    assert.deepEqual(upsertRes.json.filter.statusIds, [postRecentId]);

    // Expired filter also saved, must be excluded from build_realtime_subscriber_state
    const expRes = await callApi('/api/v1/moderation/filters/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        title: 'Already Expired Filter',
        action: 'hide',
        contexts: ['public'],
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
        keywords: [{ keyword: 'oldterm', wholeWord: true }],
      },
    });
    assert.equal(expRes.status, 201);
    const expId = expRes.json.filter.id;

    // Live PG NOTIFY filters_changed emitted for custom_filter & custom_filter_keyword & custom_filter_status
    const fcNotify = await waitForNotify(
      n => notifies.indexOf(n) >= startNotifyIdx && n.category === 'filters_changed' && n.id === fId,
    );
    assert.ok(fcNotify, 'Expected filters_changed NOTIFY');
    assert.equal(fcNotify.event, 'filters_changed');

    const kwNotify = await waitForNotify(
      n => notifies.indexOf(n) >= startNotifyIdx && n.table === 'mf_governance.custom_filter_keyword' && n.id === fId,
    );
    assert.ok(kwNotify, 'Expected filters_changed NOTIFY on custom_filter_keyword');

    const stNotify = await waitForNotify(
      n => notifies.indexOf(n) >= startNotifyIdx && n.table === 'mf_governance.custom_filter_status' && n.id === fId,
    );
    assert.ok(stNotify, 'Expected filters_changed NOTIFY on custom_filter_status');

    // refresh_realtime_subscriber_state (wraps build_realtime_subscriber_state) includes v2 title/keywords/statusIds and excludes expired filter
    const { rows: [subRow] } = await db.workerPool.query(
      'SELECT mf_identity.refresh_realtime_subscriber_state($1::uuid) AS state',
      [userA.sessionId],
    );
    const customFilters = subRow.state.customFilters;
    const active = customFilters.find(f => f.id === fId);
    assert.ok(active, 'Active filter missing from build_realtime_subscriber_state');
    assert.equal(active.title, 'Spoiler & C++ Guard');
    assert.equal(active.keywords.length, 2);
    assert.deepEqual(active.statusIds, [postRecentId]);
    assert.equal(customFilters.some(f => f.id === expId), false, 'Expired filter must not appear in subscriber state');

    const listRes = await callApi('/api/v1/moderation/filters', { token: userA.token });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.json.filters.some(f => f.id === fId));

    const delRes = await callApi('/api/v1/moderation/filters/delete', {
      method: 'POST',
      token: userA.token,
      body: { filterId: expId },
    });
    assert.equal(delRes.status, 200);
  });

  // ── 3. Labeler Subscription Max-20 + Concurrent Insert Race Check ───────────
  await t.test('labeler_subscription max-20 enforcement including concurrent insert race check', async () => {
    const catRes = await callApi('/api/v1/moderation/labelers', { token: userA.token });
    assert.equal(catRes.status, 200);
    assert.ok(catRes.json.catalog.length >= 4);

    // Subscribe to 19 labelers for userA
    for (let i = 0; i < 19; i += 1) {
      const subRes = await callApi('/api/v1/moderation/labelers/subscribe', {
        method: 'POST',
        token: userA.token,
        body: {
          labelerId: `99000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
          labelerName: `Synthetic Labeler ${i + 1}`,
        },
      });
      assert.equal(subRes.status, 201);
    }

    // Concurrent race at 19/20: two parallel mf_auth INSERTs for 20th slot -> exactly 1 succeeds, 1 fails MAX_LABELERS_EXCEEDED
    const c1 = await db.authPool.connect();
    const c2 = await db.authPool.connect();
    const insertOne = async (client, idx) => {
      try {
        await client.query('BEGIN');
        await client.query(`SELECT pg_catalog.set_config('manfund.account_id', $1, true)`, [userA.accountId]);
        await client.query(
          `INSERT INTO mf_governance.labeler_subscription (account_id, labeler_id, labeler_name)
           VALUES ($1, $2, $3)`,
          [userA.accountId, `99000000-0000-4000-8000-${String(idx).padStart(12, '0')}`, `Race Labeler ${idx}`],
        );
        await client.query('COMMIT');
        return { ok: true };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        return { ok: false, code: err.code, message: err.message };
      } finally {
        client.release();
      }
    };

    const [r20a, r20b] = await Promise.all([insertOne(c1, 20), insertOne(c2, 21)]);
    const successes = [r20a, r20b].filter(r => r.ok);
    const failures = [r20a, r20b].filter(r => !r.ok);
    assert.equal(successes.length, 1, `Expected 1 winner in max-20 race, got ${JSON.stringify([r20a, r20b])}`);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].code, '23514');
    assert.match(failures[0].message, /MAX_LABELERS_EXCEEDED/);

    // API 21st subscribe also fails cleanly with 400 MAX_LABELERS_EXCEEDED
    const api21 = await callApi('/api/v1/moderation/labelers/subscribe', {
      method: 'POST',
      token: userA.token,
      body: { slug: 'spoilers-guard' },
    });
    assert.equal(api21.status, 400);
    assert.equal(api21.json.error, 'MAX_LABELERS_EXCEEDED');

    const afterList = await callApi('/api/v1/moderation/labelers', { token: userA.token });
    assert.equal(afterList.json.count, 20);
  });

  // ── 4. Mod List (@handle) & Thread Mute ─────────────────────────────────────
  await t.test('mod_list (@handle lookup) and thread_mute toggle reflect in build_realtime_subscriber_state', async () => {
    const mlRes = await callApi('/api/v1/moderation/mod-lists/upsert', {
      method: 'POST',
      token: userA.token,
      body: {
        title: 'Muted Crew List',
        purpose: 'mute',
        memberHandles: [`@${userNew.handle}`],
      },
    });
    assert.equal(mlRes.status, 201);
    assert.deepEqual(mlRes.json.list.memberAccountIds, [userNew.accountId]);
    const modListId = mlRes.json.list.id;

    const tmRes = await callApi('/api/v1/moderation/thread-mutes/toggle', {
      method: 'POST',
      token: userA.token,
      body: { postId: replyPostId },
    });
    assert.equal(tmRes.status, 200);
    assert.equal(tmRes.json.muted, true);
    assert.equal(tmRes.json.rootPostId, postRecentId);

    const { rows: [subRow] } = await db.workerPool.query(
      'SELECT mf_identity.refresh_realtime_subscriber_state($1::uuid) AS state',
      [userA.sessionId],
    );
    assert.ok(subRow.state.mutedIds.includes(userNew.accountId));
    assert.ok(subRow.state.mutedThreads.includes(postRecentId));

    // Delete mod list so userNew isn't muted during NotificationPolicy v2 tests below
    const delMl = await callApi('/api/v1/moderation/mod-lists/delete', {
      method: 'POST',
      token: userA.token,
      body: { listId: modListId },
    });
    assert.equal(delMl.status, 200);
  });

  // ── 5. NotificationPolicy v2 (6 axes, precedence, requests, blocks, spoofing, mandatory) ──
  await t.test('NotificationPolicy v2: 6 axes, drop > filter > accept, safety_block suppression, request accept/dismiss, spoofing 403, mandatory bypass', async () => {
    // Configure userA's policy:
    // notFollowing=accept, notFollowers=accept, newAccounts=filter, privateMentions=filter, limitedAccounts=filter, bots=drop
    const setPol = await callApi('/api/v1/moderation/notifications/policy', {
      method: 'POST',
      token: userA.token,
      body: {
        forNotFollowing: 'accept',
        forNotFollowers: 'accept',
        forNewAccounts: 'filter',
        forPrivateMentions: 'filter',
        forLimitedAccounts: 'filter',
        forBots: 'drop',
      },
    });
    assert.equal(setPol.status, 200);
    assert.equal(setPol.json.policy.forNewAccounts, 'filter');
    assert.equal(setPol.json.policy.forBots, 'drop');

    // Precedence check: userNew triggers newAccounts ('filter') AND isBot=true ('drop') -> drop wins!
    const dropBot = await callApi('/api/v1/moderation/notifications/deliver', {
      method: 'POST',
      token: userNew.token,
      body: {
        recipientId: userA.accountId,
        eventType: 'SOCIAL_MENTION',
        sourceKind: 'SOCIAL',
        title: 'Bot mention should drop',
        summary: 'Drop precedence check',
        isBot: true,
      },
    });
    assert.equal(dropBot.status, 201);
    assert.equal(dropBot.json.route, 'drop');
    assert.equal(dropBot.json.delivered, false);

    // userNew (newAccount=filter, not bot) -> buffered into notification_request
    const req1 = await callApi('/api/v1/moderation/notifications/deliver', {
      method: 'POST',
      token: userNew.token,
      body: {
        recipientId: userA.accountId,
        eventType: 'SOCIAL_MENTION',
        sourceKind: 'SOCIAL',
        title: 'Hello from new account',
        summary: 'First buffered notification',
        resourceRef: '/community',
      },
    });
    assert.equal(req1.status, 201);
    assert.equal(req1.json.route, 'requests');
    assert.ok(req1.json.requestId);

    const listReqs = await callApi('/api/v1/moderation/notifications/requests', { token: userA.token });
    assert.equal(listReqs.status, 200);
    assert.equal(listReqs.json.requests.length, 1);
    const reqId = listReqs.json.requests[0].id;

    // Accept flushes into notification_inbox
    const acceptRes = await callApi('/api/v1/moderation/notifications/requests/accept', {
      method: 'POST',
      token: userA.token,
      body: { requestId: reqId },
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.json.status, 'ACCEPTED');
    assert.equal(acceptRes.json.flushedCount, 1);

    const inboxAfterAccept = await callApi('/api/v1/moderation/notifications/inbox', { token: userA.token });
    assert.ok(inboxAfterAccept.json.notifications.some(n => n.title === 'Hello from new account'));

    // Private mention from userB -> notification_request -> Dismiss
    const req2 = await callApi('/api/v1/moderation/notifications/deliver', {
      method: 'POST',
      token: userB.token,
      body: {
        recipientId: userA.accountId,
        eventType: 'SOCIAL_MENTION',
        sourceKind: 'SOCIAL',
        title: 'Private mention to dismiss',
        isPrivateMention: true,
      },
    });
    assert.equal(req2.status, 201);
    assert.equal(req2.json.route, 'requests');

    const dismissRes = await callApi('/api/v1/moderation/notifications/requests/dismiss', {
      method: 'POST',
      token: userA.token,
      body: { requestId: req2.json.requestId },
    });
    assert.equal(dismissRes.status, 200);
    assert.equal(dismissRes.json.status, 'DISMISSED');

    // Actor spoofing & unauthorized mandatory event rejected (403 / 42501)
    const spoofActor = await callApi('/api/v1/moderation/notifications/deliver', {
      method: 'POST',
      token: userB.token,
      body: {
        recipientId: userA.accountId,
        actorId: userNew.accountId,
        eventType: 'SOCIAL_MENTION',
        sourceKind: 'SOCIAL',
        title: 'Spoofed actor',
      },
    });
    assert.equal(spoofActor.status, 403);

    const spoofMand = await callApi('/api/v1/moderation/notifications/deliver', {
      method: 'POST',
      token: userB.token,
      body: {
        recipientId: userA.accountId,
        eventType: 'VAULT_SECURITY',
        sourceKind: 'SYSTEM',
        title: 'Unauthorized security alert',
      },
    });
    assert.equal(spoofMand.status, 403);

    // safety_block suppresses non-mandatory notifications, but mandatory VAULT_SECURITY still delivers
    await asAccount(
      userA.accountId,
      'INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [userA.accountId, userB.accountId],
    );
    const blockedSocial = await callApi('/api/v1/moderation/notifications/deliver', {
      method: 'POST',
      token: userB.token,
      body: {
        recipientId: userA.accountId,
        eventType: 'SOCIAL_REPLY',
        sourceKind: 'SOCIAL',
        title: 'Blocked reply should drop',
      },
    });
    assert.equal(blockedSocial.status, 201);
    assert.equal(blockedSocial.json.route, 'drop');
    assert.equal(blockedSocial.json.reason, 'BLOCKED_OR_MUTED');

    // Mandatory VAULT_SECURITY sent by governance operator bypasses policy & safety_block
    const mandOk = await callApi('/api/v1/moderation/notifications/deliver', {
      method: 'POST',
      token: mod1.token,
      body: {
        recipientId: userA.accountId,
        eventType: 'VAULT_SECURITY',
        sourceKind: 'SYSTEM',
        title: 'Mandatory Vault Key Audit',
        summary: 'Always delivered.',
      },
    });
    assert.equal(mandOk.status, 201);
    assert.equal(mandOk.json.route, 'inbox');
    assert.equal(mandOk.json.delivered, true);
  });

  // ── 6. Content Flag + Classifier + Reversible Account Warning + Independent Appeal + OG Avatar Fix ──
  await t.test('content_flag + local-classifier + reversible account_warning + self-appeal rejected + independent appeal OVERRULED + is_avatar_hidden_for_og restored', async () => {
    const flagRes = await callApi('/api/v1/moderation/flags/create', {
      method: 'POST',
      token: userA.token,
      body: {
        targetType: 'POST',
        targetId: replyPostId,
        reason: 'SPAM',
        comment: 'Buy cheap SEO backlinks and crypto airdrop guaranteed profit',
      },
    });
    assert.equal(flagRes.status, 201);
    const flagId = flagRes.json.flag.id;
    assert.equal(flagRes.json.flag.classifierLabel, 'clear_and_obvious_spam');
    assert.equal(flagRes.json.classification.reversible, true);

    // Non-gov cannot decide flag or issue warning -> 403
    assert.equal((await callApi('/api/v1/moderation/flags/decide', {
      method: 'POST',
      token: userA.token,
      body: { flagId, decision: 'RETAINED' },
    })).status, 403);
    assert.equal((await callApi('/api/v1/moderation/warnings/issue', {
      method: 'POST',
      token: userA.token,
      body: { handle: userB.handle, severity: 'LIMITED', reason: 'Unauthorized warning attempt' },
    })).status, 403);

    // mod1 decides flag & issues reversible LIMITED warning against userB
    const decideFlag = await callApi('/api/v1/moderation/flags/decide', {
      method: 'POST',
      token: mod1.token,
      body: { flagId, decision: 'RETAINED', note: 'Warning issued to author instead of deleting thread' },
    });
    assert.equal(decideFlag.status, 200);
    assert.equal(decideFlag.json.flag.status, 'RETAINED');

    const warnRes = await callApi('/api/v1/moderation/warnings/issue', {
      method: 'POST',
      token: mod1.token,
      body: {
        handle: userB.handle,
        severity: 'LIMITED',
        reason: 'Repeated spam link promotion in community thread.',
        flagId,
        classifierLabel: flagRes.json.flag.classifierLabel,
        classifierScore: flagRes.json.flag.classifierScore,
      },
    });
    assert.equal(warnRes.status, 201);
    const warningId = warnRes.json.warning.id;
    assert.equal(warnRes.json.warning.reversible, true);
    assert.equal(warnRes.json.warning.status, 'ACTIVE');

    // userB receives mandatory ACCOUNT_WARNING notification & OG avatar is hidden
    const bInbox = await callApi('/api/v1/moderation/notifications/inbox', { token: userB.token });
    assert.ok(bInbox.json.notifications.some(n => n.eventType === 'ACCOUNT_WARNING'));

    const ogHidden = await asAccount(userA.accountId, 'SELECT mf_governance.is_avatar_hidden_for_og($1::uuid, NULL) AS h', [userB.accountId]);
    assert.equal(ogHidden.rows[0].h, true);

    // userB appeals warning
    const appealRes = await callApi('/api/v1/moderation/warnings/appeal', {
      method: 'POST',
      token: userB.token,
      body: { warningId, reason: 'That post quoted a spam sample for discussion, not promotion.' },
    });
    assert.equal(appealRes.status, 200);
    assert.equal(appealRes.json.warning.status, 'APPEALED');

    // Self-appeal-review by issuer mod1 MUST be rejected (403 APPEAL_REQUIRES_INDEPENDENT_REVIEWER)
    const selfReview = await callApi('/api/v1/moderation/warnings/appeal/decide', {
      method: 'POST',
      token: mod1.token,
      body: { warningId, decision: 'UPHELD', note: 'Issuer attempting self-review' },
    });
    assert.equal(selfReview.status, 403);
    assert.equal(selfReview.json.error, 'APPEAL_REQUIRES_INDEPENDENT_REVIEWER');

    // Independent second Gov+MFA operator mod2 reverses warning -> OVERRULED
    const revRes = await callApi('/api/v1/moderation/warnings/appeal/decide', {
      method: 'POST',
      token: mod2.token,
      body: { warningId, decision: 'REVERSED', note: 'Confirmed benign quote context; overruled.' },
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.json.warning.status, 'OVERRULED');
    assert.equal(revRes.json.warning.appeal_decision, 'REVERSED');

    // OG avatar un-hidden after OVERRULED!
    const ogRestored = await asAccount(userA.accountId, 'SELECT mf_governance.is_avatar_hidden_for_og($1::uuid, NULL) AS h', [userB.accountId]);
    assert.equal(ogRestored.rows[0].h, false);
  });

  // ── 7. Domain Blocks (Gov+MFA) + Formula-Safe CSV Export/Import ─────────────
  await t.test('domain_block (Gov+MFA gated, private_comment protected) + formula-safe CSV export/import', async () => {
    // Non-gov cannot upsert domain block
    assert.equal((await callApi('/api/v1/moderation/domain-blocks/upsert', {
      method: 'POST',
      token: userA.token,
      body: { domain: 'spamfarm.example.invalid', severity: 'suspend', reason: 'Spam' },
    })).status, 403);

    // Gov+MFA upserts obfuscated block with privateComment + formula-like reason
    const upBlock = await callApi('/api/v1/moderation/domain-blocks/upsert', {
      method: 'POST',
      token: mod1.token,
      body: {
        domain: 'spamfarm.example.invalid',
        severity: 'suspend',
        reason: '=cmd|calc',
        rejectMedia: true,
        obfuscate: true,
        publicComment: 'Suspended for automated spam.',
        privateComment: 'CONFIDENTIAL_MOD_NOTE_123',
      },
    });
    assert.equal(upBlock.status, 200);

    // Regular user sees obfuscated domain and NO privateComment
    const userBlocks = await callApi('/api/v1/moderation/domain-blocks', { token: userA.token });
    assert.equal(userBlocks.status, 200);
    assert.equal(userBlocks.json.isGovernanceView, false);
    const uEntry = userBlocks.json.blocks.find(b => b.publicComment === 'Suspended for automated spam.');
    assert.ok(uEntry);
    assert.ok(uEntry.domain.includes('*'));
    assert.equal(uEntry.privateComment, undefined);

    // Gov+MFA sees raw domain & privateComment
    const adminBlocks = await callApi('/api/v1/moderation/domain-blocks', { token: mod1.token });
    assert.equal(adminBlocks.status, 200);
    assert.equal(adminBlocks.json.isGovernanceView, true);
    const aEntry = adminBlocks.json.blocks.find(b => b.domain === 'spamfarm.example.invalid');
    assert.equal(aEntry.privateComment, 'CONFIDENTIAL_MOD_NOTE_123');

    // CSV export neutralizes =cmd|calc
    const csvExp = await callApi('/api/v1/moderation/domain-blocks/export.csv', { token: mod1.token });
    assert.equal(csvExp.status, 200);
    const parsedExp = parseCsv(csvExp.text);
    const expRow = parsedExp.rows.find(r => r.domain === 'spamfarm.example.invalid');
    assert.equal(expRow.reason, "'=cmd|calc");

    // CSV import creates additional domain block
    const csvImp = await callApi('/api/v1/moderation/domain-blocks/import.csv', {
      method: 'POST',
      token: mod1.token,
      rawBody: 'domain,severity,reason,reject_media,reject_reports,obfuscate,public_comment,private_comment\r\nnoisy-relay.example.invalid,silence,Bulk import silence,false,true,false,Silenced,Internal\r\n',
      contentType: 'text/csv',
    });
    assert.equal(csvImp.status, 200);
    assert.equal(csvImp.json.importedCount, 1);
    assert.deepEqual(csvImp.json.domains, ['noisy-relay.example.invalid']);
  });

  // ── 8. Data Retention & Compliance Export Job Worker End-to-End ────────────
  await t.test('compliance_export_job worker end-to-end (retention cutoff + deletion_tombstone + CSV/JSON download)', async () => {
    // Set global retention policy to 30 days (excludes 120-day-old postOldId)
    const retRes = await callApi('/api/v1/moderation/retention/upsert', {
      method: 'POST',
      token: mod1.token,
      body: { scopeType: 'global', displayName: '30-Day Synthetic Retention', retentionDays: 30, enabled: true },
    });
    assert.equal(retRes.status, 200);

    // User A queues account_archive CSV job
    const jobA = await callApi('/api/v1/moderation/compliance/jobs/create', {
      method: 'POST',
      token: userA.token,
      body: { scope: 'account_archive', format: 'csv' },
    });
    assert.equal(jobA.status, 201);
    const jobAId = jobA.json.job.id;

    // Gov+MFA queues moderation_report JSON job
    const jobMod = await callApi('/api/v1/moderation/compliance/jobs/create', {
      method: 'POST',
      token: mod1.token,
      body: { scope: 'moderation_report', format: 'json' },
    });
    assert.equal(jobMod.status, 201);
    const jobModId = jobMod.json.job.id;

    // Worker processes both jobs
    const w1 = await processNextComplianceJob(db.workerPool);
    assert.equal(w1.processed, true);
    assert.equal(w1.status, 'READY');
    assert.equal(w1.jobId, jobAId);

    const w2 = await processNextComplianceJob(db.workerPool);
    assert.equal(w2.processed, true);
    assert.equal(w2.status, 'READY');
    assert.equal(w2.jobId, jobModId);

    // Download CSV archive for userA: includes Recent Set Note, excludes 120-day Expired Retention Note & tombstoned userErased
    const dlA = await callApi(`/api/v1/moderation/compliance/jobs/download?jobId=${jobAId}`, { token: userA.token });
    assert.equal(dlA.status, 200);
    assert.match(dlA.text, /Recent Set Note/);
    assert.doesNotMatch(dlA.text, /Expired Retention Note/);
    assert.doesNotMatch(dlA.text, /Erased User Post/);
    assert.equal(dlA.headers.get('x-artifact-sha256'), shaHex(Buffer.from(dlA.text, 'utf8')));

    // Download JSON moderation report for mod1
    const dlMod = await callApi(`/api/v1/moderation/compliance/jobs/download?jobId=${jobModId}`, { token: mod1.token });
    assert.equal(dlMod.status, 200);
    const parsedMod = JSON.parse(dlMod.text);
    assert.equal(parsedMod.retentionDaysApplied, 30);
    assert.ok(parsedMod.rowCount >= 1);

    // User B cannot download User A's compliance export (RLS hides row -> 404)
    const crossDl = await callApi(`/api/v1/moderation/compliance/jobs/download?jobId=${jobAId}`, { token: userB.token });
    assert.equal(crossDl.status, 404);
  });

  // ── 9. Outbound Webhook + KeyRing + HMAC + SSRF Blocked ─────────────────────
  await t.test('outbound_webhook + webhook-worker HMAC verification & SSRF BLOCKED_SSRF', async () => {
    const prevLoopback = process.env.MANFUND_TEST_LOOPBACK_TARGETS;
    process.env.MANFUND_TEST_LOOPBACK_TARGETS = '1';
    try {
      const hookSecret = 'whsec_m8_integration_secret_1234567890';
      const createHook = await callApi('/api/v1/moderation/webhooks/upsert', {
        method: 'POST',
        token: userA.token,
        body: {
          name: 'Loopback Moderation Sink',
          targetUrl: `http://127.0.0.1:${targetPort}/hook`,
          eventTypes: ['content_flag.decided', 'moderation.test'],
          secret: hookSecret,
          enabled: true,
        },
      });
      assert.equal(createHook.status, 201);
      const hookId = createHook.json.webhook.id;

      // Verify AES-GCM envelope encrypted via createWebhookKeyRing with exact AAD
      const { rows: [dbHook] } = await asAccount(
        userA.accountId,
        'SELECT secret_envelope FROM mf_platform.outbound_webhook WHERE id = $1',
        [hookId],
      );
      const decrypted = createWebhookKeyRing().decrypt(dbHook.secret_envelope, `${hookId}:${userA.accountId}`);
      assert.equal(decrypted, hookSecret);

      const testQueue = await callApi('/api/v1/moderation/webhooks/test', {
        method: 'POST',
        token: userA.token,
        body: { webhookId: hookId, eventType: 'moderation.test', payload: { synthetic: true, seq: 1 } },
      });
      assert.equal(testQueue.status, 201);

      const delivered = await processNextWebhookDelivery(db.workerPool, {
        testLoopbackTransport: { allowLoopback: true, allowHttp: true },
      });
      assert.equal(delivered.processed, true);
      assert.equal(delivered.status, 'SENT');
      assert.equal(mockReceivedHooks.length, 1);
      assert.equal(
        verifyWebhookSignature(hookSecret, mockReceivedHooks[0].headers['x-manfund-signature-256'], mockReceivedHooks[0].body),
        true,
      );

      // SSRF blocked: webhook targeting 169.254.169.254 (rejected at API and marked BLOCKED_SSRF if queued in DB)
      const apiSsrfReject = await callApi('/api/v1/moderation/webhooks/upsert', {
        method: 'POST',
        token: userA.token,
        body: {
          name: 'Metadata SSRF',
          targetUrl: 'https://169.254.169.254/latest/meta-data',
          eventTypes: ['*'],
          secret: hookSecret,
        },
      });
      assert.equal(apiSsrfReject.status, 400);

      // Insert SSRF webhook directly into DB (simulating tampered/rebound target) and verify worker marks BLOCKED_SSRF
      const ssrfHookId = randomUUID();
      const ssrfEnv = createWebhookKeyRing().encrypt(hookSecret, `${ssrfHookId}:${userA.accountId}`);
      await asAccount(
        userA.accountId,
        `INSERT INTO mf_platform.outbound_webhook (id, owner_id, name, target_url, event_types, hmac_secret_sha256, secret_envelope, secret_prefix, enabled)
         VALUES ($1, $2, 'SSRF Test', 'https://169.254.169.254/latest/meta-data', ARRAY['*'], decode($3, 'hex'), $4::jsonb, 'whsec_', true)`,
        [ssrfHookId, userA.accountId, shaHex(hookSecret), JSON.stringify(ssrfEnv)],
      );
      await asAccount(
        userA.accountId,
        `INSERT INTO mf_platform.outbound_webhook_delivery (webhook_id, owner_id, event_type, payload_json)
         VALUES ($1, $2, 'moderation.test', '{"ssrf":true}'::jsonb)`,
        [ssrfHookId, userA.accountId],
      );

      const ssrfWork = await processNextWebhookDelivery(db.workerPool);
      assert.equal(ssrfWork.processed, true);
      assert.equal(ssrfWork.status, 'BLOCKED_SSRF');
    } finally {
      if (prevLoopback === undefined) delete process.env.MANFUND_TEST_LOOPBACK_TARGETS;
      else process.env.MANFUND_TEST_LOOPBACK_TARGETS = prevLoopback;
    }
  });

  // ── 10. Web Push + RFC 8058 Unsubscribe (Push & Email) + Mandatory Lock ────
  await t.test('web_push_subscription + web-push-worker + RFC 8058 push/email unsubscribe + email-outbox-worker + mandatory lock', async () => {
    const prevLoopback = process.env.MANFUND_TEST_LOOPBACK_TARGETS;
    process.env.MANFUND_TEST_LOOPBACK_TARGETS = '1';
    let pushUnsubToken;
    let vapidPublicPem;
    try {
      const subRes = await callApi('/api/v1/moderation/push/subscribe', {
        method: 'POST',
        token: userA.token,
        body: {
          endpoint: `http://127.0.0.1:${targetPort}/push`,
          p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          authSecret: 'tBHItJI5svbpez7KI4CCXg',
          userAgent: 'SyntheticChromium/1.0',
        },
      });
      assert.equal(subRes.status, 201);
      pushUnsubToken = subRes.json.unsubscribeToken;
      assert.ok(pushUnsubToken);

      const testPush = await callApi('/api/v1/moderation/push/test', {
        method: 'POST',
        token: userA.token,
        body: { title: 'Test Push Delivery', body: 'Checking VAPID ES256 JWT' },
      });
      assert.equal(testPush.status, 201);

      const { getRuntimeVapidKeys } = await import('../packages/moderation/moderation.mjs');
      vapidPublicPem = getRuntimeVapidKeys().publicKey;

      const pushWork = await processNextWebPushDelivery(db.workerPool, {
        testLoopbackTransport: { allowLoopback: true, allowHttp: true },
      });
      assert.equal(pushWork.processed, true);
      assert.equal(pushWork.status, 'SENT');
      assert.equal(mockReceivedPushes.length, 1);

      const vapidAuth = String(mockReceivedPushes[0].headers.authorization || '');
      const m = /^vapid t=([^,]+),\s*k=([^\s,]+)$/.exec(vapidAuth);
      assert.ok(m);
      assert.equal(verifyVapidJwt(m[1], vapidPublicPem).ok, true);
    } finally {
      if (prevLoopback === undefined) delete process.env.MANFUND_TEST_LOOPBACK_TARGETS;
      else process.env.MANFUND_TEST_LOOPBACK_TARGETS = prevLoopback;
    }

    // Unauthenticated RFC 8058 one-click unsubscribe for Web Push
    const pushUnsub = await callApi(`/api/v1/moderation/push/unsubscribe?token=${encodeURIComponent(pushUnsubToken)}`, {
      method: 'POST',
      rawBody: 'List-Unsubscribe=One-Click',
      contentType: 'application/x-www-form-urlencoded',
    });
    assert.equal(pushUnsub.status, 200);
    assert.equal(pushUnsub.json.unsubscribed, true);
    assert.equal(pushUnsub.json.kind, 'web_push');

    const subsAfter = await callApi('/api/v1/moderation/push/subscriptions', { token: userA.token });
    assert.equal(subsAfter.json.subscriptions[0].enabled, false);

    // email-outbox-worker: optional INQUIRY_MESSAGE gets RFC 8058 headers; mandatory VAULT_SECURITY gets NO unsubscribe header
    const sentEmails = [];
    const mockMail = {
      async sendMail(msg) {
        sentEmails.push(msg);
      },
    };
    const e1 = await processNextEmailOutbox(db.workerPool, mockMail, { unsubscribeBaseUrl: 'https://manfund.invalid' });
    assert.equal(e1.processed, true);
    assert.equal(e1.status, 'SENT');
    const e2 = await processNextEmailOutbox(db.workerPool, mockMail, { unsubscribeBaseUrl: 'https://manfund.invalid' });
    assert.equal(e2.processed, true);
    assert.equal(e2.status, 'SENT');

    const optMail = sentEmails.find(m => m.headers['X-Manfund-Event'] === 'INQUIRY_MESSAGE');
    const mandMail = sentEmails.find(m => m.headers['X-Manfund-Event'] === 'VAULT_SECURITY');
    assert.ok(optMail.headers['List-Unsubscribe']);
    assert.equal(optMail.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.equal(mandMail.headers['List-Unsubscribe'], undefined);

    // Extract token from List-Unsubscribe URL and POST unauthenticated RFC 8058 form
    const unsubUrlStr = optMail.headers['List-Unsubscribe'].replace(/^<|>$/g, '');
    const emailToken = new URL(unsubUrlStr).searchParams.get('token');
    assert.ok(emailToken);

    const emailUnsub = await callApi(`/api/v1/moderation/email/unsubscribe?token=${encodeURIComponent(emailToken)}`, {
      method: 'POST',
      rawBody: 'List-Unsubscribe=One-Click',
      contentType: 'application/x-www-form-urlencoded',
    });
    assert.equal(emailUnsub.status, 200);
    assert.equal(emailUnsub.json.kind, 'email');

    const prefRow = await asAccount(
      userA.accountId,
      `SELECT email FROM mf_hiring.notification_preference WHERE account_id = $1 AND event_type = 'INQUIRY_MESSAGE'`,
      [userA.accountId],
    );
    assert.equal(prefRow.rows[0].email, false);

    // Mandatory notification lock check via worker RPC & unsubscribe_rfc8058
    await assert.rejects(
      () => db.workerPool.query(
        `SELECT mf_hiring.issue_email_unsubscribe_token($1::uuid, 'VAULT_SECURITY', $2::bytea)`,
        [userA.accountId, randomBytes(32)],
      ),
      err => err.code === '42501' && /MANDATORY_NOTIFICATION_LOCKED/.test(err.message),
    );
  });

  // ── 11. Real Prometheus /metrics Verification ───────────────────────────────
  await t.test('Prometheus /metrics, /api/v1/moderation/metrics, and /api/v1/superset/metrics expose non-PII live PG metrics', async () => {
    for (const path of ['/metrics', '/api/v1/moderation/metrics', '/api/v1/superset/metrics']) {
      const res = await callApi(path);
      assert.equal(res.status, 200, `${path} failed`);
      assert.match(res.headers.get('content-type') || '', /text\/plain/);
      assert.match(res.text, /manfund_up 1/);
      assert.match(res.text, /manfund_adr012_enabled 0/);
      assert.match(res.text, /manfund_federation_enabled 0/);
      assert.match(res.text, /manfund_active_accounts [1-9]\d*/);
      assert.match(res.text, /manfund_domain_blocks [1-9]\d*/);
      assert.match(res.text, /manfund_blocked_ssrf_webhook_deliveries [1-9]\d*/);
      assert.doesNotMatch(res.text, /@example\.invalid/);
    }
  });

  // ── 12. Discovery Search Context Probe (search vs home-only CustomFilter v2) ─
  await t.test('Discovery search hides search-scoped CustomFilter v2 matches while preserving home-only filter matches', async () => {
    const searchHiddenPostId = randomUUID();
    const homeOnlyPostId = randomUUID();
    const searchHiddenArticleId = randomUUID();
    const homeOnlyArticleId = randomUUID();

    await asAccount(
      userB.accountId,
      `INSERT INTO mf_community.feed_post (id, author_id, post_kind, title, body, visibility, created_at)
       VALUES
         ($1, $3, 'UPDATE', 'Search Scoped Hidden Post', 'm8searchtoken m8searchhide content', 'PUBLIC', now() - interval '5 minutes'),
         ($2, $3, 'UPDATE', 'Home Only Visible Post', 'm8searchtoken m8homeonly content', 'PUBLIC', now() - interval '5 minutes')`,
      [searchHiddenPostId, homeOnlyPostId, userB.accountId],
    );
    await asAccount(
      userB.accountId,
      `INSERT INTO mf_community.article (id, author_id, slug, title, summary, body_markdown, status, published_at, created_at)
       VALUES
         ($1, $3, 'm8-search-hidden-art', 'Search Scoped Hidden Article', 'm8searchtoken m8searchhide summary', 'Body', 'PUBLISHED', now() - interval '5 minutes', now() - interval '5 minutes'),
         ($2, $3, 'm8-home-only-art', 'Home Only Visible Article', 'm8searchtoken m8homeonly summary', 'Body', 'PUBLISHED', now() - interval '5 minutes', now() - interval '5 minutes')`,
      [searchHiddenArticleId, homeOnlyArticleId, userB.accountId],
    );

    // Note: earlier in test 5 userA blocked userB; unblock temporarily or use userNew as viewer so userB's posts are eligible for search
    const searchFilter = await callApi('/api/v1/moderation/filters/upsert', {
      method: 'POST',
      token: userNew.token,
      body: {
        title: 'Search Context Hide',
        action: 'hide',
        contexts: ['search'],
        keywords: [{ keyword: 'm8searchhide', wholeWord: true }],
      },
    });
    assert.equal(searchFilter.status, 201);

    const homeFilter = await callApi('/api/v1/moderation/filters/upsert', {
      method: 'POST',
      token: userNew.token,
      body: {
        title: 'Home Context Only Hide',
        action: 'hide',
        contexts: ['home'],
        keywords: [{ keyword: 'm8homeonly', wholeWord: true }],
      },
    });
    assert.equal(homeFilter.status, 201);

    const [sStatus, sBody] = await postgresDiscovery(db.authPool, {
      route: 'search',
      method: 'GET',
      token: userNew.token,
      params: new URLSearchParams({ q: 'm8searchtoken', type: 'all' }),
    });
    assert.equal(sStatus, 200);
    const postIds = sBody.posts.map(p => p.id);
    const articleIds = sBody.articles.map(a => a.id);
    assert.equal(postIds.includes(searchHiddenPostId), false, 'search-scoped filter must hide matching post in search');
    assert.equal(postIds.includes(homeOnlyPostId), true, 'home-only filter must NOT hide matching post in search');
    assert.equal(articleIds.includes(searchHiddenArticleId), false, 'search-scoped filter must hide matching article in search');
    assert.equal(articleIds.includes(homeOnlyArticleId), true, 'home-only filter must NOT hide matching article in search');
  });

  // ── 13. Compliance Export CSV Header Coherence & Formula Neutralization ──────
  await t.test('Compliance CSV export produces coherent non-empty headers and neutralizes formula payloads (=, +, -, @, tab)', async () => {
    const fPostId = randomUUID();
    const fArtId = randomUUID();
    await asAccount(
      userNew.accountId,
      `INSERT INTO mf_community.feed_post (id, author_id, post_kind, title, body, visibility, created_at)
       VALUES ($1, $2, 'UPDATE', '=HYPERLINK("http://evil.invalid")', '+cmd|calc formula payload', 'PUBLIC', now() - interval '2 minutes')`,
      [fPostId, userNew.accountId],
    );
    await asAccount(
      userNew.accountId,
      `INSERT INTO mf_community.article (id, author_id, slug, title, summary, body_markdown, status, published_at, created_at)
       VALUES ($1, $2, 'm8-csv-formula-art', '-1+1', E'\\t=evil summary', 'Body', 'PUBLISHED', now() - interval '2 minutes', now() - interval '2 minutes')`,
      [fArtId, userNew.accountId],
    );

    const archJob = await callApi('/api/v1/moderation/compliance/jobs/create', {
      method: 'POST',
      token: userNew.token,
      body: { scope: 'account_archive', format: 'csv' },
    });
    assert.equal(archJob.status, 201);

    const modCsvJob = await callApi('/api/v1/moderation/compliance/jobs/create', {
      method: 'POST',
      token: mod1.token,
      body: { scope: 'moderation_report', format: 'csv' },
    });
    assert.equal(modCsvJob.status, 201);

    const wArch = await processNextComplianceJob(db.workerPool);
    assert.equal(wArch.processed, true);
    assert.equal(wArch.status, 'READY');
    const wMod = await processNextComplianceJob(db.workerPool);
    assert.equal(wMod.processed, true);
    assert.equal(wMod.status, 'READY');

    const dlArch = await callApi(`/api/v1/moderation/compliance/jobs/download?jobId=${archJob.json.job.id}`, { token: userNew.token });
    assert.equal(dlArch.status, 200);
    const parsedArch = parseCsv(dlArch.text);
    assert.ok(parsedArch.headers.length >= 6);
    assert.equal(parsedArch.headers.every(h => typeof h === 'string' && h.trim().length > 0), true);
    for (const row of parsedArch.rows) {
      assert.ok(row.recordType && row.id && row.authorId, 'account_archive CSV rows must have non-empty recordType, id, authorId');
    }
    const postCsvRow = parsedArch.rows.find(r => r.id === fPostId);
    const artCsvRow = parsedArch.rows.find(r => r.id === fArtId);
    assert.ok(postCsvRow && postCsvRow.title.startsWith("'="), 'Post title formula must be neutralized');
    assert.ok(postCsvRow && postCsvRow.body.startsWith("'+"), 'Post body formula must be neutralized');
    assert.ok(artCsvRow && artCsvRow.title.startsWith("'-"), 'Article title formula must be neutralized');
    assert.ok(artCsvRow && artCsvRow.body.startsWith("'\t"), 'Article summary tab-formula must be neutralized');

    const dlModCsv = await callApi(`/api/v1/moderation/compliance/jobs/download?jobId=${modCsvJob.json.job.id}`, { token: mod1.token });
    assert.equal(dlModCsv.status, 200);
    const parsedModCsv = parseCsv(dlModCsv.text);
    assert.equal(parsedModCsv.headers.every(h => typeof h === 'string' && h.trim().length > 0), true);
    const dbCsvRow = parsedModCsv.rows.find(r => r.recordType === 'domain_block' && r.targetId === 'spamfarm.example.invalid');
    assert.ok(dbCsvRow && dbCsvRow.reason.startsWith("'="), 'Domain block reason formula in moderation_report CSV must be neutralized');
  });

  // ── 14. PG19 Concurrency & Adversarial RLS Regression Probes ─────────────────
  await t.test('Concurrency & adversarial RLS: notification_request races/403/404, cross-account warning appeal, expired OG avatar, token precedence', async () => {
    // Configure userNew policy to filter all non-followers -> concurrent upserts from userA and userB
    const pol = await callApi('/api/v1/moderation/notifications/policy', {
      method: 'POST',
      token: userNew.token,
      body: {
        forNotFollowing: 'filter',
        forNotFollowers: 'filter',
        forNewAccounts: 'filter',
        forPrivateMentions: 'filter',
        forLimitedAccounts: 'filter',
        forBots: 'drop',
      },
    });
    assert.equal(pol.status, 200);

    // Concurrent notification_request upserts from same sender (userA) + second sender (userB)
    const upserts = await Promise.all([
      ...Array.from({ length: 4 }, (_, idx) =>
        callApi('/api/v1/moderation/notifications/deliver', {
          method: 'POST',
          token: userA.token,
          body: {
            recipientId: userNew.accountId,
            eventType: 'SOCIAL_MENTION',
            sourceKind: 'SOCIAL',
            title: `Concurrent request A-${idx}`,
            idempotencyKey: `m8-conc-a-${idx}`,
          },
        }),
      ),
      callApi('/api/v1/moderation/notifications/deliver', {
        method: 'POST',
        token: userB.token,
        body: {
          recipientId: userNew.accountId,
          eventType: 'SOCIAL_REPLY',
          sourceKind: 'SOCIAL',
          title: 'Concurrent request B-0',
          idempotencyKey: 'm8-conc-b-0',
        },
      }),
    ]);
    for (const res of upserts) {
      assert.equal(res.status, 201);
      assert.equal(res.json.route, 'requests');
    }

    const reqList = await callApi('/api/v1/moderation/notifications/requests', { token: userNew.token });
    const reqFromA = reqList.json.requests.find(r => r.senderId === userA.accountId);
    const reqFromB = reqList.json.requests.find(r => r.senderId === userB.accountId);
    assert.equal(reqFromA.notificationsCount, 4);
    assert.equal(reqFromB.notificationsCount, 1);

    // Cross-account accept/dismiss -> 403; nonexistent -> 404
    assert.equal((await callApi('/api/v1/moderation/notifications/requests/accept', {
      method: 'POST',
      token: userB.token,
      body: { requestId: reqFromA.id },
    })).status, 403);
    assert.equal((await callApi('/api/v1/moderation/notifications/requests/dismiss', {
      method: 'POST',
      token: userB.token,
      body: { requestId: reqFromA.id },
    })).status, 403);
    assert.equal((await callApi('/api/v1/moderation/notifications/requests/accept', {
      method: 'POST',
      token: userNew.token,
      body: { requestId: randomUUID() },
    })).status, 404);
    assert.equal((await callApi('/api/v1/moderation/notifications/requests/dismiss', {
      method: 'POST',
      token: userNew.token,
      body: { requestId: randomUUID() },
    })).status, 404);

    // Concurrent accept + accept on reqFromA -> idempotency prevents duplicate inbox rows
    const [acc1, acc2] = await Promise.all([
      callApi('/api/v1/moderation/notifications/requests/accept', {
        method: 'POST',
        token: userNew.token,
        body: { requestId: reqFromA.id },
      }),
      callApi('/api/v1/moderation/notifications/requests/accept', {
        method: 'POST',
        token: userNew.token,
        body: { requestId: reqFromA.id },
      }),
    ]);
    assert.equal(acc1.status, 200);
    assert.equal(acc2.status, 200);
    assert.equal(acc1.json.flushedCount + acc2.json.flushedCount, 4);

    // Concurrent accept + dismiss on reqFromB serializes cleanly without deadlock/500
    const [raceAcc, raceDis] = await Promise.all([
      callApi('/api/v1/moderation/notifications/requests/accept', {
        method: 'POST',
        token: userNew.token,
        body: { requestId: reqFromB.id },
      }),
      callApi('/api/v1/moderation/notifications/requests/dismiss', {
        method: 'POST',
        token: userNew.token,
        body: { requestId: reqFromB.id },
      }),
    ]);
    assert.equal(raceAcc.status, 200);
    assert.equal(raceDis.status, 200);

    // Expired account_warning must NOT hide OG avatar; cross-account appeal must return 403
    const expWarn = await callApi('/api/v1/moderation/warnings/issue', {
      method: 'POST',
      token: mod1.token,
      body: {
        handle: userNew.handle,
        severity: 'LIMITED',
        reason: 'Already expired synthetic warning check',
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      },
    });
    assert.equal(expWarn.status, 201);
    const ogAfterExp = await asAccount(userA.accountId, 'SELECT mf_governance.is_avatar_hidden_for_og($1::uuid, NULL) AS h', [userNew.accountId]);
    assert.equal(ogAfterExp.rows[0].h, false);

    const activeWarn = await callApi('/api/v1/moderation/warnings/issue', {
      method: 'POST',
      token: mod1.token,
      body: {
        handle: userNew.handle,
        severity: 'LIMITED',
        reason: 'Active warning for cross-account appeal probe',
        expiresInHours: 24,
      },
    });
    assert.equal(activeWarn.status, 201);
    const crossAppeal = await callApi('/api/v1/moderation/warnings/appeal', {
      method: 'POST',
      token: userB.token,
      body: { warningId: activeWarn.json.warning.id, reason: 'Unauthorized cross-account appeal' },
    });
    assert.equal(crossAppeal.status, 403);

    // Invalid ?token=fake on push/unsubscribe must NOT fall back to authenticated subscriptionId unsubscribe
    const fakeSubRes = await callApi('/api/v1/moderation/push/subscribe', {
      method: 'POST',
      token: userNew.token,
      body: {
        endpoint: 'https://push.example.invalid/send/m8-regression',
        p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
        authSecret: 'tBHItJI5svbpez7KI4CCXg',
      },
    });
    assert.equal(fakeSubRes.status, 201);
    const fakeTokUnsub = await callApi('/api/v1/moderation/push/unsubscribe?token=bogus-token-value', {
      method: 'POST',
      token: userNew.token,
      body: { subscriptionId: fakeSubRes.json.subscription.id },
    });
    assert.equal(fakeTokUnsub.status, 404);
    const stillActiveSubs = await callApi('/api/v1/moderation/push/subscriptions', { token: userNew.token });
    assert.equal(stillActiveSubs.json.subscriptions[0].enabled, true);
  });
});
