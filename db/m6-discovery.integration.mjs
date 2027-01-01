import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Client } from 'pg';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { syncSafeLinkCursor } from '../packages/platform/safelink-worker.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000006a1';
const B = '00000000-0000-4000-8000-0000000006b2';
const C = '00000000-0000-4000-8000-0000000006c3';
const D = '00000000-0000-4000-8000-0000000006d4';
const GOV = '00000000-0000-4000-8000-0000000006e5';
const GOV_NO_MFA = '00000000-0000-4000-8000-0000000006f6';

const NONEXISTENT_UUID = '00000000-0000-4000-8000-000000009999';
const ATOM_FK_PACK_ID = '61000000-0000-4000-8000-000000000001';
const JAN_POST_ID = '62000000-0000-4000-8000-000000000001';

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUDIENCE = 'manfund-web';
const ALLOWED_ORIGIN = 'http://127.0.0.1:3000';

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);
const VALID_PNG_SHA256 = createHash('sha256').update(VALID_PNG_BYTES).digest('hex');

function assertValidPng1200x630(buf) {
  assert.ok(Buffer.isBuffer(buf) && buf.length > 32, 'Expected non-empty PNG buffer');
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
  assert.equal(buf.readUInt32BE(16), 1200);
  assert.equal(buf.readUInt32BE(20), 630);
}

