import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import test from 'node:test';
import { Client } from 'pg';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { computeWebSocketAccept } from '../apps/realtime/src/hub.mjs';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { BIDI_CONTROL_RE } from '../packages/platform/markdown-safe.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000009a1';
const B = '00000000-0000-4000-8000-0000000009b2';
const C = '00000000-0000-4000-8000-0000000009c3';

const ORG_ID = '91000000-0000-4000-8000-000000000001';
const SPACE_ID = '92000000-0000-4000-8000-000000000001';

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUDIENCE = 'manfund-web';
const ALLOWED_ORIGIN = 'http://127.0.0.1:3000';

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
    async assertNoEvent(predicate, waitMs = 300) {
      await new Promise(resolve => setTimeout(resolve, waitMs));
      const found = events.slice(readCursor).find(predicate);
      assert.equal(found, undefined, `Unexpected private WS event delivered: ${JSON.stringify(found)}`);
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

test('Milestone M5 PG19 integration: articles CRUD, AST XSS/BIDI, org/space co-authors, context notes, series, slug disambiguation, RSS/Atom, scoped realtime', async t => {
  const db = await localPostgres(t, { auth: true });
  assert.equal(fixtureDb, 'manfund_synthetic');

  const tokA = randomBytes(24).toString('base64url');
  const tokB = randomBytes(24).toString('base64url');
  const tokC = randomBytes(24).toString('base64url');
  const shas = Object.fromEntries(
    Object.entries({ A: tokA, B: tokB, C: tokC }).map(([k, v]) => [k, createHash('sha256').update(v).digest('hex')]),
  );

  db.stop();
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('${A}', 'm5-a@example.invalid', now(), now(), true),
      ('${B}', 'm5-b@example.invalid', now(), now(), true),
      ('${C}', 'm5-c@example.invalid', now(), now(), true);

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('${ISSUER}', 'm5-sub-a', '${A}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm5-sub-b', '${B}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm5-sub-c', '${C}', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at) VALUES
      ('${randomUUID()}', '${A}', 'dev-m5-a', 1, decode('${shas.A}', 'hex'), '${ISSUER}', 'm5-sub-a', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${B}', 'dev-m5-b', 1, decode('${shas.B}', 'hex'), '${ISSUER}', 'm5-sub-b', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${C}', 'dev-m5-c', 1, decode('${shas.C}', 'hex'), '${ISSUER}', 'm5-sub-c', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical) VALUES
      ('${A}', 'm5-alpha'),
      ('${B}', 'm5-bravo'),
      ('${C}', 'm5-charlie');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio) VALUES
      ('${A}', 'Alpha Writer', 'Synthetic M5 A'),
      ('${B}', 'Bravo Coauthor', 'Synthetic M5 B'),
      ('${C}', 'Charlie Reader', 'Synthetic M5 C');

    INSERT INTO mf_orgs.org_profile (id, owner_id, org_type, display_name) VALUES
      ('${ORG_ID}', '${A}', 'COMPANY_STUDIO', 'M5 Film Guild');

    INSERT INTO mf_orgs.org_member (org_id, account_id, status, invited_by) VALUES
      ('${ORG_ID}', '${B}', 'ACTIVE', '${A}');

    INSERT INTO mf_community.subcommunity (id, slug, display_name, owner_id, discoverable) VALUES
      ('${SPACE_ID}', 'm5-cinematography', 'M5 Cinematography', '${A}', true);

    INSERT INTO mf_community.subcommunity_member (subcommunity_id, account_id, role, status, invited_by) VALUES
      ('${SPACE_ID}', '${B}', 'MEMBER', 'ACTIVE', '${A}');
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
  const base = `${await api.getUrl()}/api/v1/articles/`;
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
      const contentType = res.headers.get('content-type') || '';
      const text = await res.text();
      let json = null;
      if (contentType.includes('application/json') || contentType.includes('application/problem+json')) {
        json = JSON.parse(text);
      }
      return { status: res.status, contentType, text, json };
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
      const ws = await connectWs({ port: gateway.port, ticket });
      await ws.waitForEvent(e => e.event === 'connected');
      subTest.after(() => ws.close());
      return ws;
    };

    // ── 1. Article CRUD, <=4 tags, canonicalUrl, AI disclosure, TOC & reading time, >64 KiB body, optimistic revision ──
    await t.test('Article CRUD, <=4 tags (400 TOO_MANY_TAGS), canonicalUrl, aiDisclosureLevel, TOC/reading time, >64 KiB body', async () => {
      // Unauthenticated create -> 401
      const unauthCreate = await call('create', {
        method: 'POST',
        body: { title: 'Unauthorized', bodyMarkdown: 'Hello' },
      });
      assert.equal(unauthCreate.status, 401);

      // 5 tags -> 400 TOO_MANY_TAGS
      const fiveTags = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Too Many Tags Article',
          bodyMarkdown: 'Hello world',
          tags: ['one', 'two', 'three', 'four', 'five'],
        },
      });
      assert.equal(fiveTags.status, 400);
      assert.equal(fiveTags.json.error, 'TOO_MANY_TAGS');

      // Invalid canonicalUrl -> 400
      const badCanonical = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Bad Canonical Article',
          bodyMarkdown: 'Hello world',
          canonicalUrl: 'javascript:alert(1)',
        },
      });
      assert.equal(badCanonical.status, 400);
      assert.equal(badCanonical.json.error, 'INVALID_CANONICAL_URL');

      // 301-char summary -> 400 INVALID_ARTICLE_SUMMARY
      const badSummary = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Long Summary Article',
          summary: 'x'.repeat(301),
          bodyMarkdown: 'Hello world',
        },
      });
      assert.equal(badSummary.status, 400);
      assert.equal(badSummary.json.error, 'INVALID_ARTICLE_SUMMARY');

      // >64 KiB Markdown body (~82 KiB) with multiple headings and 550+ words -> readingTimeMinutes >= 2
      const words550 = Array.from({ length: 550 }, (_, i) => `frame${i}`).join(' ');
      const fillerPadding = 'lens '.repeat(14_500); // ~72.5 KiB
      const largeBody = [
        '# Exposure Foundations',
        '',
        words550,
        '',
        '## Zone System Notes',
        '',
        fillerPadding,
        '',
        '### Wrap Checklist',
        '',
        'Done.',
      ].join('\n');
      assert.ok(Buffer.byteLength(largeBody, 'utf8') > 64 * 1024, 'Test body must exceed 64 KiB');

      const created = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Large Long-Form Cinematography Guide',
          summary: 'Deep dive into exposure and zone systems.',
          bodyMarkdown: largeBody,
          tags: ['#Lighting', 'Exposure', 'Zone_System', 'Camera'],
          canonicalUrl: 'https://manfund.example/essays/exposure-foundations',
          aiDisclosureLevel: 'ASSISTED_EDITING',
          status: 'PUBLISHED',
        },
      });
      assert.equal(created.status, 201);
      const art = created.json.article;
      assert.match(art.slug, /^large-long-form-cinematography-guide-[a-z0-9]+$/);
      assert.deepEqual(art.tags, ['lighting', 'exposure', 'zone_system', 'camera']);
      assert.equal(art.canonicalUrl, 'https://manfund.example/essays/exposure-foundations');
      assert.equal(art.aiDisclosureLevel, 'ASSISTED_EDITING');
      assert.equal(art.status, 'PUBLISHED');
      assert.ok(art.wordCount >= 15000);
      assert.ok(art.readingTimeMinutes >= 50);
      assert.deepEqual(art.toc.map(t => t.id), ['exposure-foundations', 'zone-system-notes', 'wrap-checklist']);

      // Round-trip detail fetch preserves full >64 KiB body
      const detail = await call(`detail?slug=${encodeURIComponent(art.slug)}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.json.article.bodyMarkdown.length, largeBody.length);

      // Update with stale expectedRevision -> 409; valid expectedRevision -> 200
      const staleUpdate = await call('update', {
        method: 'POST',
        token: tokA,
        body: { articleId: art.id, expectedRevision: 99, title: 'Stale Edit' },
      });
      assert.equal(staleUpdate.status, 409);
      assert.equal(staleUpdate.json.error, 'ARTICLE_REVISION_CONFLICT');

      const validUpdate = await call('update', {
        method: 'POST',
        token: tokA,
        body: {
          articleId: art.id,
          expectedRevision: 1,
          title: 'Large Long-Form Cinematography Guide (Rev 2)',
          bodyMarkdown: '# Exposure Foundations\n\nConcise updated edition.',
        },
      });
      assert.equal(validUpdate.status, 200);
      assert.equal(validUpdate.json.article.revision, 2);

      // Non-author B cannot update or delete (denied 403/404 by RLS + author check; title unchanged)
      const bUpdateDeny = await call('update', {
        method: 'POST',
        token: tokB,
        body: { articleId: art.id, title: 'Hijack' },
      });
      assert.ok([403, 404].includes(bUpdateDeny.status), `Expected 403 or 404, got ${bUpdateDeny.status}`);
      const detailAfterDeny = await call(`detail?slug=${encodeURIComponent(art.slug)}`);
      assert.equal(detailAfterDeny.json.article.title, 'Large Long-Form Cinematography Guide (Rev 2)');

      // Archive then delete cleanly so later feed tests have predictable fixtures
      const archiveRes = await call('delete', {
        method: 'POST',
        token: tokA,
        body: { articleId: art.id },
      });
      assert.equal(archiveRes.status, 200);
      assert.equal(archiveRes.json.archived, true);

      const listAfterArchive = await call('list');
      assert.equal(listAfterArchive.json.articles.some(a => a.id === art.id), false, 'Archived article must be excluded from list');
    });

    // ── 2. XSS & BIDI Corpus Persisted & Returned Safely ──
    await t.test('XSS & BIDI corpus persisted and returned safely', async () => {
      const xssBidiBody = [
        '# Heading\u202EWithBidi\u2066Hidden\u2069',
        '',
        '<script>alert("xss1")</script>',
        '<svg onload="alert(2)"><circle /></svg>',
        '<img src="https://example.com/ok.png" onerror="alert(3)">',
        '',
        '[Bad JS](javascript:alert(4))',
        '[Bad Hex](&#x6a;avascript:alert(5))',
        '[Bad Data](data:text/html,<script>alert(6)</script>)',
        '[Safe External](https://example.com/reference-guide)',
        '',
        'Text with \u200Fbidi\u061C controls.',
      ].join('\n');

      const created = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Safe\u202E Article\u2066 Title\u2069',
          slug: 'safe-\u202Ebidi-slug',
          summary: 'Summary\u202E clean',
          bodyMarkdown: xssBidiBody,
          status: 'PUBLISHED',
        },
      });
      assert.equal(created.status, 201);
      const art = created.json.article;
      assert.equal(art.title, 'Safe Article Title');
      assert.equal(art.slug, 'safe-bidi-slug');
      assert.equal(art.summary, 'Summary clean');
      assert.doesNotMatch(art.title, BIDI_CONTROL_RE);
      assert.doesNotMatch(art.slug, BIDI_CONTROL_RE);
      assert.doesNotMatch(art.bodyHtml, BIDI_CONTROL_RE);
      assert.doesNotMatch(art.bodyMarkdown, BIDI_CONTROL_RE);
      assert.equal(art.toc[0].text, 'HeadingWithBidiHidden');
      assert.equal(art.toc[0].id, 'headingwithbidihidden');

      // Verify persisted detail output has zero executable HTML/URIs and safe external link attributes
      const detail = await call(`detail?slug=${encodeURIComponent(art.slug)}`);
      assert.equal(detail.status, 200);
      const html = detail.json.article.bodyHtml;
      assert.doesNotMatch(html, /<script[\s>]/i);
      assert.doesNotMatch(html, /<svg[\s>]/i);
      assert.doesNotMatch(html, /<img\b[^>]*\bon[a-z]+\s*=/i);
      assert.match(html, /&lt;script&gt;alert/);
      assert.match(html, /&lt;svg onload/);
      assert.match(html, /&lt;img src/);
      assert.doesNotMatch(html, /href="(?:javascript|data):/i);
      assert.match(html, /<a href="https:\/\/example\.com\/reference-guide" rel="noopener noreferrer" target="_blank">Safe External<\/a>/);
    });

    // ── 3. Co-author Org/Space Membership Restriction & Direct SQL 42501 Checks ──
    await t.test('article_coauthor rejects non-members (403 COAUTHOR_NOT_MEMBER), allows active members to accept & read DRAFT, and enforces SQL 42501', async () => {
      // Create with non-member C in org/space -> 403 COAUTHOR_NOT_MEMBER
      const createBadCoauthor = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Org Draft With Outsider',
          bodyMarkdown: 'Org draft content',
          organizationId: ORG_ID,
          subcommunityId: SPACE_ID,
          coauthorHandles: ['m5-charlie'],
          status: 'DRAFT',
        },
      });
      assert.equal(createBadCoauthor.status, 403);
      assert.equal(createBadCoauthor.json.error, 'COAUTHOR_NOT_MEMBER');

      // Create valid org/space draft by A
      const draftRes = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Guild Collaborative Draft',
          slug: 'guild-collab-draft',
          bodyMarkdown: '# Guild Draft\n\nSecret pre-publication notes.',
          organizationId: ORG_ID,
          subcommunityId: SPACE_ID,
          status: 'DRAFT',
        },
      });
      assert.equal(draftRes.status, 201);
      const draftId = draftRes.json.article.id;

      // Invite non-member C -> 403 COAUTHOR_NOT_MEMBER
      const inviteNonMember = await call('coauthors/invite', {
        method: 'POST',
        token: tokA,
        body: { articleId: draftId, coauthorHandle: 'm5-charlie' },
      });
      assert.equal(inviteNonMember.status, 403);
      assert.equal(inviteNonMember.json.error, 'COAUTHOR_NOT_MEMBER');

      // Direct SQL INSERT of non-member C into article_coauthor fails with 42501 COAUTHOR_NOT_MEMBER
      await assert.rejects(
        () => asAccount(
          A,
          `INSERT INTO mf_community.article_coauthor (article_id, coauthor_id, status) VALUES ($1, $2, 'INVITED')`,
          [draftId, C],
        ),
        err => err.code === '42501' && /COAUTHOR_NOT_MEMBER/.test(err.message),
      );

      // Invite active member B -> 201 INVITED
      const inviteMember = await call('coauthors/invite', {
        method: 'POST',
        token: tokA,
        body: { articleId: draftId, coauthorHandle: 'm5-bravo' },
      });
      assert.equal(inviteMember.status, 201);
      assert.equal(inviteMember.json.coauthor.status, 'INVITED');

      // While INVITED (not ACCEPTED), B cannot read DRAFT
      const bDraftBefore = await call(`detail?slug=guild-collab-draft`, { token: tokB });
      assert.equal(bDraftBefore.status, 404);

      // B accepts invite -> 200 ACCEPTED -> B can now read DRAFT via API and direct SQL RLS
      const acceptRes = await call('coauthors/respond', {
        method: 'POST',
        token: tokB,
        body: { articleId: draftId, decision: 'ACCEPTED' },
      });
      assert.equal(acceptRes.status, 200);
      assert.equal(acceptRes.json.coauthor.status, 'ACCEPTED');

      const bDraftAfter = await call(`detail?slug=guild-collab-draft`, { token: tokB });
      assert.equal(bDraftAfter.status, 200);
      assert.equal(bDraftAfter.json.article.status, 'DRAFT');

      const bSqlRows = await asAccount(B, 'SELECT id FROM mf_community.article WHERE id = $1', [draftId]);
      assert.equal(bSqlRows.rowCount, 1);

      // Outsider C still cannot read DRAFT
      const cDraftDeny = await call(`detail?slug=guild-collab-draft`, { token: tokC });
      assert.equal(cDraftDeny.status, 404);

      // Moving personal article with non-member co-author C into org fails via SQL 42501 COAUTHOR_NOT_MEMBER
      const personalRes = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Personal With Outsider Coauthor',
          slug: 'personal-with-outsider',
          bodyMarkdown: 'Personal article body.',
          coauthorHandles: ['m5-charlie'],
          status: 'UNLISTED',
        },
      });
      assert.equal(personalRes.status, 201);
      await assert.rejects(
        () => asAccount(
          A,
          `UPDATE mf_community.article SET organization_id = $2 WHERE id = $1`,
          [personalRes.json.article.id, ORG_ID],
        ),
        err => err.code === '42501' && /COAUTHOR_NOT_MEMBER/.test(err.message),
      );
    });

    // ── 4. Context Notes: Auth Boundary, Moderation & Direct SQL Bypass Guard ──
    await t.test('article_context_note enforces 401 unauth, 201 member PROPOSED, 403 non-author moderation, author PUBLISH, and SQL 42501 bypass guard', async () => {
      const pubRes = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Context Note Target Article',
          slug: 'context-note-target',
          bodyMarkdown: 'Primary technical claim about 24fps shutter angles.',
          status: 'PUBLISHED',
        },
      });
      assert.equal(pubRes.status, 201);
      const articleId = pubRes.json.article.id;

      // Unauthenticated submission -> 401
      const unauthNote = await call('context-notes/create', {
        method: 'POST',
        body: { articleId, noteText: 'Unauthenticated note attempt should fail.' },
      });
      assert.equal(unauthNote.status, 401);

      // Authenticated member C submits (even if body tries status: 'PUBLISHED', server forces 'PROPOSED') -> 201 PROPOSED
      const cNoteRes = await call('context-notes/create', {
        method: 'POST',
        token: tokC,
        body: {
          articleId,
          noteKind: 'SOURCE',
          noteText: 'See ASC Manual 11th edition p. 214 for 180-degree shutter reference.',
          status: 'PUBLISHED',
        },
      });
      assert.equal(cNoteRes.status, 201);
      assert.equal(cNoteRes.json.contextNote.status, 'PROPOSED');
      const noteId = cNoteRes.json.contextNote.id;

      // Direct SQL INSERT with status = 'PUBLISHED' by C fails (42501 / RLS violation)
      await assert.rejects(
        () => asAccount(
          C,
          `INSERT INTO mf_community.article_context_note (article_id, author_id, note_text, status)
           VALUES ($1, $2, 'Forged published note via direct SQL.', 'PUBLISHED')`,
          [articleId, C],
        ),
        err => err.code === '42501',
      );

      // Anonymous visitor and non-author B do NOT see PROPOSED note
      const anonNotes = await call(`context-notes?articleId=${articleId}`);
      assert.equal(anonNotes.status, 200);
      assert.equal(anonNotes.json.contextNotes.length, 0);

      const bNotes = await call(`context-notes?articleId=${articleId}`, { token: tokB });
      assert.equal(bNotes.status, 200);
      assert.equal(bNotes.json.contextNotes.length, 0);

      // Submitter C sees own PROPOSED note
      const cNotes = await call(`context-notes?articleId=${articleId}`, { token: tokC });
      assert.equal(cNotes.json.contextNotes.length, 1);

      // Submitter C cannot moderate own PROPOSED note -> 403 FORBIDDEN; third-party B cannot even see PROPOSED note -> 404
      const cModDeny = await call('context-notes/moderate', {
        method: 'POST',
        token: tokC,
        body: { noteId, decision: 'PUBLISHED' },
      });
      assert.equal(cModDeny.status, 403);
      assert.equal(cModDeny.json.error, 'FORBIDDEN');

      const bModDenyProposed = await call('context-notes/moderate', {
        method: 'POST',
        token: tokB,
        body: { noteId, decision: 'PUBLISHED' },
      });
      assert.equal(bModDenyProposed.status, 404);

      // Article author A publishes -> 200 PUBLISHED -> visible publicly
      const aModOk = await call('context-notes/moderate', {
        method: 'POST',
        token: tokA,
        body: { noteId, decision: 'PUBLISHED' },
      });
      assert.equal(aModOk.status, 200);
      assert.equal(aModOk.json.contextNote.status, 'PUBLISHED');

      // Non-author B cannot dismiss/moderate already-published note -> 403 FORBIDDEN
      const bModDenyPublished = await call('context-notes/moderate', {
        method: 'POST',
        token: tokB,
        body: { noteId, decision: 'DISMISSED' },
      });
      assert.equal(bModDenyPublished.status, 403);
      assert.equal(bModDenyPublished.json.error, 'FORBIDDEN');

      const anonNotesAfter = await call(`context-notes?articleId=${articleId}`);
      assert.equal(anonNotesAfter.json.contextNotes.length, 1);
      assert.equal(anonNotesAfter.json.contextNotes[0].noteKind, 'SOURCE');
    });

    // ── 5. Series Ordering & Upsert Reordering ──
    await t.test('article_series deterministic ordering and series/upsert reordering', async () => {
      const sCreate = await call('series/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Post Production Pipeline',
          slug: 'post-production-pipeline',
          description: 'Dailies to DCP.',
        },
      });
      assert.equal(sCreate.status, 201);
      const seriesId = sCreate.json.series.id;

      // Create out of order: Part 3 (null pos, earlier), Part 2 (pos 2), Part 1 (pos 1)
      const p3 = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Part 3: Mastering & DCP',
          slug: 'pipeline-part-3',
          bodyMarkdown: 'Mastering notes.',
          seriesId,
          status: 'PUBLISHED',
        },
      });
      const p2 = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Part 2: Color Grade',
          slug: 'pipeline-part-2',
          bodyMarkdown: 'Color grade notes.',
          seriesId,
          seriesPosition: 2,
          status: 'PUBLISHED',
        },
      });
      const p1 = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Part 1: Ingest & Dailies',
          slug: 'pipeline-part-1',
          bodyMarkdown: 'Ingest notes.',
          seriesId,
          seriesPosition: 1,
          status: 'PUBLISHED',
        },
      });
      assert.equal(p3.status, 201);
      assert.equal(p2.status, 201);
      assert.equal(p1.status, 201);

      const sDetail = await call('series?slug=post-production-pipeline');
      assert.equal(sDetail.status, 200);
      assert.deepEqual(
        sDetail.json.articles.map(a => a.slug),
        ['pipeline-part-1', 'pipeline-part-2', 'pipeline-part-3'],
      );

      // Reorder via series/upsert orderedArticleIds: [p3, p1, p2]
      const reorderRes = await call('series/upsert', {
        method: 'POST',
        token: tokA,
        body: {
          seriesId,
          title: 'Post Production Pipeline',
          slug: 'post-production-pipeline',
          orderedArticleIds: [p3.json.article.id, p1.json.article.id, p2.json.article.id],
        },
      });
      assert.equal(reorderRes.status, 200);
      assert.deepEqual(
        reorderRes.json.articles.map(a => a.slug),
        ['pipeline-part-3', 'pipeline-part-1', 'pipeline-part-2'],
      );
      assert.deepEqual(
        reorderRes.json.articles.map(a => a.seriesPosition),
        [1, 2, 3],
      );
    });

    // ── 6. Cross-Author Slug Collision & Unlisted Lookup ──
    await t.test('cross-author slug collision & ?authorHandle= disambiguation + get_unlisted_article_by_slug', async () => {
      const aCol = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Alpha Collision Essay',
          slug: 'shared-craft-essay',
          bodyMarkdown: 'Written by Alpha.',
          status: 'PUBLISHED',
        },
      });
      const bCol = await call('create', {
        method: 'POST',
        token: tokB,
        body: {
          title: 'Bravo Unlisted Collision Essay',
          slug: 'shared-craft-essay',
          bodyMarkdown: 'Written by Bravo (Unlisted).',
          status: 'UNLISTED',
        },
      });
      assert.equal(aCol.status, 201);
      assert.equal(bCol.status, 201);

      const getA = await call('detail?slug=shared-craft-essay&authorHandle=m5-alpha');
      assert.equal(getA.status, 200);
      assert.equal(getA.json.article.authorHandle, 'm5-alpha');
      assert.equal(getA.json.article.title, 'Alpha Collision Essay');

      const getB = await call('detail?slug=shared-craft-essay&authorHandle=m5-bravo');
      assert.equal(getB.status, 200);
      assert.equal(getB.json.article.authorHandle, 'm5-bravo');
      assert.equal(getB.json.article.status, 'UNLISTED');
      assert.equal(getB.json.article.title, 'Bravo Unlisted Collision Essay');

      // Direct SQL get_unlisted_article_by_slug: UNLISTED visible to C, DRAFT hidden from C
      const unlistedSql = await asAccount(
        C,
        `SELECT id, status FROM mf_community.get_unlisted_article_by_slug('shared-craft-essay', 'm5-bravo')`,
      );
      assert.equal(unlistedSql.rowCount, 1);
      assert.equal(unlistedSql.rows[0].status, 'UNLISTED');

      const draftSql = await asAccount(
        C,
        `SELECT id FROM mf_community.get_unlisted_article_by_slug('guild-collab-draft', 'm5-alpha')`,
      );
      assert.equal(draftSql.rowCount, 0);
    });

    // ── 7. Public RSS 2.0 & Atom 1.0 Feeds ──
    await t.test('public RSS 2.0 & Atom 1.0 feeds (all, ?tag=, ?series=, ?author=) return valid sanitized XML and exclude DRAFT/UNLISTED/ARCHIVED', async () => {
      // Publish an article containing &nbsp;, control char \u0007, and CDATA terminator ]]>
      const trickyRes = await call('create', {
        method: 'POST',
        token: tokB,
        body: {
          title: 'XML Edge Case & Feed Test',
          slug: 'xml-edge-case-feed',
          summary: 'Summary with & ampersand <angle>',
          bodyMarkdown: 'Paragraph with\u00A0nbsp and \x07bell and ]]> marker and [safe](https://example.com/rss) + <script>alert(9)</script>.',
          tags: ['rss-edge', 'craft'],
          status: 'PUBLISHED',
        },
      });
      assert.equal(trickyRes.status, 201);

      const assertValidFeedXml = (xml, { expectTitle, forbidTitles = [] }) => {
        assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.doesNotMatch(xml, /&nbsp;/);
        assert.doesNotMatch(xml, /[\x00-\x08\x0B\x0C\x0E-\x1F]/);
        assert.doesNotMatch(xml, /<script>/i);
        assert.ok(xml.includes(expectTitle), `Expected feed to include ${expectTitle}`);
        for (const forbidden of forbidTitles) {
          assert.equal(xml.includes(forbidden), false, `Feed must exclude non-published article: ${forbidden}`);
        }
      };

      // All feeds (unauthenticated 200)
      const rssAll = await call('feed.rss');
      assert.equal(rssAll.status, 200);
      assert.equal(rssAll.contentType, 'application/rss+xml; charset=utf-8');
      assert.match(rssAll.text, /<rss version="2\.0"/);
      assert.match(rssAll.text, /<content:encoded><!\[CDATA\[/);
      assertValidFeedXml(rssAll.text, {
        expectTitle: 'XML Edge Case &amp; Feed Test',
        forbidTitles: [
          'Guild Collaborative Draft',
          'Bravo Unlisted Collision Essay',
          'Large Long-Form Cinematography Guide (Rev 2)',
        ],
      });
      // CDATA breakout neutralized: only one closing `]]>` per item `<content:encoded>` beyond the split sequence
      assert.doesNotMatch(rssAll.text, /and \]\]> marker/);

      const atomAll = await call('feed.atom');
      assert.equal(atomAll.status, 200);
      assert.equal(atomAll.contentType, 'application/atom+xml; charset=utf-8');
      assert.match(atomAll.text, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/);
      assert.match(atomAll.text, /<content type="html">/);
      assertValidFeedXml(atomAll.text, {
        expectTitle: 'XML Edge Case &amp; Feed Test',
        forbidTitles: [
          'Guild Collaborative Draft',
          'Bravo Unlisted Collision Essay',
          'Large Long-Form Cinematography Guide (Rev 2)',
        ],
      });

      // ?tag= filter
      const rssTag = await call('feed.rss?tag=rss-edge');
      assert.equal(rssTag.status, 200);
      assert.ok(rssTag.text.includes('XML Edge Case &amp; Feed Test'));
      assert.equal(rssTag.text.includes('Alpha Collision Essay'), false);

      // ?series= filter
      const atomSeries = await call('feed.atom?series=post-production-pipeline');
      assert.equal(atomSeries.status, 200);
      assert.ok(atomSeries.text.includes('Part 1: Ingest &amp; Dailies'));
      assert.equal(atomSeries.text.includes('XML Edge Case &amp; Feed Test'), false);

      // ?author= filter
      const rssAuthor = await call('feed.rss?author=m5-bravo');
      assert.equal(rssAuthor.status, 200);
      assert.ok(rssAuthor.text.includes('XML Edge Case &amp; Feed Test'));
      assert.equal(rssAuthor.text.includes('Bravo Unlisted Collision Essay'), false);
      assert.equal(rssAuthor.text.includes('Alpha Collision Essay'), false);
    });

    // ── 8. Scoped Realtime NOTIFY & Hydration Sanity Check ──
    await t.test('scoped realtime NOTIFY and hydration never emit recipientIds = null for private drafts, coauthor invites, or proposed context notes', async st => {
      const wsA = await openWs(st, tokA);
      const wsB = await openWs(st, tokB);
      const wsC = await openWs(st, tokC);

      const startNotifyIdx = rawNotifies.length;

      // 8.1 Private DRAFT article -> NOTIFY + hydration have recipientIds = [A], C never gets WS event
      const privDraft = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Private Realtime Draft',
          slug: 'private-rt-draft',
          bodyMarkdown: 'Secret draft body.',
          status: 'DRAFT',
        },
      });
      assert.equal(privDraft.status, 201);
      const privId = privDraft.json.article.id;

      await wsA.waitForEvent(e => e.event === 'article.updated' && e.payload?.id === privId);
      await wsC.assertNoEvent(e => e.payload?.id === privId);

      const draftNotif = rawNotifies.slice(startNotifyIdx).find(n => n.table === 'mf_community.article' && n.id === privId && n.op === 'INSERT');
      assert.ok(draftNotif, 'Expected PG NOTIFY for draft article');
      assert.ok(Array.isArray(draftNotif.recipientIds), 'Draft recipientIds must not be null');
      assert.deepEqual(draftNotif.recipientIds, [A]);

      const { rows: [hydDraft] } = await db.workerPool.query(
        `SELECT mf_platform.hydrate_realtime_event('mf_community.article', $1::uuid) AS data`,
        [privId],
      );
      assert.deepEqual(hydDraft.data.recipientIds, [A]);

      // 8.2 Coauthor invite -> NOTIFY coauthor.invited scoped to [A, B], C never receives it
      const invRes = await call('coauthors/invite', {
        method: 'POST',
        token: tokA,
        body: { articleId: privId, coauthorHandle: 'm5-bravo' },
      });
      assert.equal(invRes.status, 201);
      await wsB.waitForEvent(e => e.event === 'coauthor.invited' && e.payload?.articleId === privId);
      await wsC.assertNoEvent(e => e.event === 'coauthor.invited' && e.payload?.articleId === privId);

      const invNotif = rawNotifies.slice(startNotifyIdx).find(n => n.table === 'mf_community.article_coauthor' && n.id === privId);
      assert.ok(invNotif);
      assert.ok(Array.isArray(invNotif.recipientIds), 'Coauthor invite recipientIds must not be null');
      assert.deepEqual([...invNotif.recipientIds].sort(), [A, B].sort());

      // 8.3 Proposed context note -> NOTIFY scoped to [A, C], B never receives it
      const pubTarget = await call('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'RT Context Target',
          slug: 'rt-context-target',
          bodyMarkdown: 'Public target for context note scoping.',
          status: 'PUBLISHED',
        },
      });
      assert.equal(pubTarget.status, 201);
      const pubId = pubTarget.json.article.id;
      await wsC.waitForEvent(e => e.event === 'article.published' && e.payload?.id === pubId);

      const propNote = await call('context-notes/create', {
        method: 'POST',
        token: tokC,
        body: { articleId: pubId, noteText: 'Scoped proposed context note for realtime test.' },
      });
      assert.equal(propNote.status, 201);
      const propNoteId = propNote.json.contextNote.id;

      await wsA.waitForEvent(e => e.event === 'context_note.submitted' && e.payload?.id === propNoteId);
      await wsB.assertNoEvent(e => e.event === 'context_note.submitted' && e.payload?.id === propNoteId);

      const noteNotif = rawNotifies.slice(startNotifyIdx).find(n => n.table === 'mf_community.article_context_note' && n.id === propNoteId);
      assert.ok(noteNotif);
      assert.ok(Array.isArray(noteNotif.recipientIds), 'Proposed context note recipientIds must not be null');
      assert.deepEqual([...noteNotif.recipientIds].sort(), [A, C].sort());

      const { rows: [hydNote] } = await db.workerPool.query(
        `SELECT mf_platform.hydrate_realtime_event('mf_community.article_context_note', $1::uuid) AS data`,
        [propNoteId],
      );
      assert.deepEqual([...hydNote.data.recipientIds].sort(), [A, C].sort());
    });
  } finally {
    await gateway.close();
    await api.close();
  }
});
