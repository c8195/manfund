import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { computeWebSocketAccept } from '../apps/realtime/src/hub.mjs';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { sweepExpiredPolls } from '../packages/community/scheduled-post-worker.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000008a1';
const B = '00000000-0000-4000-8000-0000000008b2';
const C = '00000000-0000-4000-8000-0000000008c3';
const D = '00000000-0000-4000-8000-0000000008d4';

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

function encodeClientWsFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = data.length;
  const firstByte = 0x80 | (opcode & 0x0f);
  let header;
  if (len < 126) {
    header = Buffer.from([firstByte, 0x80 | len]);
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = firstByte;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = firstByte;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const maskKey = randomBytes(4);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) masked[i] = data[i] ^ maskKey[i & 3];
  return Buffer.concat([header, maskKey, masked]);
}

async function connectWs({ port, ticket, origin = ALLOWED_ORIGIN, timeoutMs = 5000 }) {
  const socket = net.createConnection({ host: '127.0.0.1', port });
  socket.on('error', () => {});
  await once(socket, 'connect');

  const wsKey = randomBytes(16).toString('base64');
  socket.write([
    `GET /api/v1/realtime/ws?ticket=${encodeURIComponent(ticket)} HTTP/1.1`,
    `Host: 127.0.0.1:${port}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${wsKey}`,
    'Sec-WebSocket-Version: 13',
    `Origin: ${origin}`,
  ].join('\r\n') + '\r\n\r\n');

  let rawBuf = Buffer.alloc(0);
  let upgraded = false;
  let fragOpcode = null;
  let fragChunks = [];
  const events = [];
  const waiters = new Set();

  const parseFrames = () => {
    while (rawBuf.length >= 2) {
      const b0 = rawBuf[0];
      const b1 = rawBuf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (rawBuf.length < 4) return;
        len = rawBuf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (rawBuf.length < 10) return;
        len = Number(rawBuf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (rawBuf.length < offset + maskLen + len) return;
      let payload = rawBuf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const key = rawBuf.subarray(offset, offset + 4);
        const out = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i += 1) out[i] = payload[i] ^ key[i & 3];
        payload = out;
      }
      rawBuf = rawBuf.subarray(offset + maskLen + len);

      if (opcode === 0x8) {
        socket.end();
        continue;
      }
      if (opcode === 0x9) {
        if (!socket.destroyed) socket.write(encodeClientWsFrame(0xA, payload));
        continue;
      }
      if (opcode === 0xA) continue;

      let fullPayload = payload;
      let effOpcode = opcode;
      if (opcode === 0x0) {
        fragChunks.push(payload);
        if (!fin) continue;
        fullPayload = Buffer.concat(fragChunks);
        effOpcode = fragOpcode;
        fragOpcode = null;
        fragChunks = [];
      } else if (!fin) {
        fragOpcode = opcode;
        fragChunks = [payload];
        continue;
      }

      if (effOpcode === 0x1) {
        try {
          const parsed = JSON.parse(fullPayload.toString('utf8'));
          events.push(parsed);
          for (const w of waiters) w();
        } catch {
          // ignore non-json
        }
      }
    }
  };

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('WS handshake timeout'));
    }, timeoutMs);
    socket.on('data', chunk => {
      rawBuf = Buffer.concat([rawBuf, chunk]);
      if (!upgraded) {
        const hdrEnd = rawBuf.indexOf('\r\n\r\n');
        if (hdrEnd === -1) return;
        const hdrText = rawBuf.subarray(0, hdrEnd).toString('latin1');
        rawBuf = rawBuf.subarray(hdrEnd + 4);
        const [statusLine, ...headerLines] = hdrText.split('\r\n');
        const statusCode = Number.parseInt(statusLine.split(' ')[1] || '0', 10);
        const resHeaders = {};
        for (const line of headerLines) {
          const idx = line.indexOf(':');
          if (idx > 0) resHeaders[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
        }
        clearTimeout(timer);
        assert.equal(statusCode, 101);
        assert.equal(resHeaders['sec-websocket-accept'], computeWebSocketAccept(wsKey));
        upgraded = true;
        parseFrames();
        resolve();
        return;
      }
      parseFrames();
    });
    socket.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });

  let readCursor = 0;
  return {
    events,
    async waitForEvent(predicate, waitMs = timeoutMs) {
      const scan = () => {
        for (let i = readCursor; i < events.length; i += 1) {
          if (predicate(events[i])) {
            readCursor = i + 1;
            return events[i];
          }
        }
        return null;
      };
      const hit = scan();
      if (hit) return hit;
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`Timed out waiting for WS event after ${waitMs}ms. Seen: ${JSON.stringify(events.slice(readCursor))}`));
        }, waitMs);
        const check = () => {
          const found = scan();
          if (found) {
            clearTimeout(timer);
            waiters.delete(check);
            resolve(found);
          }
        };
        waiters.add(check);
      });
    },
    async close() {
      if (!socket.destroyed) {
        try {
          const buf = Buffer.allocUnsafe(2);
          buf.writeUInt16BE(1000, 0);
          socket.write(encodeClientWsFrame(0x8, buf));
          socket.end();
        } catch {
          // ignore
        }
        await new Promise(resolve => {
          if (socket.destroyed) return resolve();
          const tmr = setTimeout(() => {
            socket.destroy();
            resolve();
          }, 200);
          socket.once('close', () => {
            clearTimeout(tmr);
            resolve();
          });
        });
      }
    },
  };
}