test('Milestone M6 PG19 integration: starter packs, bulk-follow atomicity, collections, custom feeds, search operators, trends, SafeLink, OG PNGs, oEmbed, worker & NOTIFY', async t => {
  const db = await localPostgres(t, { auth: true });
  assert.equal(fixtureDb, 'manfund_synthetic');

  const tokA = randomBytes(24).toString('base64url');
  const tokB = randomBytes(24).toString('base64url');
  const tokC = randomBytes(24).toString('base64url');
  const tokD = randomBytes(24).toString('base64url');
  const tokGov = randomBytes(24).toString('base64url');
  const tokGovNoMfa = randomBytes(24).toString('base64url');
  const tokens = { A: tokA, B: tokB, C: tokC, D: tokD, GOV: tokGov, GOV_NO_MFA: tokGovNoMfa };
  const shas = Object.fromEntries(
    Object.entries(tokens).map(([k, v]) => [k, createHash('sha256').update(v).digest('hex')]),
  );

  const govSessionId = randomUUID();
  const clearedPortfolioId = randomUUID();
  const clearedMediaId = randomUUID();

  db.stop();
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('${A}', 'm6-a@example.invalid', now(), now(), true),
      ('${B}', 'm6-b@example.invalid', now(), now(), true),
      ('${C}', 'm6-c@example.invalid', now(), now(), true),
      ('${D}', 'm6-d@example.invalid', now(), now(), true),
      ('${GOV}', 'm6-gov@example.invalid', now(), now(), true),
      ('${GOV_NO_MFA}', 'm6-gov-nomfa@example.invalid', now(), now(), true);

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('${ISSUER}', 'm6-sub-a', '${A}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm6-sub-b', '${B}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm6-sub-c', '${C}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm6-sub-d', '${D}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm6-sub-gov', '${GOV}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm6-sub-gov-nomfa', '${GOV_NO_MFA}', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at) VALUES
      ('${randomUUID()}', '${A}', 'dev-m6-a', 1, decode('${shas.A}', 'hex'), '${ISSUER}', 'm6-sub-a', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${B}', 'dev-m6-b', 1, decode('${shas.B}', 'hex'), '${ISSUER}', 'm6-sub-b', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${C}', 'dev-m6-c', 1, decode('${shas.C}', 'hex'), '${ISSUER}', 'm6-sub-c', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${D}', 'dev-m6-d', 1, decode('${shas.D}', 'hex'), '${ISSUER}', 'm6-sub-d', '${AUDIENCE}', now() + interval '2 hours'),
      ('${govSessionId}', '${GOV}', 'dev-m6-gov', 1, decode('${shas.GOV}', 'hex'), '${ISSUER}', 'm6-sub-gov', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${GOV_NO_MFA}', 'dev-m6-gov-nomfa', 1, decode('${shas.GOV_NO_MFA}', 'hex'), '${ISSUER}', 'm6-sub-gov-nomfa', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_profile.admin_capability (account_id, capability, starts_at, expires_at) VALUES
      ('${GOV}', 'governance', now() - interval '1 minute', now() + interval '1 hour'),
      ('${GOV_NO_MFA}', 'governance', now() - interval '1 minute', now() + interval '1 hour');

    INSERT INTO mf_identity.mfa_assertion (id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at) VALUES
      ('${randomUUID()}', '${govSessionId}', '${GOV}', '${ISSUER}', 'm6-sub-gov', '${AUDIENCE}',
       ARRAY['totp'], now(), now() + interval '5 minutes');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical) VALUES
      ('${A}', 'm6-alpha'),
      ('${B}', 'm6-bravo'),
      ('${C}', 'm6-charlie'),
      ('${D}', 'm6-delta'),
      ('${GOV}', 'm6-gov'),
      ('${GOV_NO_MFA}', 'm6-gov-nomfa');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio) VALUES
      ('${A}', 'Alpha Creator', 'Synthetic M6 Alpha'),
      ('${B}', 'Bravo Member', 'Synthetic M6 Bravo'),
      ('${C}', 'Charlie Member', 'Synthetic M6 Charlie'),
      ('${D}', 'Delta Follower', 'Synthetic M6 Delta'),
      ('${GOV}', 'Governance Operator', 'Synthetic M6 Governance'),
      ('${GOV_NO_MFA}', 'Governance Unverified', 'Synthetic M6 Governance No MFA');

    INSERT INTO mf_profile.portfolio_item (id, account_id, title, rights_declared, scan_status, preview_allowed) VALUES
      ('${clearedPortfolioId}', '${A}', 'M6 Cleared Production Still', true, 'CLEAN', true);

    INSERT INTO mf_uploads.media_object (
      id, owner_id, bucket, object_key, original_sha256, derivative_sha256,
      scan_status, metadata_stripped, byte_size, portfolio_id, derivative_bytes
    ) VALUES
      ('${clearedMediaId}', '${A}', 'CLEARED', 'm6/cleared-still.png', '${VALID_PNG_SHA256}', '${VALID_PNG_SHA256}',
       'CLEARED', true, ${VALID_PNG_BYTES.length}, '${clearedPortfolioId}', decode('${VALID_PNG_BYTES.toString('hex')}', 'hex'));

    -- Pre-seeded pack with an invalid non-existent member UUID to test SQL 23503 rollback atomicity
    INSERT INTO mf_community.starter_pack (id, creator_id, slug, title, description, member_account_ids) VALUES
      ('${ATOM_FK_PACK_ID}', '${B}', 'atom-fk-pack', 'Atomicity Rollback Pack', 'Contains valid A + invalid UUID', ARRAY['${A}'::uuid, '${NONEXISTENT_UUID}'::uuid]);

    -- Pre-seeded backdated January 2026 post for since:/until: search operator verification
    INSERT INTO mf_community.feed_post (id, author_id, post_kind, title, body, visibility, language, tags, hashtags, moderation_state, created_at) VALUES
      ('${JAN_POST_ID}', '${B}', 'UPDATE', 'January Archive Log', 'January 2026 optical bench log', 'PUBLIC', 'en', ARRAY['archive'], ARRAY['jan2026'], 'VISIBLE', '2026-01-10T12:00:00Z');
  `);
  db.start();

  const rawNotifies = [];
  const rawPgClient = new Client({
    host: db.workerPool.options.host,
    port: db.workerPool.options.port,
    database: fixtureDb,
    user: 'mf_processor',
    ssl: false,
  });
  rawPgClient.on('error', () => {});
  await rawPgClient.connect();
  rawPgClient.on('notification', msg => {
    if (msg.channel === 'mf_realtime') {
      assert.ok(Buffer.byteLength(msg.payload, 'utf8') <= 8000, 'pg_notify exceeded 8000 bytes');
      rawNotifies.push(JSON.parse(msg.payload));
    }
  });
  await rawPgClient.query('LISTEN mf_realtime');
  t.after(async () => {
    await rawPgClient.end().catch(() => {});
  });

  const api = await startApi({ port: 0, authPool: db.authPool });
  const originUrl = await api.getUrl();
  const discoveryBase = `${originUrl}/api/v1/discovery/`;
  const feedBase = `${originUrl}/api/v1/community/`;
  const articlesBase = `${originUrl}/api/v1/articles/`;

  try {
    const reqJson = async (baseUrl, route, { method = 'GET', token, body } = {}) => {
      const res = await fetch(baseUrl + route, {
        method,
        redirect: 'manual',
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const contentType = res.headers.get('content-type') || '';
      const cacheControl = res.headers.get('cache-control') || '';
      const buf = Buffer.from(await res.arrayBuffer());
      let json = null;
      let text = null;
      if (contentType.includes('application/json') || contentType.includes('application/problem+json')) {
        text = buf.toString('utf8');
        json = JSON.parse(text);
      } else if (!contentType.startsWith('image/png')) {
        text = buf.toString('utf8');
      }
      return { status: res.status, headers: res.headers, contentType, cacheControl, buf, text, json };
    };

    const call = (route, opts) => reqJson(discoveryBase, route, opts);
    const callFeed = (route, opts) => reqJson(feedBase, route, opts);
    const callArt = (route, opts) => reqJson(articlesBase, route, opts);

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

    const shared = {};

    // ── 1. Starter Packs & Atomic Bulk-Follow + QR ────────────────────────────
    await t.test('Starter packs CRUD, @handle resolution, QR SVG, atomic bulk-follow, rollback (23503/42501), RLS & feed_ids filtering', async () => {
      // Unauth create -> 401
      const unauthCreate = await call('starter-packs/upsert', {
        method: 'POST',
        body: { title: 'Unauth Pack', memberHandles: ['m6-bravo'] },
      });
      assert.equal(unauthCreate.status, 401);

      // A creates 1 public feed and 1 private feed to attach to the starter pack
      const pubFeedRes = await call('feeds/configs/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          name: 'M6 Public Pack Feed',
          slug: 'm6-pack-public-feed',
          isPublic: true,
          chronologicalOnly: false,
          ftsWeight: 4,
          followWeight: 2,
          includeTags: ['cinema'],
        },
      });
      assert.equal(pubFeedRes.status, 201);
      shared.publicFeedId = pubFeedRes.json.config.id;

      const privFeedRes = await call('feeds/configs/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          name: 'M6 Private Pack Feed',
          slug: 'm6-pack-private-feed',
          isPublic: false,
          chronologicalOnly: true,
        },
      });
      assert.equal(privFeedRes.status, 201);
      shared.privateFeedId = privFeedRes.json.config.id;

      // A creates starter pack resolving @handles (B & C) and referencing both feeds
      const createPack = await call('starter-packs/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          slug: 'm6-cinema-pack',
          title: 'M6 Cinematography Crew Pack',
          description: 'Camera & lighting crew starter pack.',
          memberHandles: ['@m6-bravo', 'm6-charlie'],
          feedIds: [shared.publicFeedId, shared.privateFeedId],
        },
      });
      assert.equal(createPack.status, 201);
      const pack = createPack.json.starterPack;
      shared.packId = pack.id;
      shared.packSlug = pack.slug;
      assert.deepEqual(pack.memberAccountIds, [B, C]);

      // Non-owner B cannot update or delete -> 403/404 (RLS FOR UPDATE hides non-owned rows)
      const bUpd = await call('starter-packs/upsert', {
        method: 'POST',
        token: tokB,
        body: { packId: pack.id, slug: 'm6-cinema-pack', title: 'Hijacked Pack' },
      });
      assert.ok([403, 404].includes(bUpd.status), `Expected 403 or 404, got ${bUpd.status}`);
      const bDel = await call('starter-packs/delete', {
        method: 'POST',
        token: tokB,
        body: { packId: pack.id },
      });
      assert.ok([403, 404].includes(bDel.status), `Expected 403 or 404, got ${bDel.status}`);

      // QR endpoint returns valid 200 image/svg+xml
      const qrRes = await call(`starter-packs/qr?slug=${encodeURIComponent(pack.slug)}`);
      assert.equal(qrRes.status, 200);
      assert.equal(qrRes.contentType, 'image/svg+xml; charset=utf-8');
      assert.match(qrRes.text, /^<svg\b/);
      assert.match(qrRes.text, /<rect\b/);

      // Detail for D filters non-public feedIds (returns only publicFeedId)
      const detailD = await call(`starter-packs/detail?slug=${encodeURIComponent(pack.slug)}`, { token: tokD });
      assert.equal(detailD.status, 200);
      assert.deepEqual(detailD.json.feeds.map(f => f.id), [shared.publicFeedId]);
      assert.deepEqual(detailD.json.starterPack.feedIds, [shared.publicFeedId]);
      assert.deepEqual(detailD.json.members.map(m => m.handle), ['m6-bravo', 'm6-charlie']);

      // D runs bulk-follow -> B & C both followed atomically (follow_edge count = 2, bulk_follow_count = 1)
      const bulkRes = await call('starter-packs/bulk-follow', {
        method: 'POST',
        token: tokD,
        body: { slug: pack.slug },
      });
      assert.equal(bulkRes.status, 200);
      assert.equal(bulkRes.json.newlyFollowedCount, 2);
      assert.deepEqual(bulkRes.json.followedAccountIds, [B, C]);

      const dEdges = await asAccount(
        D,
        'SELECT target_id FROM mf_community.follow_edge WHERE follower_id = $1 ORDER BY target_id',
        [D],
      );
      assert.equal(dEdges.rowCount, 2);

      const packAfterFollow = await call(`starter-packs/detail?slug=${encodeURIComponent(pack.slug)}`, { token: tokD });
      assert.equal(packAfterFollow.json.starterPack.bulkFollowCount, 1);

      // Atomicity rollback test 1: pack with valid A + invalid NONEXISTENT_UUID -> 23503 rolls back ALL inserts
      const fkBulk = await call('starter-packs/bulk-follow', {
        method: 'POST',
        token: tokC,
        body: { slug: 'atom-fk-pack' },
      });
      assert.equal(fkBulk.status, 400);
      assert.equal(fkBulk.json.error, 'REFERENCE_NOT_FOUND');

      await assert.rejects(
        () => asAccount(C, 'SELECT mf_community.bulk_follow_starter_pack($1::uuid)', [ATOM_FK_PACK_ID]),
        err => err.code === '23503',
      );
      const cEdgesAfterFk = await asAccount(
        C,
        'SELECT count(*)::int AS cnt FROM mf_community.follow_edge WHERE follower_id = $1',
        [C],
      );
      assert.equal(cEdgesAfterFk.rows[0].cnt, 0, 'FK rollback must leave 0 follow_edge rows');

      // Atomicity rollback test 2 + direct SQL mf_auth RLS: A blocks C
      await asAccount(A, 'INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)', [A, C]);
      try {
        const rlsHiddenPack = await asAccount(
          C,
          'SELECT id FROM mf_community.starter_pack WHERE id = $1',
          [pack.id],
        );
        assert.equal(rlsHiddenPack.rowCount, 0, 'starter_pack_read RLS must hide blocked creator');

        const blockedBulkHttp = await call('starter-packs/bulk-follow', {
          method: 'POST',
          token: tokC,
          body: { packId: pack.id },
        });
        assert.equal(blockedBulkHttp.status, 403);
        assert.equal(blockedBulkHttp.json.error, 'BLOCKED_USER');

        await assert.rejects(
          () => asAccount(C, 'SELECT mf_community.bulk_follow_starter_pack($1::uuid)', [pack.id]),
          err => err.code === '42501' && /BLOCKED_USER/.test(err.message),
        );
        const cEdgesAfterBlock = await asAccount(
          C,
          'SELECT count(*)::int AS cnt FROM mf_community.follow_edge WHERE follower_id = $1',
          [C],
        );
        assert.equal(cEdgesAfterBlock.rows[0].cnt, 0, 'Blocked creator rollback must leave 0 follow_edge rows');
      } finally {
        await asAccount(A, 'DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2', [A, C]);
      }
    });

    // ── Seed Core Posts & Articles Used Across Collections / Feeds / Search / OG / oEmbed ──
    await t.test('Seed M6 posts & articles for collections, custom feeds, search, trends, OG & oEmbed', async () => {
      // A creates a PUBLIC post with cleared IMAGE attachment, lang='te', tag & hashtag, FTS term 'anamorphic'
      const postARes = await callFeed('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Hyderabad Anamorphic Lens Test',
          body: 'Anamorphic optical bench test in Hyderabad #tollywood #threeauthors',
          visibility: 'PUBLIC',
          language: 'te',
          tags: ['telugucinema', 'cinema'],
          attachments: [
            { attachmentKind: 'IMAGE', portfolioItemId: clearedPortfolioId, altText: 'Cleared optical frame', sortOrder: 0 },
          ],
        },
      });
      assert.equal(postARes.status, 201);
      shared.postAId = postARes.json.posts[0].id;

      // B creates a PUBLIC post (text-only, 'en'), a FOLLOWERS post, a PRIVATE post, and a thread root for mute test
      const postBPubRes = await callFeed('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: {
          title: 'Grip Truck Checklist',
          body: 'Standard grip truck inventory for cinema shoots #onespam',
          visibility: 'PUBLIC',
          language: 'en',
          tags: ['cinema'],
        },
      });
      assert.equal(postBPubRes.status, 201);
      shared.postBPubId = postBPubRes.json.posts[0].id;

      const postBFollowersRes = await callFeed('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: {
          body: 'Followers only anamorphic production note #cinema',
          visibility: 'FOLLOWERS',
          language: 'en',
          tags: ['cinema'],
        },
      });
      assert.equal(postBFollowersRes.status, 201);
      shared.postBFollowersId = postBFollowersRes.json.posts[0].id;

      const postBPrivateRes = await callFeed('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: {
          body: 'Private personal anamorphic scratchpad #cinema',
          visibility: 'PRIVATE',
          language: 'en',
          tags: ['cinema'],
        },
      });
      assert.equal(postBPrivateRes.status, 201);
      shared.postBPrivateId = postBPrivateRes.json.posts[0].id;

      // A publishes an article with coverImageUrl + creates a DRAFT article
      const artPubRes = await callArt('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'M6 Optical Craft Article',
          slug: 'm6-optical-craft-article',
          summary: 'Deep dive into anamorphic prime lenses.',
          bodyMarkdown: '# Optical Craft\n\nDetailed notes on anamorphic squeeze ratios.',
          tags: ['lenscraft', 'cinema'],
          coverImageUrl: 'https://manfund.example/covers/m6-lens.png',
          status: 'PUBLISHED',
        },
      });
      assert.equal(artPubRes.status, 201);
      shared.artPubId = artPubRes.json.article.id;
      shared.artPubSlug = artPubRes.json.article.slug;

      const artDraftRes = await callArt('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'M6 Secret Draft Article',
          slug: 'm6-secret-draft-article',
          summary: 'Unpublished private draft.',
          bodyMarkdown: '# Draft\n\nNot for public.',
          status: 'DRAFT',
        },
      });
      assert.equal(artDraftRes.status, 201);
      shared.artDraftId = artDraftRes.json.article.id;
      shared.artDraftSlug = artDraftRes.json.article.slug;
    });

    // ── 2. Curated Collections ─────────────────────────────────────────────────
    await t.test('Curated collections visibility (public/unlisted/private), SQL RLS, get_curated_collection_by_id_or_slug & blocked item filtering', async () => {
      // A creates public, unlisted, and private collections
      const pubCol = await call('collections/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'M6 Public Lens Collection',
          slug: 'm6-public-col',
          description: 'Public curated showcase.',
          visibility: 'public',
          itemKind: 'mixed',
          items: [
            { type: 'post', id: shared.postAId, note: 'Alpha optical post' },
            { type: 'post', id: shared.postBPubId, note: 'Bravo grip checklist' },
            { type: 'article', id: shared.artPubId, note: 'Optical craft essay' },
          ],
        },
      });
      assert.equal(pubCol.status, 201);
      shared.pubColId = pubCol.json.collection.id;

      const unlistedCol = await call('collections/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'M6 Unlisted Share Collection',
          slug: 'm6-unlisted-col',
          visibility: 'unlisted',
          itemKind: 'post',
          items: [{ type: 'post', id: shared.postAId }],
        },
      });
      assert.equal(unlistedCol.status, 201);
      shared.unlistedColId = unlistedCol.json.collection.id;

      const privCol = await call('collections/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'M6 Private Vault Collection',
          slug: 'm6-private-col',
          visibility: 'private',
          itemKind: 'post',
          items: [{ type: 'post', id: shared.postAId }],
        },
      });
      assert.equal(privCol.status, 201);
      shared.privColId = privCol.json.collection.id;

      // GET /collections omits unlisted & private for D & anon
      const listAnon = await call('collections');
      assert.equal(listAnon.status, 200);
      const anonIds = listAnon.json.collections.map(c => c.id);
      assert.ok(anonIds.includes(shared.pubColId));
      assert.equal(anonIds.includes(shared.unlistedColId), false);
      assert.equal(anonIds.includes(shared.privColId), false);

      const unauthMine = await call('collections?mine=1');
      assert.equal(unauthMine.status, 401);

      const aMine = await call('collections?mine=1', { token: tokA });
      assert.equal(aMine.status, 200);
      assert.equal(aMine.json.collections.length, 3);

      // Unlisted readable by direct link via HTTP and SQL RPC
      const unlistedHttp = await call('collections/detail?slug=m6-unlisted-col&ownerHandle=m6-alpha', { token: tokD });
      assert.equal(unlistedHttp.status, 200);
      assert.equal(unlistedHttp.json.collection.visibility, 'unlisted');

      const unlistedSql = await asAccount(
        D,
        `SELECT id, visibility FROM mf_community.get_curated_collection_by_id_or_slug(NULL, 'm6-alpha', 'm6-unlisted-col')`,
      );
      assert.equal(unlistedSql.rowCount, 1);

      // Private denied (404) to non-owner D via HTTP & direct mf_auth SQL RLS, allowed for owner A
      const privHttpD = await call(`collections/detail?id=${shared.privColId}`, { token: tokD });
      assert.equal(privHttpD.status, 404);

      const privSqlD = await asAccount(
        D,
        'SELECT id FROM mf_community.curated_collection WHERE id = $1',
        [shared.privColId],
      );
      assert.equal(privSqlD.rowCount, 0);

      const privRpcD = await asAccount(
        D,
        'SELECT id FROM mf_community.get_curated_collection_by_id_or_slug($1::uuid, NULL, NULL)',
        [shared.privColId],
      );
      assert.equal(privRpcD.rowCount, 0);

      const privHttpA = await call(`collections/detail?id=${shared.privColId}`, { token: tokA });
      assert.equal(privHttpA.status, 200);

      // Blocked author's items inside public collection omitted for blocked viewer
      await asAccount(D, 'INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)', [D, B]);
      try {
        const colBlockedB = await call(`collections/detail?id=${shared.pubColId}`, { token: tokD });
        assert.equal(colBlockedB.status, 200);
        const itemIds = colBlockedB.json.items.map(i => i.id);
        assert.ok(itemIds.includes(shared.postAId), 'Non-blocked author A item remains visible');
        assert.equal(itemIds.includes(shared.postBPubId), false, 'Blocked author B item must be omitted');
      } finally {
        await asAccount(D, 'DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2', [D, B]);
      }
    });

    // ── 3. Custom Feeds (`feed_config`, ADR-009) ───────────────────────────────
    await t.test('Custom feeds (feed_config) CRUD, RLS, ADR-009 semanticSearchEnabled=true rejection, FTS ranking & mute/visibility filtering', async () => {
      // ADR-009 rejects semanticSearchEnabled: true
      const adr009 = await call('feeds/configs/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          name: 'Forbidden Vector Feed',
          semanticSearchEnabled: true,
        },
      });
      assert.equal(adr009.status, 400);
      assert.equal(adr009.json.error, 'ADR_009_FTS_ONLY');

      // RLS: D cannot see A's private config via HTTP or direct SQL; A's public config visible unless A blocks D
      const configsD = await call('feeds/configs', { token: tokD });
      assert.equal(configsD.status, 200);
      const idsD = configsD.json.configs.map(c => c.id);
      assert.ok(idsD.includes(shared.publicFeedId));
      assert.equal(idsD.includes(shared.privateFeedId), false);

      const privConfigSqlD = await asAccount(
        D,
        'SELECT id FROM mf_community.feed_config WHERE id = $1',
        [shared.privateFeedId],
      );
      assert.equal(privConfigSqlD.rowCount, 0);

      await asAccount(A, 'INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)', [A, D]);
      try {
        const pubConfigBlocked = await asAccount(
          D,
          'SELECT id FROM mf_community.feed_config WHERE id = $1',
          [shared.publicFeedId],
        );
        assert.equal(pubConfigBlocked.rowCount, 0, 'Blocked creator public feed_config must be hidden');
      } finally {
        await asAccount(A, 'DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2', [A, D]);
      }

      // Non-owner B cannot update or delete A's feed config (RLS FOR UPDATE -> 403/404)
      const bUpd = await call('feeds/configs/upsert', {
        method: 'POST',
        token: tokB,
        body: { configId: shared.publicFeedId, name: 'Hijacked Feed' },
      });
      assert.ok([403, 404].includes(bUpd.status), `Expected 403 or 404, got ${bUpd.status}`);

      // D runs feeds/run with A's public weighted config (ftsWeight=4, followWeight=2, includeTags=['cinema']) + q=anamorphic
      // Note: D follows B & C from bulk-follow, let's also have D follow A so followWeight applies cleanly,
      // and ensure PRIVATE post by B is excluded even though D follows B!
      await asAccount(D, 'INSERT INTO mf_community.follow_edge (follower_id, target_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [D, A]);

      const runD = await call(`feeds/run?configId=${shared.publicFeedId}&q=anamorphic`, { token: tokD });
      assert.equal(runD.status, 200);
      const runIdsD = runD.json.items.map(i => i.id);
      assert.ok(runIdsD.includes(shared.postAId), 'FTS-matched PUBLIC post by A must appear');
      assert.ok(runIdsD.includes(shared.artPubId), 'FTS-matched PUBLISHED article by A must appear');
      assert.equal(runIdsD.includes(shared.postBPrivateId), false, 'PRIVATE post must be excluded from other viewers');
      assert.equal(runIdsD.includes(shared.artDraftId), false, 'DRAFT article must be excluded');
      // C (who does NOT follow B) must NOT see B's FOLLOWERS post
      const runC = await call(`feeds/run?configId=${shared.publicFeedId}&q=anamorphic`, { token: tokC });
      assert.equal(runC.status, 200);
      const runIdsC = runC.json.items.map(i => i.id);
      assert.equal(runIdsC.includes(shared.postBFollowersId), false, 'FOLLOWERS post must be excluded for non-follower C');

      // Muted thread excluded for C in feeds/run
      await asAccount(C, 'INSERT INTO mf_governance.thread_mute (account_id, root_post_id) VALUES ($1, $2)', [C, shared.postBPubId]);
      try {
        const runCMuted = await call(`feeds/run?configId=${shared.publicFeedId}`, { token: tokC });
        assert.equal(runCMuted.status, 200);
        assert.equal(runCMuted.json.items.some(i => i.id === shared.postBPubId), false, 'Muted thread must be excluded');
      } finally {
        await asAccount(C, 'DELETE FROM mf_governance.thread_mute WHERE account_id = $1 AND root_post_id = $2', [C, shared.postBPubId]);
      }
    });

    // ── 4. Search Operators & Trends ───────────────────────────────────────────
    await t.test('Search operators (from:, tag:, has:media, lang:, since:, until:), invalid dates, RLS/safety_block & distinct-author trends', async () => {
      // from:m6-alpha
      const sFrom = await call('search?q=from:m6-alpha');
      assert.equal(sFrom.status, 200);
      assert.ok(sFrom.json.posts.some(p => p.id === shared.postAId));
      assert.equal(sFrom.json.posts.some(p => p.id === shared.postBPubId), false);
      assert.ok(sFrom.json.articles.some(a => a.id === shared.artPubId));

      // tag:telugucinema
      const sTag = await call('search?q=tag:telugucinema');
      assert.equal(sTag.status, 200);
      assert.deepEqual(sTag.json.posts.map(p => p.id), [shared.postAId]);

      // has:media (via cleared attachment on postA & coverImageUrl on artPub; excludes text-only postBPub)
      const sMedia = await call('search?q=has:media');
      assert.equal(sMedia.status, 200);
      assert.ok(sMedia.json.posts.some(p => p.id === shared.postAId));
      assert.equal(sMedia.json.posts.some(p => p.id === shared.postBPubId), false);
      assert.ok(sMedia.json.articles.some(a => a.id === shared.artPubId));

      // lang:te
      const sLang = await call('search?q=lang:te');
      assert.equal(sLang.status, 200);
      assert.ok(sLang.json.posts.some(p => p.id === shared.postAId));
      assert.equal(sLang.json.posts.some(p => p.id === shared.postBPubId), false);

      // since:2026-01-01 until:2026-01-31 -> matches pre-seeded January post ONLY
      const sDate = await call('search?q=since:2026-01-01%20until:2026-01-31&type=posts');
      assert.equal(sDate.status, 200);
      assert.deepEqual(sDate.json.posts.map(p => p.id), [JAN_POST_ID]);

      // Invalid calendar date 2026-02-30 & since > until -> 400
      const badDate = await call('search?q=since:2026-02-30');
      assert.equal(badDate.status, 400);
      assert.equal(badDate.json.error, 'INVALID_SEARCH_DATE');

      const badRange = await call('search?q=since:2026-05-10%20until:2026-05-01');
      assert.equal(badRange.status, 400);
      assert.equal(badRange.json.error, 'INVALID_DATE_RANGE');

      // Unauthorized C cannot see B's FOLLOWERS or PRIVATE posts
      const sFromBravoC = await call('search?q=from:m6-bravo&type=posts', { token: tokC });
      assert.equal(sFromBravoC.status, 200);
      const bIdsSeenByC = sFromBravoC.json.posts.map(p => p.id);
      assert.equal(bIdsSeenByC.includes(shared.postBFollowersId), false);
      assert.equal(bIdsSeenByC.includes(shared.postBPrivateId), false);

      // safety_block between A and B hides A's posts, articles, packs, and from:m6-alpha from B (and vice versa)
      await asAccount(A, 'INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)', [A, B]);
      try {
        const bSearchAlpha = await call('search?q=from:m6-alpha&type=all', { token: tokB });
        assert.equal(bSearchAlpha.status, 200);
        assert.equal(bSearchAlpha.json.posts.length, 0);
        assert.equal(bSearchAlpha.json.articles.length, 0);
        assert.equal(bSearchAlpha.json.starterPacks.length, 0);
        assert.equal(bSearchAlpha.json.profiles.length, 0);

        const bSearchGeneric = await call('search?q=Hyderabad&type=all', { token: tokB });
        assert.equal(bSearchGeneric.json.posts.some(p => p.authorId === A), false);
        assert.equal(bSearchGeneric.json.articles.some(a => a.authorId === A), false);

        const aSearchBravo = await call('search?q=from:m6-bravo&type=all', { token: tokA });
        assert.equal(aSearchBravo.status, 200);
        assert.equal(aSearchBravo.json.posts.length, 0);
        assert.equal(aSearchBravo.json.starterPacks.length, 0);
        assert.equal(aSearchBravo.json.profiles.length, 0);
      } finally {
        await asAccount(A, 'DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2', [A, B]);
      }

      // Trends: 3 distinct authors (A already used #threeauthors; add C & D) vs 1-author spam burst (B posts 4x #onespam)
      for (const tok of [tokC, tokD]) {
        const r = await callFeed('feed/posts/create', {
          method: 'POST',
          token: tok,
          body: { body: 'Distinct author trend signal #threeauthors', visibility: 'PUBLIC' },
        });
        assert.equal(r.status, 201);
      }
      for (let i = 1; i <= 4; i += 1) {
        const r = await callFeed('feed/posts/create', {
          method: 'POST',
          token: tokB,
          body: { body: `Single author spam burst #onespam item ${i}`, visibility: 'PUBLIC' },
        });
        assert.equal(r.status, 201);
      }

      const trendsRes = await call('trends?windowHours=168&limit=10');
      assert.equal(trendsRes.status, 200);
      const threeIdx = trendsRes.json.trends.findIndex(tr => tr.tag === 'threeauthors');
      const spamIdx = trendsRes.json.trends.findIndex(tr => tr.tag === 'onespam');
      assert.ok(threeIdx !== -1 && spamIdx !== -1, 'Expected both #threeauthors and #onespam in trends');
      assert.equal(trendsRes.json.trends[threeIdx].distinctAuthors, 3);
      assert.equal(trendsRes.json.trends[spamIdx].distinctAuthors, 1);
      assert.ok(threeIdx < spamIdx, '3 distinct authors must outrank 1-author spam burst');

      // Trends exclude blocked authors for viewer D
      await asAccount(D, 'INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)', [D, B]);
      try {
        const trendsBlocked = await call('trends?windowHours=168&limit=10', { token: tokD });
        assert.equal(trendsBlocked.status, 200);
        assert.equal(trendsBlocked.json.trends.some(tr => tr.tag === 'onespam'), false);
      } finally {
        await asAccount(D, 'DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2', [D, B]);
      }
    });

    // ── 5. SafeLink, Rules, Short Links & Cursor ───────────────────────────────
    await t.test('SafeLink rules/MFA gate, SSRF blocking, userinfo/subdomain/removeRule, RLS non-leakage, short_link & syncSafeLinkCursor', async () => {
      // Unprivileged A denied GET/POST safelink/rules -> 403
      const aGetRules = await call('safelink/rules', { token: tokA });
      assert.equal(aGetRules.status, 403);
      const aPostRule = await call('safelink/rules', {
        method: 'POST',
        token: tokA,
        body: { eventType: 'addRule', url: 'evil.example.invalid', pattern: 'domain', action: 'block' },
      });
      assert.equal(aPostRule.status, 403);

      // Governance operator without MFA denied -> 403 MFA_STEP_UP_REQUIRED
      const noMfaRules = await call('safelink/rules', { token: tokGovNoMfa });
      assert.equal(noMfaRules.status, 403);
      assert.equal(noMfaRules.json.error, 'MFA_STEP_UP_REQUIRED');

      // Governance operator + fresh MFA lists seeded rules and adds warn / block / url-allow rules
      const govRulesInit = await call('safelink/rules', { token: tokGov });
      assert.equal(govRulesInit.status, 200);
      assert.ok(govRulesInit.json.rules.some(r => r.url === 'phishing.example.invalid' && r.action === 'block'));

      const addWarn = await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'addRule', url: 'sketchy.example.invalid', pattern: 'domain', action: 'warn', reason: 'Sketchy domain' },
      });
      assert.equal(addWarn.status, 201);

      const addSubBlock = await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'addRule', url: 'badzone.example.invalid', pattern: 'subdomain', action: 'block', reason: 'Blocked zone' },
      });
      assert.equal(addSubBlock.status, 201);

      const addUrlAllow = await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'addRule', url: 'https://badzone.example.invalid/safe-page', pattern: 'url', action: 'allow', reason: 'Safe allowlist exception' },
      });
      assert.equal(addUrlAllow.status, 201);
      const latestCursor = Number(addUrlAllow.json.rule.cursor);
      assert.ok(latestCursor > 2, 'safelink_cursor must advance');

      // SSRF blocking
      for (const ssrfUrl of [
        'http://127.0.0.1/admin',
        'http://10.0.0.1/internal',
        'http://169.254.169.254/latest/meta-data/',
        'http://100.64.0.1/cgnat',
        'http://0x7f000001/',
      ]) {
        const chk = await call('safelink/check', { method: 'POST', body: { url: ssrfUrl } });
        assert.equal(chk.status, 200);
        assert.equal(chk.json.allowed, false, `SSRF URL must be blocked: ${ssrfUrl}`);
        assert.equal(chk.json.riskLevel, 'BLOCKED');
      }

      // Userinfo stripping (`trusted.invalid@phishing.example.invalid`)
      const userinfoChk = await call('safelink/check', {
        method: 'POST',
        body: { url: 'https://trusted.invalid@phishing.example.invalid/login' },
      });
      assert.equal(userinfoChk.status, 200);
      assert.equal(userinfoChk.json.allowed, false);
      assert.equal(userinfoChk.json.action, 'block');

      // Dot-boundary subdomain matching & url > subdomain precedence
      const subHit = await call('safelink/check?u=' + encodeURIComponent('https://sub.badzone.example.invalid/path'));
      assert.equal(subHit.json.allowed, false);
      assert.equal(subHit.json.action, 'block');

      const boundaryMiss = await call('safelink/check?u=' + encodeURIComponent('https://notbadzone.example.invalid/path'));
      assert.equal(boundaryMiss.json.allowed, true);
      assert.equal(boundaryMiss.json.action, 'none');

      const urlOverride = await call('safelink/check?u=' + encodeURIComponent('https://badzone.example.invalid/safe-page'));
      assert.equal(urlOverride.json.allowed, true);
      assert.equal(urlOverride.json.action, 'allow');

      // removeRule supersession
      const beforeRemove = await call('safelink/check?u=' + encodeURIComponent('https://sketchy.example.invalid/x'));
      assert.equal(beforeRemove.json.action, 'warn');

      const remRule = await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'removeRule', url: 'sketchy.example.invalid', pattern: 'domain', action: 'warn', reason: 'Cleared' },
      });
      assert.equal(remRule.status, 201);

      const afterRemove = await call('safelink/check?u=' + encodeURIComponent('https://sketchy.example.invalid/x'));
      assert.equal(afterRemove.json.action, 'none');
      assert.equal(afterRemove.json.allowed, true);

      // Direct SQL mf_auth cannot read safelink_rule or safelink_cursor (0 rows)
      const directRules = await asAccount(A, 'SELECT * FROM mf_platform.safelink_rule');
      assert.equal(directRules.rowCount, 0);
      const directCursor = await asAccount(A, 'SELECT * FROM mf_platform.safelink_cursor');
      assert.equal(directCursor.rowCount, 0);

      // short_link rejects SSRF & blocked domains (400), creates WARN & SAFE, links/resolve returns without auto-redirect
      const ssrfShort = await call('links/create', {
        method: 'POST',
        token: tokA,
        body: { targetUrl: 'http://127.0.0.1:8080/secret' },
      });
      assert.equal(ssrfShort.status, 400);

      const blockedShort = await call('links/create', {
        method: 'POST',
        token: tokA,
        body: { targetUrl: 'https://phishing.example.invalid/trap' },
      });
      assert.equal(blockedShort.status, 400);
      assert.equal(blockedShort.json.error, 'SAFELINK_URL_BLOCKED');

      const warnShort = await call('links/create', {
        method: 'POST',
        token: tokA,
        body: { slug: 'm6-warn-link', targetUrl: 'https://caution.example.invalid/review' },
      });
      assert.equal(warnShort.status, 201);
      assert.equal(warnShort.json.link.riskLevel, 'WARN');

      const safeShort = await call('links/create', {
        method: 'POST',
        token: tokA,
        body: { slug: 'm6-safe-link', targetUrl: 'https://manfund.example/docs/lens' },
      });
      assert.equal(safeShort.status, 201);
      assert.equal(safeShort.json.link.riskLevel, 'SAFE');

      const resolveWarn = await call('links/resolve?slug=m6-warn-link');
      assert.equal(resolveWarn.status, 200);
      assert.equal(resolveWarn.json.riskLevel, 'WARN');
      assert.equal(resolveWarn.json.effectiveRisk, 'WARN');

      const resolveSafe = await call('links/resolve?slug=m6-safe-link');
      assert.equal(resolveSafe.status, 200);
      assert.equal(resolveSafe.json.riskLevel, 'SAFE');
      assert.equal(resolveSafe.json.effectiveRisk, 'SAFE');

      // Now block manfund.example via governance rule -> resolve returns BLOCK without HTTP redirect
      const blockCreatedTarget = await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'addRule', url: 'manfund.example', pattern: 'domain', action: 'block', reason: 'Post-creation block test' },
      });
      assert.equal(blockCreatedTarget.status, 201);
      const resolveNowBlocked = await call('links/resolve?slug=m6-safe-link');
      assert.equal(resolveNowBlocked.status, 200);
      assert.equal(resolveNowBlocked.json.effectiveRisk, 'BLOCKED');
      assert.equal(resolveNowBlocked.json.ruleAction, 'block');

      // Clean up rule so manfund.example isn't blocked afterwards
      await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'removeRule', url: 'manfund.example', pattern: 'domain', action: 'block' },
      });

      // PG19 SQL vs JS SafeLink regression 1: LIKE metacharacter escaping on subdomain rules (`_` must not match arbitrary char)
      const addUnderscoreSub = await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'addRule', url: 'a_b.example.invalid', pattern: 'subdomain', action: 'block', reason: 'LIKE escape test' },
      });
      assert.equal(addUnderscoreSub.status, 201);

      const hitUnderscoreSub = await call('safelink/check?u=' + encodeURIComponent('https://sub.a_b.example.invalid/path'));
      assert.equal(hitUnderscoreSub.status, 200);
      assert.equal(hitUnderscoreSub.json.allowed, false);
      assert.equal(hitUnderscoreSub.json.riskLevel, 'BLOCKED');
      assert.equal(hitUnderscoreSub.json.action, 'block');

      const missWildcardSub = await call('safelink/check?u=' + encodeURIComponent('https://sub.axb.example.invalid/path'));
      assert.equal(missWildcardSub.status, 200);
      assert.equal(missWildcardSub.json.allowed, true);
      assert.equal(missWildcardSub.json.action, 'none');

      // PG19 SQL vs JS SafeLink regression 2: url pattern trailing-slash & userinfo normalization + removeRule supersession
      const addSlashUrl = await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'addRule', url: 'https://slash-test.example.invalid', pattern: 'url', action: 'block', reason: 'Trailing slash test' },
      });
      assert.equal(addSlashUrl.status, 201);

      for (const variant of [
        'https://slash-test.example.invalid/',
        'https://u:p@slash-test.example.invalid/',
      ]) {
        const chkVariant = await call('safelink/check', { method: 'POST', body: { url: variant } });
        assert.equal(chkVariant.status, 200);
        assert.equal(chkVariant.json.allowed, false, `Expected ${variant} to be blocked`);
        assert.equal(chkVariant.json.riskLevel, 'BLOCKED');
        assert.equal(chkVariant.json.action, 'block');
      }

      const remSlashUrl = await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'removeRule', url: 'https://slash-test.example.invalid/', pattern: 'url', action: 'block', reason: 'Supersede with trailing slash' },
      });
      assert.equal(remSlashUrl.status, 201);

      const afterRemSlash = await call('safelink/check?u=' + encodeURIComponent('https://slash-test.example.invalid/'));
      assert.equal(afterRemSlash.status, 200);
      assert.equal(afterRemSlash.json.allowed, true);
      assert.equal(afterRemSlash.json.action, 'none');

      // PG19 SQL vs JS SafeLink regression 3: links/resolve downgrades WARN -> SAFE when url whitelist rule applies
      const whitelistShort = await call('links/create', {
        method: 'POST',
        token: tokA,
        body: { slug: 'm6-whitelist-link', targetUrl: 'https://caution.example.invalid/whitelist-test' },
      });
      assert.equal(whitelistShort.status, 201);
      assert.equal(whitelistShort.json.link.riskLevel, 'WARN');

      const addWhitelistRule = await call('safelink/rules', {
        method: 'POST',
        token: tokGov,
        body: { eventType: 'addRule', url: 'https://caution.example.invalid/whitelist-test', pattern: 'url', action: 'whitelist', reason: 'Whitelist specific caution path' },
      });
      assert.equal(addWhitelistRule.status, 201);

      const chkWhitelisted = await call('safelink/check?u=' + encodeURIComponent('https://caution.example.invalid/whitelist-test'));
      assert.equal(chkWhitelisted.status, 200);
      assert.equal(chkWhitelisted.json.allowed, true);
      assert.equal(chkWhitelisted.json.action, 'whitelist');
      assert.equal(chkWhitelisted.json.riskLevel, 'SAFE');

      const resolveWhitelisted = await call('links/resolve?slug=m6-whitelist-link');
      assert.equal(resolveWhitelisted.status, 200);
      assert.equal(resolveWhitelisted.json.ruleAction, 'whitelist');
      assert.equal(resolveWhitelisted.json.effectiveRisk, 'SAFE');

      // syncSafeLinkCursor with mf_processor updates safelink_cursor; mf_auth is denied
      const synced = await syncSafeLinkCursor(db.workerPool, { cursor: String(latestCursor + 10) });
      assert.equal(Number(synced.cursor), latestCursor + 10);

      await assert.rejects(
        () => asAccount(A, "SELECT mf_platform.sync_safelink_cursor('999')"),
        err => err.code === '42501',
      );
    });

    // ── 6. OG PNG Cards, Avatar Sensitivity & oEmbed ───────────────────────────
    await t.test('OG PNG cards (1200x630), sensitive/gov-labeled avatar hiding & self-unmark guard, and oEmbed strict PUBLIC/PUBLISHED', async () => {
      // Valid 1200x630 PNG for public pack, collection, article, post
      for (const q of [
        `kind=starter_pack&slug=${encodeURIComponent(shared.packSlug)}`,
        `kind=collection&id=${shared.pubColId}`,
        `kind=article&slug=${encodeURIComponent(shared.artPubSlug)}`,
        `kind=post&id=${shared.postAId}`,
      ]) {
        const ogRes = await call(`og-card?${q}`);
        assert.equal(ogRes.status, 200, `Expected 200 for og-card?${q}`);
        assert.equal(ogRes.contentType, 'image/png');
        assertValidPng1200x630(ogRes.buf);
      }

      // 404 for private collection & draft article & blocked target
      const ogPrivCol = await call(`og-card?kind=collection&id=${shared.privColId}`);
      assert.equal(ogPrivCol.status, 404);
      const ogDraftArt = await call(`og-card?kind=article&slug=${encodeURIComponent(shared.artDraftSlug)}`);
      assert.equal(ogDraftArt.status, 404);

      await asAccount(A, 'INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)', [A, D]);
      try {
        const ogBlockedPack = await call(`og-card?kind=starter_pack&slug=${encodeURIComponent(shared.packSlug)}`, { token: tokD });
        assert.equal(ogBlockedPack.status, 404);
      } finally {
        await asAccount(A, 'DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2', [A, D]);
      }

      // Avatar hiding: B self-marks sensitive, GOV labels C, C cannot clear GOV label
      const ogBefore = await call(`og-card?kind=starter_pack&slug=${encodeURIComponent(shared.packSlug)}`);
      assert.equal(ogBefore.headers.get('x-mf-hidden-avatars'), '0');

      const selfSensB = await call('og-card/self-sensitivity', {
        method: 'POST',
        token: tokB,
        body: { sensitive: true },
      });
      assert.equal(selfSensB.status, 200);
      assert.equal(selfSensB.json.sensitive, true);

      const ogAfterB = await call(`og-card?kind=starter_pack&slug=${encodeURIComponent(shared.packSlug)}`);
      assert.equal(ogAfterB.status, 200);
      assertValidPng1200x630(ogAfterB.buf);
      assert.equal(Number(ogAfterB.headers.get('x-mf-hidden-avatars')), 1);

      // Unprivileged A denied og-card/labels -> 403
      const aLabelDeny = await call('og-card/labels', {
        method: 'POST',
        token: tokA,
        body: { op: 'issue', accountId: C, labelVal: 'sensitive', reason: 'Unauthorized' },
      });
      assert.equal(aLabelDeny.status, 403);

      // GOV issues sensitive label on C -> C cannot self-clear it
      const govLabelC = await call('og-card/labels', {
        method: 'POST',
        token: tokGov,
        body: { op: 'issue', accountId: C, labelVal: 'sensitive', reason: 'Governance sensitivity label' },
      });
      assert.equal(govLabelC.status, 200);
      assert.equal(govLabelC.json.active, true);

      const cClearAttempt = await call('og-card/self-sensitivity', {
        method: 'POST',
        token: tokC,
        body: { sensitive: false },
      });
      assert.equal(cClearAttempt.status, 200);
      assert.equal(cClearAttempt.json.sensitive, true, 'Self-unmark must not clear governance-issued label');
      assert.equal(cClearAttempt.json.governanceLocked, true);

      const ogAfterBC = await call(`og-card?kind=starter_pack&slug=${encodeURIComponent(shared.packSlug)}`);
      assert.equal(Number(ogAfterBC.headers.get('x-mf-hidden-avatars')), 2);

      // oEmbed: <iframe> ONLY for /post/<uuid>, escaped <blockquote> + <a> for articles/packs/collections, 404 for private/draft/followers even with owner token
      const webOrigin = process.env.PUBLIC_WEB_ORIGIN || 'http://127.0.0.1:3000';

      const oePost = await call(`oembed?url=${encodeURIComponent(`${webOrigin}/post/${shared.postAId}`)}`);
      assert.equal(oePost.status, 200);
      assert.equal(oePost.json.type, 'rich');
      assert.match(oePost.json.html, /^<iframe\b[^>]*\/embed\/post\//);

      for (const path of [
        `/articles/${shared.artPubSlug}`,
        `/starter-packs/${shared.packSlug}`,
        `/collections/${shared.pubColId}`,
      ]) {
        const oe = await call(`oembed?url=${encodeURIComponent(`${webOrigin}${path}`)}`);
        assert.equal(oe.status, 200, `Expected 200 for oembed ${path}`);
        assert.match(oe.json.html, /^<blockquote class="manfund-embed">/);
        assert.match(oe.json.html, /<a href=/);
        assert.doesNotMatch(oe.json.html, /<iframe\b/i);
      }

      for (const [privPath, ownerTok] of [
        [`/collections/${shared.privColId}`, tokA],
        [`/articles/${shared.artDraftSlug}`, tokA],
        [`/post/${shared.postBFollowersId}`, tokB],
      ]) {
        const oePriv = await call(`oembed?url=${encodeURIComponent(`${webOrigin}${privPath}`)}`, { token: ownerTok });
        assert.equal(oePriv.status, 404, `oEmbed must return 404 for non-public ${privPath} even with owner auth`);
      }
    });

    // ── 7. Worker & Realtime (NOTIFY + hydrate_realtime_event) ─────────────────
    await t.test('Realtime pg_notify triggers & hydrate_realtime_event for starter_pack and curated_collection', async () => {
      const startIdx = rawNotifies.length;

      const rtPackRes = await call('starter-packs/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          slug: 'm6-rt-pack',
          title: 'Realtime Pack Initial',
          memberHandles: ['m6-bravo'],
        },
      });
      assert.equal(rtPackRes.status, 201);
      const rtPackId = rtPackRes.json.starterPack.id;

      const rtPackUpd = await call('starter-packs/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          packId: rtPackId,
          slug: 'm6-rt-pack',
          title: 'Realtime Pack Updated',
          memberHandles: ['m6-bravo', 'm6-charlie'],
        },
      });
      assert.equal(rtPackUpd.status, 200);

      const rtColPriv = await call('collections/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Realtime Private Collection',
          slug: 'm6-rt-priv-col',
          visibility: 'private',
        },
      });
      assert.equal(rtColPriv.status, 201);
      const rtColId = rtColPriv.json.collection.id;

      // Wait briefly for LISTEN delivery
      await new Promise(resolve => setTimeout(resolve, 150));

      const slice = rawNotifies.slice(startIdx);
      const packInsert = slice.find(n => n.table === 'mf_community.starter_pack' && n.id === rtPackId && n.op === 'INSERT');
      const packUpdate = slice.find(n => n.table === 'mf_community.starter_pack' && n.id === rtPackId && n.op === 'UPDATE');
      const colInsert = slice.find(n => n.table === 'mf_community.curated_collection' && n.id === rtColId && n.op === 'INSERT');

      assert.ok(packInsert, 'Expected pg_notify for starter_pack INSERT');
      assert.equal(packInsert.event, 'starter_pack.created');
      assert.equal(packInsert.recipientIds, null);

      assert.ok(packUpdate, 'Expected pg_notify for starter_pack UPDATE');
      assert.equal(packUpdate.event, 'starter_pack.updated');

      assert.ok(colInsert, 'Expected pg_notify for curated_collection INSERT');
      assert.equal(colInsert.event, 'collection.created');
      assert.deepEqual(colInsert.recipientIds, [A], 'Private collection NOTIFY must be scoped to owner');

      // hydrate_realtime_event via mf_processor
      const { rows: [hydPack] } = await db.workerPool.query(
        `SELECT mf_platform.hydrate_realtime_event('mf_community.starter_pack', $1::uuid) AS data`,
        [rtPackId],
      );
      assert.equal(hydPack.data.title, 'Realtime Pack Updated');

      const { rows: [hydCol] } = await db.workerPool.query(
        `SELECT mf_platform.hydrate_realtime_event('mf_community.curated_collection', $1::uuid) AS data`,
        [rtColId],
      );
      assert.equal(hydCol.data.visibility, 'private');
      assert.deepEqual(hydCol.data.recipientIds, [A]);

      // mf_auth denied executing hydrate_realtime_event
      await assert.rejects(
        () => asAccount(A, `SELECT mf_platform.hydrate_realtime_event('mf_community.starter_pack', $1::uuid)`, [rtPackId]),
        err => err.code === '42501',
      );
    });
  } finally {
    await api.close();
  }
});