test('Milestone M4 PG19 integration: Social Feed v2, threads, attachments, quotes, threadgates, polls, RLS, realtime', async t => {
  const db = await localPostgres(t, { auth: true });
  assert.equal(fixtureDb, 'manfund_synthetic');

  const tokA = randomBytes(24).toString('base64url');
  const tokB = randomBytes(24).toString('base64url');
  const tokC = randomBytes(24).toString('base64url');
  const tokD = randomBytes(24).toString('base64url');
  const shas = Object.fromEntries(
    Object.entries({ A: tokA, B: tokB, C: tokC, D: tokD }).map(([k, v]) => [k, createHash('sha256').update(v).digest('hex')]),
  );

  const clearedPortfolioId = randomUUID();
  const clearedMediaId = randomUUID();
  const pendingPortfolioId = randomUUID();
  const pendingMediaId = randomUUID();

  db.stop();
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('${A}', 'm4-a@example.invalid', now(), now(), true),
      ('${B}', 'm4-b@example.invalid', now(), now(), true),
      ('${C}', 'm4-c@example.invalid', now(), now(), true),
      ('${D}', 'm4-d@example.invalid', now(), now(), true);

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('${ISSUER}', 'm4-sub-a', '${A}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm4-sub-b', '${B}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm4-sub-c', '${C}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm4-sub-d', '${D}', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at) VALUES
      ('${randomUUID()}', '${A}', 'dev-m4-a', 1, decode('${shas.A}', 'hex'), '${ISSUER}', 'm4-sub-a', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${B}', 'dev-m4-b', 1, decode('${shas.B}', 'hex'), '${ISSUER}', 'm4-sub-b', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${C}', 'dev-m4-c', 1, decode('${shas.C}', 'hex'), '${ISSUER}', 'm4-sub-c', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${D}', 'dev-m4-d', 1, decode('${shas.D}', 'hex'), '${ISSUER}', 'm4-sub-d', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical) VALUES
      ('${A}', 'm4-alpha'),
      ('${B}', 'm4-bravo'),
      ('${C}', 'm4-charlie'),
      ('${D}', 'm4-delta');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio) VALUES
      ('${A}', 'Alpha Director', 'Synthetic M4 A'),
      ('${B}', 'Bravo DP', 'Synthetic M4 B'),
      ('${C}', 'Charlie Editor', 'Synthetic M4 C'),
      ('${D}', 'Delta Producer', 'Synthetic M4 D');

    INSERT INTO mf_profile.portfolio_item (id, account_id, title, rights_declared, scan_status, preview_allowed) VALUES
      ('${clearedPortfolioId}', '${A}', 'Cleared Still', true, 'CLEAN', true),
      ('${pendingPortfolioId}', '${A}', 'Quarantine Still', true, 'PENDING', false);

    INSERT INTO mf_uploads.media_object (
      id, owner_id, bucket, object_key, original_sha256, derivative_sha256,
      scan_status, metadata_stripped, byte_size, portfolio_id, derivative_bytes
    ) VALUES
      ('${clearedMediaId}', '${A}', 'CLEARED', 'm4/cleared-still.png', '${VALID_PNG_SHA256}', '${VALID_PNG_SHA256}',
       'CLEARED', true, ${VALID_PNG_BYTES.length}, '${clearedPortfolioId}', decode('${VALID_PNG_BYTES.toString('hex')}', 'hex')),
      ('${pendingMediaId}', '${A}', 'QUARANTINE', 'm4/pending-still.png', '${VALID_PNG_SHA256}', NULL,
       'PENDING_SCAN', false, ${VALID_PNG_BYTES.length}, '${pendingPortfolioId}', NULL);
  `);
  db.start();

  const api = await startApi({ port: 0, authPool: db.authPool });
  const base = `${await api.getUrl()}/api/v1/community/`;
  const supersetBase = `${await api.getUrl()}/api/v1/superset/`;

  const gateway = await startRealtimeGateway({
    host: '127.0.0.1',
    port: 0,
    allowedOrigins: [ALLOWED_ORIGIN],
    authPool: db.authPool,
    workerPool: db.workerPool,
    pgConfig: {
      host: db.workerPool.options.host,
      port: db.workerPool.options.port,
      database: fixtureDb,
      user: 'mf_processor',
      ssl: false,
    },
    authCheckIntervalMs: 5000,
  });
  const rtPort = gateway.port;

  try {
    const call = async (route, { method = 'GET', token, body } = {}) => {
      const res = await fetch(base + route, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      return { status: res.status, json };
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

    const openWs = async (subTest, token) => {
      const tRes = await fetch(supersetBase + 'realtime/ticket', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, origin: ALLOWED_ORIGIN, 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(tRes.status, 201);
      const { ticket } = await tRes.json();
      const ws = await connectWs({ port: rtPort, ticket });
      await ws.waitForEvent(e => e.event === 'connected');
      subTest.after(() => ws.close());
      return ws;
    };

    // ── 1. 0052 Forced RLS & mf_auth vs mf_processor Role Separation ───────────
    await t.test('0052 forced RLS (poll_skip isolation, quote_post_read, threadgate_write, revision immutability) and role separation', async () => {
      for (const tbl of ['feed_post_revision', 'feed_post_attachment', 'feed_like', 'feed_repost', 'poll_skip']) {
        const rlsCheck = await db.pool.query(
          `SELECT relrowsecurity, relforcerowsecurity
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'mf_community' AND c.relname = $1`,
          [tbl],
        );
        assert.equal(rlsCheck.rows[0]?.relrowsecurity, true, `${tbl} must enable RLS`);
        assert.equal(rlsCheck.rows[0]?.relforcerowsecurity, true, `${tbl} must FORCE RLS`);
      }

      // mf_auth cannot invoke mf_processor-only sweep_expired_polls()
      await assert.rejects(
        () => db.authPool.query('SELECT mf_community.sweep_expired_polls()'),
        /permission denied/i,
      );

      // Create a post and poll by A
      const postRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'RLS test root post for M4 checks' },
      });
      assert.equal(postRes.status, 201);
      const postId = postRes.json.post.id;

      const pollRes = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: { question: 'RLS test poll question?', pollType: 'single', options: ['Yes', 'No'], postId },
      });
      assert.equal(pollRes.status, 201);
      const pollId = pollRes.json.poll.id;

      // B skips poll; A cannot read or mutate B's poll_skip row under mf_auth
      const skipB = await call('feed/polls/skip', { method: 'POST', token: tokB, body: { pollId } });
      assert.equal(skipB.status, 200);

      const leakCheck = await asAccount(
        A,
        'SELECT poll_id, voter_id FROM mf_community.poll_skip WHERE poll_id = $1',
        [pollId],
      );
      assert.equal(leakCheck.rowCount, 0, 'poll_skip RLS must isolate skips to voter_id only');

      await assert.rejects(
        () => asAccount(A, 'INSERT INTO mf_community.poll_skip (poll_id, voter_id) VALUES ($1, $2)', [pollId, C]),
        /row-level security/i,
      );

      // threadgate_write RLS: B cannot write threadgate on A's post
      await assert.rejects(
        () => asAccount(
          B,
          `INSERT INTO mf_community.threadgate_policy (post_id, owner_id, reply_scope) VALUES ($1, $2, 'NONE')`,
          [postId, B],
        ),
        /row-level security/i,
      );

      // feed_post_revision immutability: mf_auth has no UPDATE/DELETE privilege and immutable trigger exists
      await assert.rejects(
        () => asAccount(A, `UPDATE mf_community.feed_post_revision SET body = 'tampered' WHERE post_id = $1`, [postId]),
        /permission denied|IMMUTABLE_REVISION_LEDGER/i,
      );
      await assert.rejects(
        () => asAccount(A, `DELETE FROM mf_community.feed_post_revision WHERE post_id = $1`, [postId]),
        /permission denied|IMMUTABLE_REVISION_LEDGER/i,
      );
      const revTrig = await asAccount(
        A,
        `SELECT p.prosrc FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
         WHERE t.tgrelid = 'mf_community.feed_post_revision'::regclass AND NOT t.tgisinternal`,
      );
      assert.ok(revTrig.rows.some(r => String(r.prosrc).includes('IMMUTABLE_REVISION_LEDGER')));

      // quote_post_read RLS: MANUAL approval creates PENDING quote visible ONLY to quoting author (B) and quoted author (A), NOT C
      await call('feed/threadgate', {
        method: 'POST',
        token: tokA,
        body: { postId, replyScope: 'EVERYONE', allowQuotes: true, quoteApprovalMode: 'MANUAL' },
      });
      const qManual = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Quoting with manual approval', quotedPostId: postId },
      });
      assert.equal(qManual.status, 201);
      assert.equal(qManual.json.post.quote.consentStatus, 'PENDING');

      const seenByA = await asAccount(A, 'SELECT id FROM mf_community.quote_post WHERE quoted_post_id = $1', [postId]);
      const seenByB = await asAccount(B, 'SELECT id FROM mf_community.quote_post WHERE quoted_post_id = $1', [postId]);
      const seenByC = await asAccount(C, 'SELECT id FROM mf_community.quote_post WHERE quoted_post_id = $1', [postId]);
      assert.equal(seenByA.rowCount, 1);
      assert.equal(seenByB.rowCount, 1);
      assert.equal(seenByC.rowCount, 0);
    });

    // ── 2. 3-Post Thread, >4 Gallery Attachments, Edit History, Soft-Delete Tombstone ──
    await t.test('3-post atomic thread, >4 gallery attachments + get_cleared_attachment_preview, immutable edit history, soft-delete bookmark tombstone', async () => {
      // Reject unsafe SSRF link card URL
      const badAttach = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: {
          body: 'Post with unsafe link card',
          attachments: [{ attachmentKind: 'LINK_CARD', url: 'http://127.0.0.1/secret', altText: 'Unsafe' }],
        },
      });
      assert.equal(badAttach.status, 400);

      // 3-post atomic thread with 5 (>4) attachments on post 0
      const threadRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: {
          posts: [
            {
              body: 'Thread 1/3: Behind the scenes on #IndieFilm with @m4-bravo',
              contentWarning: 'Light rig diagram',
              language: 'en',
              attachments: [
                { attachmentKind: 'IMAGE', portfolioItemId: clearedPortfolioId, altText: 'Cleared still frame', sortOrder: 0 },
                { attachmentKind: 'IMAGE', portfolioItemId: pendingPortfolioId, altText: 'Pending quarantine frame', sortOrder: 1 },
                { attachmentKind: 'LINK_CARD', url: 'https://manfund.example/callsheet', altText: 'Call sheet', sortOrder: 2 },
                { attachmentKind: 'LINK_CARD', url: 'https://manfund.example/lookbook', altText: 'Lookbook', sortOrder: 3 },
                { attachmentKind: 'LINK_CARD', url: 'https://manfund.example/credits', altText: 'Credits', sortOrder: 4 },
              ],
            },
            { body: 'Thread 2/3: Camera package notes #Anamorphic' },
            { body: 'Thread 3/3: Sound stage wrap notes' },
          ],
        },
      });
      assert.equal(threadRes.status, 201);
      assert.equal(threadRes.json.posts.length, 3);
      const [p1, p2, p3] = threadRes.json.posts;
      assert.equal(p1.threadPosition, 0);
      assert.equal(p2.threadPosition, 1);
      assert.equal(p3.threadPosition, 2);
      assert.equal(p2.rootPostId, p1.id);
      assert.equal(p3.rootPostId, p1.id);
      assert.equal(p2.replyToPostId, p1.id);
      assert.equal(p3.replyToPostId, p2.id);
      assert.ok(p1.hashtags.includes('indiefilm'));
      assert.ok(p1.mentionAccountIds.includes(B));

      // Verify >4 gallery attachments, ALT text, ordering, and get_cleared_attachment_preview
      assert.equal(p1.attachments.length, 5);
      assert.equal(p1.attachments.every(a => a.isGalleryPromoted === true), true);
      assert.deepEqual(p1.attachments.map(a => a.sortOrder), [0, 1, 2, 3, 4]);
      assert.equal(p1.attachments[0].altText, 'Cleared still frame');

      const clearedAttId = p1.attachments[0].id;
      const pendingAttId = p1.attachments[1].id;
      const clearedPreview = await asAccount(
        B,
        'SELECT mf_community.get_cleared_attachment_preview($1) AS preview',
        [clearedAttId],
      );
      assert.match(String(clearedPreview.rows[0]?.preview || ''), /^data:image\/png;base64,/);

      const pendingPreview = await asAccount(
        B,
        'SELECT mf_community.get_cleared_attachment_preview($1) AS preview',
        [pendingAttId],
      );
      assert.equal(pendingPreview.rows[0]?.preview, null, 'Quarantined/pending media must never return preview bytes');

      // Edit p1 -> immutable revision ledger records rev 1 + rev 2
      const editRes = await call('feed/posts/edit', {
        method: 'POST',
        token: tokA,
        body: { postId: p1.id, body: 'Thread 1/3 (edited): Updated #IndieFilm notes @m4-bravo' },
      });
      assert.equal(editRes.status, 200);
      assert.equal(editRes.json.post.revision, 2);
      assert.ok(editRes.json.post.editedAt);

      const revsRes = await call(`feed/posts/revisions?postId=${p1.id}`, { token: tokB });
      assert.equal(revsRes.status, 200);
      assert.equal(revsRes.json.revisions.length, 2);
      assert.deepEqual(revsRes.json.revisions.map(r => r.revision), [2, 1]);
      assert.match(revsRes.json.revisions[1].body, /Behind the scenes/);

      // User B bookmarks p1, then A soft-deletes p1 -> /bookmarks retains { deleted: true } tombstone
      const bmOn = await call('feed/bookmarks/toggle', { method: 'POST', token: tokB, body: { postId: p1.id } });
      assert.equal(bmOn.status, 200);
      assert.equal(bmOn.json.saved, true);

      const delRes = await call('feed/posts/delete', { method: 'POST', token: tokA, body: { postId: p1.id } });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.json.deleted, true);

      const fetchDeleted = await call(`feed/post?postId=${p1.id}`, { token: tokB });
      assert.equal(fetchDeleted.status, 404);

      const bmList = await call('feed/bookmarks', { token: tokB });
      assert.equal(bmList.status, 200);
      const tombstone = bmList.json.bookmarks.find(bm => bm.postId === p1.id);
      assert.ok(tombstone, 'Bookmark entry must persist after soft-delete');
      assert.equal(tombstone.deleted, true);
    });

    // ── 3. Threadgate Enforcement (403) & Forged rootPostId Protection ─────────
    await t.test('threadgate enforcement (FOLLOWERS/MENTIONED/NONE -> 403), legacy community/comments, and forged rootPostId bypass block', async () => {
      // C follows A; B does not
      await call('follow', { method: 'POST', token: tokC, body: { targetId: A } });

      const publicOther = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Unrelated open post by A' },
      });
      const openPostId = publicOther.json.post.id;

      const gated = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: {
          body: 'Gated root post mentioning @m4-bravo only',
          threadgate: { replyScope: 'FOLLOWERS', allowQuotes: true },
        },
      });
      assert.equal(gated.status, 201);
      const gatedId = gated.json.post.id;

      // FOLLOWERS: non-follower B denied (403) on /feed/posts/create and legacy /community/comments
      const bFollowDeny = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Non-follower reply', replyToPostId: gatedId },
      });
      assert.equal(bFollowDeny.status, 403);
      assert.equal(bFollowDeny.json.error, 'THREADGATE_REPLY_DENIED');

      const bLegacyDeny = await call('comments', {
        method: 'POST',
        token: tokB,
        body: { postId: gatedId, body: 'Legacy comment attempt' },
      });
      assert.equal(bLegacyDeny.status, 403);

      // Forged rootPostId pointing to openPostId cannot bypass parent's threadgate
      const forgedRootDeny = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Bypass attempt', replyToPostId: gatedId, rootPostId: openPostId },
      });
      assert.equal(forgedRootDeny.status, 403);
      assert.equal(forgedRootDeny.json.error, 'THREADGATE_REPLY_DENIED');

      // Follower C allowed
      const cFollowOk = await call('feed/posts/create', {
        method: 'POST',
        token: tokC,
        body: { body: 'Follower reply from C', replyToPostId: gatedId, rootPostId: openPostId },
      });
      assert.equal(cFollowOk.status, 201);
      assert.equal(cFollowOk.json.post.rootPostId, gatedId, 'Server must overwrite rootPostId from parent');

      // Switch to MENTIONED: B is mentioned, C is not
      const setMentioned = await call('feed/threadgate', {
        method: 'POST',
        token: tokA,
        body: { postId: gatedId, replyScope: 'MENTIONED' },
      });
      assert.equal(setMentioned.status, 200);

      const cMentionDeny = await call('feed/posts/create', {
        method: 'POST',
        token: tokC,
        body: { body: 'Unmentioned reply from C', replyToPostId: gatedId },
      });
      assert.equal(cMentionDeny.status, 403);
      assert.equal(cMentionDeny.json.error, 'THREADGATE_REPLY_DENIED');

      const bMentionOk = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Mentioned reply from B', replyToPostId: gatedId },
      });
      assert.equal(bMentionOk.status, 201);

      // Switch to NONE: B denied (403), author A allowed self-thread
      await call('feed/threadgate', {
        method: 'POST',
        token: tokA,
        body: { postId: gatedId, replyScope: 'NONE' },
      });
      const bNoneDeny = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Closed thread reply attempt', replyToPostId: gatedId },
      });
      assert.equal(bNoneDeny.status, 403);

      const aSelfReply = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Author self-thread continuation', replyToPostId: gatedId },
      });
      assert.equal(aSelfReply.status, 201);
    });

    // ── 4. FEP-044f Quote State Machine + Live WS quote.detached ──────────────
    await t.test('FEP-044f quote creation, author detach, quoting-author re-approve 403, and live WS quote.detached even with safety_block', async st => {
      const wsB = await openWs(st, tokB);
      const wsC = await openWs(st, tokC);

      // Quote-disabled post blocks quotes (403 QUOTE_NOT_ALLOWED)
      const noQuotePost = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Quotes disabled post', threadgate: { replyScope: 'EVERYONE', allowQuotes: false } },
      });
      const denyQuote = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Trying to quote disabled post', quotedPostId: noQuotePost.json.post.id },
      });
      assert.equal(denyQuote.status, 403);
      assert.equal(denyQuote.json.error, 'QUOTE_NOT_ALLOWED');

      // Quote-enabled post -> B quotes it -> live quote.created -> A blocks B -> A detaches -> wsB & wsC still receive quote.detached live!
      const quotable = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Original scene breakdown by Alpha' },
      });
      assert.equal(quotable.status, 201);
      const quotedId = quotable.json.post.id;

      const quotingRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Bravo quoting Alpha scene breakdown', quotedPostId: quotedId },
      });
      assert.equal(quotingRes.status, 201);
      const quotingPost = quotingRes.json.post;
      const quoteId = quotingPost.quote.id;
      assert.equal(quotingPost.quote.consentStatus, 'APPROVED');
      assert.equal(quotingPost.quote.quotedPost.body, 'Original scene breakdown by Alpha');

      await wsC.waitForEvent(e => e.event === 'quote.created' && e.payload?.id === quoteId);

      // Now A safety-blocks B; detaching must STILL deliver quote.detached to wsB & wsC (authorId = null)
      await asAccount(A, 'INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)', [A, B]);

      const detachRes = await call('feed/quotes/detach', {
        method: 'POST',
        token: tokA,
        body: { quoteId },
      });
      assert.equal(detachRes.status, 200);
      assert.equal(detachRes.json.quote.consentStatus, 'DETACHED_BY_AUTHOR');

      const [evB, evC] = await Promise.all([
        wsB.waitForEvent(e => e.event === 'quote.detached' && e.payload?.id === quoteId),
        wsC.waitForEvent(e => e.event === 'quote.detached' && e.payload?.id === quoteId),
      ]);
      assert.equal(evB.payload.consentStatus, 'DETACHED_BY_AUTHOR');
      assert.equal(evC.payload.consentStatus, 'DETACHED_BY_AUTHOR');

      // Quoting author B is strictly forbidden (403) from re-approving detached quote
      const reApproveDeny = await call('feed/quotes/approve', {
        method: 'POST',
        token: tokB,
        body: { quoteId },
      });
      assert.equal(reApproveDeny.status, 403);

      // Viewing quoting post as third-party C hides detached quote row via quote_post_read RLS;
      // quoting author B sees consentStatus = DETACHED_BY_AUTHOR with quotedPost = null.
      const viewDetachedC = await call(`feed/post?postId=${quotingPost.id}`, { token: tokC });
      assert.equal(viewDetachedC.status, 200);
      assert.equal(viewDetachedC.json.anchor.quote, null);

      const viewDetachedB = await call(`feed/post?postId=${quotingPost.id}`, { token: tokB });
      assert.equal(viewDetachedB.status, 200);
      assert.equal(viewDetachedB.json.anchor.quote.consentStatus, 'DETACHED_BY_AUTHOR');
      assert.equal(viewDetachedB.json.anchor.quote.quotedPost, null);

      await asAccount(A, 'DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2', [A, B]);
    });

    // ── 5. Polls (single, multi, scale<=20, text), ADR-012, Skip Dedup & Sweep ──
    await t.test('polls (single/multi/scale<=20/text), ADR-012 403, skip dedup, 409 vote/skip conflicts, and sweepExpiredPolls', async () => {
      // ADR-012 financial poll -> 403
      const finPoll = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: { question: 'Fund film equity share?', pollType: 'single', options: ['Yes', 'No'], isFinancialOffering: true },
      });
      assert.equal(finPoll.status, 403);
      assert.equal(finPoll.json.error, 'ADR_012_DISABLED');

      // Scale > 20 -> 400
      const badScale = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: { question: 'Too wide scale', pollType: 'scale', scaleMin: 1, scaleMax: 25 },
      });
      assert.equal(badScale.status, 400);

      // Valid scale (diff = 20)
      const scalePoll = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: { question: 'Rate color grade 1..21', pollType: 'scale', scaleMin: 1, scaleMax: 21 },
      });
      assert.equal(scalePoll.status, 201);
      const scaleVote = await call('feed/polls/vote', {
        method: 'POST',
        token: tokB,
        body: { pollId: scalePoll.json.poll.id, scaleValue: 17 },
      });
      assert.equal(scaleVote.status, 200);
      assert.equal(scaleVote.json.poll.votesCount, 1);

      // Valid multi poll + duplicate index 400 + maxChoices + skip dedup + 409 conflicts
      const multiPoll = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: { question: 'Pick up to 2 departments', pollType: 'multi', options: ['Camera', 'Sound', 'Grip'], maxChoices: 2 },
      });
      assert.equal(multiPoll.status, 201);
      const multiId = multiPoll.json.poll.id;

      const dupIdx = await call('feed/polls/vote', {
        method: 'POST',
        token: tokB,
        body: { pollId: multiId, optionIndices: [1, 1] },
      });
      assert.equal(dupIdx.status, 400);

      const overMax = await call('feed/polls/vote', {
        method: 'POST',
        token: tokB,
        body: { pollId: multiId, optionIndices: [0, 1, 2] },
      });
      assert.equal(overMax.status, 400);

      const validMulti = await call('feed/polls/vote', {
        method: 'POST',
        token: tokB,
        body: { pollId: multiId, optionIndices: [0, 2] },
      });
      assert.equal(validMulti.status, 200);
      assert.equal(validMulti.json.poll.viewerVoted, true);

      // B voted -> skip returns 409
      const skipAfterVote = await call('feed/polls/skip', { method: 'POST', token: tokB, body: { pollId: multiId } });
      assert.equal(skipAfterVote.status, 409);

      // C skips twice -> skipsCount stays 1 (deduplicated)
      const skip1 = await call('feed/polls/skip', { method: 'POST', token: tokC, body: { pollId: multiId } });
      assert.equal(skip1.status, 200);
      assert.equal(skip1.json.skipsCount, 1);
      const skip2 = await call('feed/polls/skip', { method: 'POST', token: tokC, body: { pollId: multiId } });
      assert.equal(skip2.status, 200);
      assert.equal(skip2.json.deduplicated, true);
      assert.equal(skip2.json.skipsCount, 1);

      // C skipped -> vote returns 409
      const voteAfterSkip = await call('feed/polls/vote', {
        method: 'POST',
        token: tokC,
        body: { pollId: multiId, optionIndices: [0] },
      });
      assert.equal(voteAfterSkip.status, 409);

      // Aggregate privacy: D sees counts but viewerVoted/viewerSkipped are false and viewerVote is null
      const summaryD = await call(`feed/polls?pollId=${multiId}`, { token: tokD });
      assert.equal(summaryD.status, 200);
      assert.equal(summaryD.json.poll.votesCount, 1);
      assert.equal(summaryD.json.poll.skipsCount, 1);
      assert.equal(summaryD.json.poll.viewerVoted, false);
      assert.equal(summaryD.json.poll.viewerSkipped, false);

      // Text poll + vote
      const textPoll = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: { question: 'Feedback on rough cut?', pollType: 'text' },
      });
      assert.equal(textPoll.status, 201);
      const textVote = await call('feed/polls/vote', {
        method: 'POST',
        token: tokB,
        body: { pollId: textPoll.json.poll.id, textAnswer: 'Pacing in act two feels crisp.' },
      });
      assert.equal(textVote.status, 200);

      // Expiring poll swept by mf_processor sweepExpiredPolls()
      const expiring = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: {
          question: 'Quick expiring poll?',
          pollType: 'single',
          options: ['Yes', 'No'],
          closesAt: new Date(Date.now() + 700).toISOString(),
        },
      });
      assert.equal(expiring.status, 201);
      const expId = expiring.json.poll.id;
      await new Promise(r => setTimeout(r, 900));
      const swept = await sweepExpiredPolls(db.workerPool);
      assert.ok(swept.closedCount >= 1);

      const closedVote = await call('feed/polls/vote', {
        method: 'POST',
        token: tokD,
        body: { pollId: expId, optionIndex: 0 },
      });
      assert.equal(closedVote.status, 409);

      // Surveys (non-financial) + duplicate response 409
      const survFin = await call('feed/surveys/create', {
        method: 'POST',
        token: tokA,
        body: { title: 'Financial survey', questions: [{ id: 'q1', prompt: 'Invest?', type: 'text' }], isFinancialOffering: true },
      });
      assert.equal(survFin.status, 403);

      const surv = await call('feed/surveys/create', {
        method: 'POST',
        token: tokA,
        body: { title: 'Festival Q&A Survey', questions: [{ id: 'q1', prompt: 'Preferred screening slot?', type: 'text' }] },
      });
      assert.equal(surv.status, 201);
      const survId = surv.json.survey.id;
      const r1 = await call('feed/surveys/respond', {
        method: 'POST',
        token: tokB,
        body: { surveyId: survId, answers: { q1: 'Evening slot' } },
      });
      assert.equal(r1.status, 201);
      const r2 = await call('feed/surveys/respond', {
        method: 'POST',
        token: tokB,
        body: { surveyId: survId, answers: { q1: 'Morning slot' } },
      });
      assert.equal(r2.status, 409);
    });

    // ── 6. Visibility (PUBLIC/UNLISTED/FOLLOWERS/DIRECT), Likes/Reposts, Block/ModList ──
    await t.test('likes, reposts, visibility scopes (UNLISTED excluded from discovery), and safety_block/mod_list isolation', async () => {
      const pubPost = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Public discovery post #M4Vis', visibility: 'PUBLIC' },
      });
      const unlistedPost = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Unlisted direct link post #M4Vis', visibility: 'UNLISTED' },
      });
      const followersPost = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Followers-only post from Alpha', visibility: 'FOLLOWERS' },
      });
      const directPost = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Direct note for @m4-bravo only', visibility: 'DIRECT' },
      });
      assert.equal(pubPost.status, 201);
      assert.equal(unlistedPost.status, 201);
      assert.equal(followersPost.status, 201);
      assert.equal(directPost.status, 201);

      // Likes & reposts toggle on pubPost
      const likeOn = await call('feed/likes/toggle', { method: 'POST', token: tokB, body: { postId: pubPost.json.post.id } });
      assert.equal(likeOn.status, 200);
      assert.equal(likeOn.json.liked, true);
      assert.equal(likeOn.json.likeCount, 1);

      const repostOn = await call('feed/reposts/toggle', { method: 'POST', token: tokB, body: { postId: pubPost.json.post.id } });
      assert.equal(repostOn.status, 200);
      assert.equal(repostOn.json.reposted, true);
      assert.equal(repostOn.json.repostCount, 1);

      // UNLISTED excluded from discovery timeline (?tab=all and ?tab=tag), yet directly fetchable via feed/post
      const tlAll = await call('feed/timeline?tab=all', { token: tokB });
      const tlTag = await call('feed/timeline?tab=tag&tag=m4vis', { token: tokB });
      assert.equal(tlAll.json.posts.some(p => p.id === unlistedPost.json.post.id), false);
      assert.equal(tlTag.json.posts.some(p => p.id === unlistedPost.json.post.id), false);
      const unlistedDirect = await call(`feed/post?postId=${unlistedPost.json.post.id}`, { token: tokB });
      assert.equal(unlistedDirect.status, 200);

      // FOLLOWERS visible to follower C, hidden from non-follower B
      const cFoll = await call(`feed/post?postId=${followersPost.json.post.id}`, { token: tokC });
      const bFoll = await call(`feed/post?postId=${followersPost.json.post.id}`, { token: tokB });
      assert.equal(cFoll.status, 200);
      assert.equal(bFoll.status, 404);

      // DIRECT visible to mentioned B, hidden from unmentioned C
      const bDir = await call(`feed/post?postId=${directPost.json.post.id}`, { token: tokB });
      const cDir = await call(`feed/post?postId=${directPost.json.post.id}`, { token: tokC });
      assert.equal(bDir.status, 200);
      assert.equal(cDir.status, 404);

      // mod_list (purpose='block') owned by D hides A's posts from D's timeline and feed/post
      await asAccount(
        D,
        `INSERT INTO mf_governance.mod_list (owner_id, title, purpose, member_account_ids) VALUES ($1, 'Block Alpha', 'block', $2::uuid[])`,
        [D, [A]],
      );
      const tlD = await call('feed/timeline?tab=all', { token: tokD });
      assert.equal(tlD.json.posts.some(p => p.authorId === A), false);
      const directD = await call(`feed/post?postId=${pubPost.json.post.id}`, { token: tokD });
      assert.equal(directD.status, 404);
    });

    // ── 7. Security Regressions (D1 Quarantine, D3 UPDATE Threadgate & Poll RLS/Guards) ──
    await t.test('security regressions: B04 media_object 42501 + get_attachment_scan_status, UPDATE threadgate guard, and private/followers poll isolation', async () => {
      // (a) B04 AT-MF-130 quarantine boundary: mf_auth cannot SELECT mf_uploads.media_object
      await assert.rejects(() => db.authPool.query('SELECT * FROM mf_uploads.media_object'), { code: '42501' });
      await assert.rejects(() => asAccount(A, 'SELECT * FROM mf_uploads.media_object'), { code: '42501' });

      const pubMediaPost = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: {
          body: 'Public post referencing cleared media_id',
          visibility: 'PUBLIC',
          attachments: [{ attachmentKind: 'IMAGE', mediaId: clearedMediaId, altText: 'Cleared media' }],
        },
      });
      assert.equal(pubMediaPost.status, 201);
      const pubAttId = pubMediaPost.json.post.attachments[0].id;

      const privMediaPost = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: {
          body: 'Private post referencing pending media_id',
          visibility: 'PRIVATE',
          attachments: [{ attachmentKind: 'IMAGE', mediaId: pendingMediaId, altText: 'Pending media' }],
        },
      });
      assert.equal(privMediaPost.status, 201);
      const privAttId = privMediaPost.json.post.attachments[0].id;

      const pubScanByB = await asAccount(
        B,
        'SELECT mf_community.get_attachment_scan_status($1) AS scan_status',
        [pubAttId],
      );
      assert.deepEqual(Object.keys(pubScanByB.rows[0]), ['scan_status']);
      assert.equal(pubScanByB.rows[0].scan_status, 'CLEARED');

      const privScanByB = await asAccount(
        B,
        'SELECT mf_community.get_attachment_scan_status($1) AS scan_status',
        [privAttId],
      );
      assert.equal(privScanByB.rows[0].scan_status, null, 'Invisible PRIVATE attachment must not leak scan_status');

      const privScanByA = await asAccount(
        A,
        'SELECT mf_community.get_attachment_scan_status($1) AS scan_status',
        [privAttId],
      );
      assert.equal(privScanByA.rows[0].scan_status, 'PENDING_SCAN');

      // (b) Direct SQL UPDATE of reply_to_post_id / root_post_id under mf_auth cannot bypass threadgate_policy
      const openRootRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Open root post for UPDATE bypass check' },
      });
      const gatedParentRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: {
          body: 'Closed threadgate parent for UPDATE check',
          threadgate: { replyScope: 'NONE', allowQuotes: true },
        },
      });
      const bStandaloneRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Standalone post by B before SQL UPDATE attempt' },
      });
      assert.equal(openRootRes.status, 201);
      assert.equal(gatedParentRes.status, 201);
      assert.equal(bStandaloneRes.status, 201);

      const openRootId = openRootRes.json.post.id;
      const gatedParentId = gatedParentRes.json.post.id;
      const bStandaloneId = bStandaloneRes.json.post.id;

      await assert.rejects(
        () => asAccount(
          B,
          'UPDATE mf_community.feed_post SET reply_to_post_id = $1 WHERE id = $2',
          [gatedParentId, bStandaloneId],
        ),
        err => err?.code === '42501' && /THREADGATE_REPLY_DENIED/.test(String(err?.message || '')),
      );
      await assert.rejects(
        () => asAccount(
          B,
          'UPDATE mf_community.feed_post SET reply_to_post_id = $1, root_post_id = $2 WHERE id = $3',
          [gatedParentId, openRootId, bStandaloneId],
        ),
        err => err?.code === '42501' && /THREADGATE_REPLY_DENIED/.test(String(err?.message || '')),
      );

      // (c) creative_poll poll_read RLS & guard_poll_vote / guard_poll_skip isolate PRIVATE & FOLLOWERS post polls
      const privPostRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Private post for poll isolation', visibility: 'PRIVATE' },
      });
      const follPostRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Followers-only post for poll isolation', visibility: 'FOLLOWERS' },
      });
      assert.equal(privPostRes.status, 201);
      assert.equal(follPostRes.status, 201);

      const privPollRes = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: {
          question: 'Private poll question?',
          pollType: 'single',
          options: ['One', 'Two'],
          allowSkip: true,
          postId: privPostRes.json.post.id,
        },
      });
      const follPollRes = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: {
          question: 'Followers poll question?',
          pollType: 'single',
          options: ['Alpha', 'Beta'],
          allowSkip: true,
          postId: follPostRes.json.post.id,
        },
      });
      assert.equal(privPollRes.status, 201);
      assert.equal(follPollRes.status, 201);
      const privPollId = privPollRes.json.poll.id;
      const follPollId = follPollRes.json.poll.id;

      // poll_read RLS hides both polls from non-follower B, hides PRIVATE poll from follower C, allows owner A & follower C on follPoll
      const bPollRead = await asAccount(
        B,
        'SELECT id FROM mf_community.creative_poll WHERE id = ANY($1::uuid[])',
        [[privPollId, follPollId]],
      );
      assert.equal(bPollRead.rowCount, 0, 'poll_read RLS must hide PRIVATE and FOLLOWERS polls from B');

      const cPollRead = await asAccount(
        C,
        'SELECT id FROM mf_community.creative_poll WHERE id = ANY($1::uuid[])',
        [[privPollId, follPollId]],
      );
      assert.deepEqual(cPollRead.rows.map(r => r.id), [follPollId]);

      const aPrivRead = await asAccount(A, 'SELECT id FROM mf_community.creative_poll WHERE id = $1', [privPollId]);
      assert.equal(aPrivRead.rowCount, 1);

      // guard_poll_vote & guard_poll_skip block direct SQL vote/skip by B on invisible PRIVATE & FOLLOWERS polls
      for (const hiddenPollId of [privPollId, follPollId]) {
        await assert.rejects(
          () => asAccount(
            B,
            'INSERT INTO mf_community.poll_vote (poll_id, voter_id, option_index) VALUES ($1, $2, 0)',
            [hiddenPollId, B],
          ),
          { code: '42501' },
        );
        await assert.rejects(
          () => asAccount(
            B,
            'INSERT INTO mf_community.poll_skip (poll_id, voter_id) VALUES ($1, $2)',
            [hiddenPollId, B],
          ),
          { code: '42501' },
        );
      }

      // Follower C cannot vote on PRIVATE poll, but CAN read & vote on FOLLOWERS poll
      await assert.rejects(
        () => asAccount(
          C,
          'INSERT INTO mf_community.poll_vote (poll_id, voter_id, option_index) VALUES ($1, $2, 0)',
          [privPollId, C],
        ),
        { code: '42501' },
      );
      const cFollPollGet = await call(`feed/polls?pollId=${follPollId}`, { token: tokC });
      assert.equal(cFollPollGet.status, 200);
      const cFollPollVote = await call('feed/polls/vote', {
        method: 'POST',
        token: tokC,
        body: { pollId: follPollId, optionIndex: 1 },
      });
      assert.equal(cFollPollVote.status, 200);
    });

    // ── 8. Gate 2 Regressions (Cross-owner Hijacks, Null Coercion, Cursor Pagination, Sibling Replies, Quote Counts) ──
    await t.test('Gate 2 regressions: attachment/poll hijacks, post_comment UPDATE threadgate, null vote 400, same-ms cursor, sibling isolation, and hidden quote counts', async () => {
      const aTargetRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Alpha target post for Gate 2 regression checks' },
      });
      assert.equal(aTargetRes.status, 201);
      const aTargetId = aTargetRes.json.post.id;

      // (a) feed_post_attachment direct-SQL UPDATE cannot hijack media_id / portfolio_item_id / post_id
      const bAttachPostRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: {
          body: 'Bravo post with link card before attachment hijack attempt',
          attachments: [{ attachmentKind: 'LINK_CARD', url: 'https://manfund.example/b-card', altText: 'Bravo card' }],
        },
      });
      assert.equal(bAttachPostRes.status, 201);
      const bAttId = bAttachPostRes.json.post.attachments[0].id;

      await assert.rejects(
        () => asAccount(
          B,
          `UPDATE mf_community.feed_post_attachment
           SET attachment_kind = 'IMAGE', url = NULL, media_id = $1
           WHERE id = $2`,
          [clearedMediaId, bAttId],
        ),
        err => err?.code === '42501' && /FORBIDDEN/.test(String(err?.message || '')),
      );
      await assert.rejects(
        () => asAccount(
          B,
          `UPDATE mf_community.feed_post_attachment
           SET attachment_kind = 'IMAGE', url = NULL, portfolio_item_id = $1
           WHERE id = $2`,
          [clearedPortfolioId, bAttId],
        ),
        err => err?.code === '42501' && /FORBIDDEN/.test(String(err?.message || '')),
      );
      await assert.rejects(
        () => asAccount(
          B,
          'UPDATE mf_community.feed_post_attachment SET post_id = $1 WHERE id = $2',
          [aTargetId, bAttId],
        ),
        err => err?.code === '42501' && /FORBIDDEN/.test(String(err?.message || '')),
      );

      // (b) creative_poll direct-SQL INSERT/UPDATE cannot attach a poll to another user's post_id
      await assert.rejects(
        () => asAccount(
          B,
          `INSERT INTO mf_community.creative_poll (creator_id, post_id, question, poll_type, options)
           VALUES ($1, $2, 'Cross-owner poll hijack?', 'single', ARRAY['Yes', 'No'])`,
          [B, aTargetId],
        ),
        err => err?.code === '42501' && /FORBIDDEN/.test(String(err?.message || '')),
      );
      const bOwnPollRes = await call('feed/polls/create', {
        method: 'POST',
        token: tokB,
        body: { question: 'Bravo standalone poll?', pollType: 'single', options: ['Yes', 'No'] },
      });
      assert.equal(bOwnPollRes.status, 201);
      await assert.rejects(
        () => asAccount(
          B,
          'UPDATE mf_community.creative_poll SET post_id = $1 WHERE id = $2',
          [aTargetId, bOwnPollRes.json.poll.id],
        ),
        err => err?.code === '42501' && /FORBIDDEN/.test(String(err?.message || '')),
      );

      // (c) post_comment direct-SQL UPDATE post_id cannot bypass threadgate_policy
      const closedParentRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Closed parent for post_comment UPDATE test', threadgate: { replyScope: 'NONE' } },
      });
      assert.equal(closedParentRes.status, 201);
      const closedParentId = closedParentRes.json.post.id;

      const legacyOpenComment = await call('comments', {
        method: 'POST',
        token: tokB,
        body: { postId: aTargetId, body: 'Legacy comment on open post' },
      });
      assert.equal(legacyOpenComment.status, 201);
      const bCommentRow = await asAccount(
        B,
        'SELECT id FROM mf_community.post_comment WHERE post_id = $1 AND author_id = $2 ORDER BY created_at DESC LIMIT 1',
        [aTargetId, B],
      );
      assert.equal(bCommentRow.rowCount, 1);

      await assert.rejects(
        () => asAccount(
          B,
          'UPDATE mf_community.post_comment SET post_id = $1 WHERE id = $2',
          [closedParentId, bCommentRow.rows[0].id],
        ),
        err => err?.code === '42501' && /THREADGATE_REPLY_DENIED/.test(String(err?.message || '')),
      );

      // (d) feed/polls/vote rejects { optionIndex: null } and { scaleValue: null } with 400
      const nullSinglePoll = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: { question: 'Single poll null rejection?', pollType: 'single', options: ['Zero', 'One'] },
      });
      const nullScalePoll = await call('feed/polls/create', {
        method: 'POST',
        token: tokA,
        body: { question: 'Scale poll null rejection?', pollType: 'scale', scaleMin: 0, scaleMax: 5 },
      });
      assert.equal(nullSinglePoll.status, 201);
      assert.equal(nullScalePoll.status, 201);

      const nullOptVote = await call('feed/polls/vote', {
        method: 'POST',
        token: tokB,
        body: { pollId: nullSinglePoll.json.poll.id, optionIndex: null },
      });
      assert.equal(nullOptVote.status, 400);

      const nullScaleVote = await call('feed/polls/vote', {
        method: 'POST',
        token: tokB,
        body: { pollId: nullScalePoll.json.poll.id, scaleValue: null },
      });
      assert.equal(nullScaleVote.status, 400);

      // (e) feed/timeline cursor pagination returns all posts created within the same millisecond without skipping
      const sameMsIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()].sort();
      const sameMsTs = '2026-12-24T01:02:03.456789Z';
      await asAccount(
        A,
        `INSERT INTO mf_community.feed_post (id, author_id, post_kind, body, visibility, hashtags, created_at)
         SELECT x.id, $1, 'UPDATE', 'Same-ms post #' || x.idx || ' #m4cursorsamems', 'PUBLIC', ARRAY['m4cursorsamems'], $2::timestamptz
         FROM unnest($3::uuid[], ARRAY[1, 2, 3, 4]) AS x(id, idx)`,
        [A, sameMsTs, sameMsIds],
      );

      const pagedIds = [];
      let cursor = null;
      for (let page = 0; page < 5; page += 1) {
        const qs = cursor
          ? `feed/timeline?tab=tag&tag=m4cursorsamems&limit=2&cursor=${encodeURIComponent(cursor)}`
          : 'feed/timeline?tab=tag&tag=m4cursorsamems&limit=2';
        const tlPage = await call(qs, { token: tokB });
        assert.equal(tlPage.status, 200);
        for (const p of tlPage.json.posts) pagedIds.push(p.id);
        cursor = tlPage.json.nextCursor;
        if (!cursor) break;
      }
      assert.equal(pagedIds.length, 4);
      assert.equal(new Set(pagedIds).size, 4);
      assert.deepEqual([...pagedIds].sort(), sameMsIds);

      // (f) feed/post on reply R1 excludes sibling reply R2, and includeParents=0 preserves canReply=false on root replyScope=NONE
      const rootPostRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Thread root for sibling & canReply test', threadgate: { replyScope: 'EVERYONE' } },
      });
      assert.equal(rootPostRes.status, 201);
      const rootPostId = rootPostRes.json.post.id;

      const r1Res = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Reply R1 from Bravo', replyToPostId: rootPostId },
      });
      const r2Res = await call('feed/posts/create', {
        method: 'POST',
        token: tokC,
        body: { body: 'Sibling reply R2 from Charlie', replyToPostId: rootPostId },
      });
      assert.equal(r1Res.status, 201);
      assert.equal(r2Res.status, 201);

      const lockRoot = await call('feed/threadgate', {
        method: 'POST',
        token: tokA,
        body: { postId: rootPostId, replyScope: 'NONE' },
      });
      assert.equal(lockRoot.status, 200);

      const r1ViewB = await call(`feed/post?postId=${r1Res.json.post.id}&includeParents=0`, { token: tokB });
      assert.equal(r1ViewB.status, 200);
      assert.equal(r1ViewB.json.parents.length, 0);
      assert.equal(r1ViewB.json.replies.some(r => r.id === r2Res.json.post.id), false);
      assert.equal(r1ViewB.json.canReply, false);

      const r1ViewA = await call(`feed/post?postId=${r1Res.json.post.id}&includeParents=0`, { token: tokA });
      assert.equal(r1ViewA.status, 200);
      assert.equal(r1ViewA.json.canReply, true);

      // (g) DRAFT/PRIVATE and soft-deleted quoting posts do not inflate public quoteCount or leak in feed/quotes
      const quoteTargetRes = await call('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: { body: 'Quotable post for hidden/deleted quoteCount test' },
      });
      assert.equal(quoteTargetRes.status, 201);
      const quoteTargetId = quoteTargetRes.json.post.id;

      const draftQuote = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Draft quote post', visibility: 'DRAFT', quotedPostId: quoteTargetId },
      });
      const privateQuote = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Private quote post', visibility: 'PRIVATE', quotedPostId: quoteTargetId },
      });
      const pubQuoteToDel = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Public quote post to be soft-deleted', visibility: 'PUBLIC', quotedPostId: quoteTargetId },
      });
      assert.equal(draftQuote.status, 201);
      assert.equal(privateQuote.status, 201);
      assert.equal(pubQuoteToDel.status, 201);

      const delPubQuote = await call('feed/posts/delete', {
        method: 'POST',
        token: tokB,
        body: { postId: pubQuoteToDel.json.post.id },
      });
      assert.equal(delPubQuote.status, 200);

      for (const viewerTok of [tokC, tokA]) {
        const qtPostView = await call(`feed/post?postId=${quoteTargetId}`, { token: viewerTok });
        assert.equal(qtPostView.status, 200);
        assert.equal(qtPostView.json.anchor.quoteCount, 0);

        const qtListView = await call(`feed/quotes?postId=${quoteTargetId}`, { token: viewerTok });
        assert.equal(qtListView.status, 200);
        assert.equal(qtListView.json.quotes.length, 0);
      }

      // (h) Quoted author A under safety_block(A, B) still sees B's live public quote in feed/quotes (while DRAFT/PRIVATE/deleted stay hidden)
      const pubLiveQuote = await call('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: { body: 'Live public quote from Bravo before safety_block', visibility: 'PUBLIC', quotedPostId: quoteTargetId },
      });
      assert.equal(pubLiveQuote.status, 201);
      const liveQuoteId = pubLiveQuote.json.post.quote.id;

      await asAccount(A, 'INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)', [A, B]);
      try {
        const qtListBlocked = await call(`feed/quotes?postId=${quoteTargetId}`, { token: tokA });
        assert.equal(qtListBlocked.status, 200);
        assert.equal(qtListBlocked.json.quotes.length, 1);
        assert.equal(qtListBlocked.json.quotes[0].id, liveQuoteId);
        assert.equal(qtListBlocked.json.quotes[0].quotingPostId, pubLiveQuote.json.post.id);
      } finally {
        await asAccount(A, 'DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2', [A, B]);
      }
    });
  } finally {
    await gateway.close();
    await api.close();
    await db.pool.end();
  }
});
