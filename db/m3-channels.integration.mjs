import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { computeWebSocketAccept } from '../apps/realtime/src/hub.mjs';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { clearBurnTimers } from '../packages/community/postgres-channels.mjs';
import { processNextScheduledPost, sweepExpiredBurnPosts } from '../packages/community/scheduled-post-worker.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000007a1';
const B = '00000000-0000-4000-8000-0000000007b2';
const C = '00000000-0000-4000-8000-0000000007c3';
const D = '00000000-0000-4000-8000-0000000007d4';

const EXTRA_PEERS = Array.from({ length: 7 }, (_, i) => `00000000-0000-4000-8000-0000000007e${i + 1}`);

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUDIENCE = 'manfund-web';
const ALLOWED_ORIGIN = 'http://127.0.0.1:3000';

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;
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

async function connectWs({ port, ticket, origin = ALLOWED_ORIGIN, timeoutMs = 4000 }) {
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
    const onData = chunk => {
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
    };
    socket.on('data', onData);
    socket.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });

  let readCursor = 0;
  return {
    events,
    sendJson(obj) {
      socket.write(encodeClientWsFrame(0x1, JSON.stringify(obj)));
    },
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
    async assertNoEvent(predicate, waitMs = 250) {
      await new Promise(resolve => setTimeout(resolve, waitMs));
      const found = events.slice(readCursor).find(predicate);
      assert.equal(found, undefined, `Unexpected WS event delivered: ${JSON.stringify(found)}`);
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

test('Milestone M3 PG19 integration: channels, DMs, RLS, threads, drafts, burn-on-read, emojis, scheduled worker', async t => {
  const db = await localPostgres(t, { auth: true });
  assert.equal(fixtureDb, 'manfund_synthetic');

  const tokA = randomBytes(24).toString('base64url');
  const tokB = randomBytes(24).toString('base64url');
  const tokC = randomBytes(24).toString('base64url');
  const tokD = randomBytes(24).toString('base64url');
  const tokens = { A: tokA, B: tokB, C: tokC, D: tokD };
  const shas = Object.fromEntries(
    Object.entries(tokens).map(([k, v]) => [k, createHash('sha256').update(v).digest('hex')]),
  );

  db.stop();
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('${A}', 'm3-a@example.invalid', now(), now(), true),
      ('${B}', 'm3-b@example.invalid', now(), now(), true),
      ('${C}', 'm3-c@example.invalid', now(), now(), true),
      ('${D}', 'm3-d@example.invalid', now(), now(), true)
      ${EXTRA_PEERS.map((id, idx) => `, ('${id}', 'm3-e${idx}@example.invalid', now(), now(), true)`).join('')};

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('${ISSUER}', 'm3-sub-a', '${A}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm3-sub-b', '${B}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm3-sub-c', '${C}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm3-sub-d', '${D}', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at) VALUES
      ('${randomUUID()}', '${A}', 'dev-m3-a', 1, decode('${shas.A}', 'hex'), '${ISSUER}', 'm3-sub-a', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${B}', 'dev-m3-b', 1, decode('${shas.B}', 'hex'), '${ISSUER}', 'm3-sub-b', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${C}', 'dev-m3-c', 1, decode('${shas.C}', 'hex'), '${ISSUER}', 'm3-sub-c', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${D}', 'dev-m3-d', 1, decode('${shas.D}', 'hex'), '${ISSUER}', 'm3-sub-d', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical) VALUES
      ('${A}', 'm3-alpha'),
      ('${B}', 'm3-bravo'),
      ('${C}', 'm3-charlie'),
      ('${D}', 'm3-delta');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio) VALUES
      ('${A}', 'Alpha Producer', 'Synthetic M3 A'),
      ('${B}', 'Bravo Camera', 'Synthetic M3 B'),
      ('${C}', 'Charlie Sound', 'Synthetic M3 C'),
      ('${D}', 'Delta Grip', 'Synthetic M3 D');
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

  const call = async (route, { method = 'GET', token, body, headers = {} } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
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
    const connEv = await ws.waitForEvent(e => e.event === 'connected');
    subTest.after(() => ws.close());
    return { ws, connectionId: connEv.payload.connectionId };
  };

  let pubChId;
  let privHiddenId;
  let privDiscId;
  let dmABId;
  let groupDmId;

  // ── 1. Channels CRUD: public, private (hidden & discoverable), DM, Group DM ─
  await t.test('channel CRUD: public, private (hidden/discoverable), 1:1 DM dedup + safety_block, group_dm 2-8 limit', async () => {
    // Reject DM creation via channels/create and discoverable=true on public
    const badDm = await call('channels/create', {
      method: 'POST',
      token: tokA,
      body: { slug: 'bad-dm', displayName: 'Bad DM', channelType: 'dm' },
    });
    assert.equal(badDm.status, 400);

    const badPubDisc = await call('channels/create', {
      method: 'POST',
      token: tokA,
      body: { slug: 'bad-pub', displayName: 'Bad Pub', channelType: 'public', discoverable: true },
    });
    assert.equal(badPubDisc.status, 400);

    // Public channel
    const pubRes = await call('channels/create', {
      method: 'POST',
      token: tokA,
      body: { slug: 'm3-general', displayName: 'M3 General', channelType: 'public', purpose: 'General crew talk' },
    });
    assert.equal(pubRes.status, 201);
    pubChId = pubRes.json.channel.id;
    assert.equal(pubRes.json.channel.myRole, 'owner');

    // Non-admin cannot update channel
    const nonAdminUpd = await call('channels/update', {
      method: 'POST',
      token: tokB,
      body: { channelId: pubChId, displayName: 'Hijacked' },
    });
    assert.equal(nonAdminUpd.status, 403);

    const adminUpd = await call('channels/update', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, purpose: 'Updated general purpose' },
    });
    assert.equal(adminUpd.status, 200);
    assert.equal(adminUpd.json.channel.purpose, 'Updated general purpose');

    // Hidden private & discoverable private channels
    const privHiddenRes = await call('channels/create', {
      method: 'POST',
      token: tokA,
      body: { slug: 'm3-hidden-vault', displayName: 'Hidden Vault', channelType: 'private', discoverable: false },
    });
    assert.equal(privHiddenRes.status, 201);
    privHiddenId = privHiddenRes.json.channel.id;

    const privDiscRes = await call('channels/create', {
      method: 'POST',
      token: tokA,
      body: { slug: 'm3-disc-room', displayName: 'Discoverable Room', channelType: 'private', discoverable: true },
    });
    assert.equal(privDiscRes.status, 201);
    privDiscId = privDiscRes.json.channel.id;

    // Non-member C sees public + discoverable private, NEVER hidden private
    const listC = await call('channels', { token: tokC });
    assert.equal(listC.status, 200);
    const idsC = new Set(listC.json.channels.map(c => c.id));
    assert.equal(idsC.has(pubChId), true);
    assert.equal(idsC.has(privDiscId), true);
    assert.equal(idsC.has(privHiddenId), false);

    // 1:1 DM creation by handle + deterministic deduplication
    const selfDm = await call('channels/dm', {
      method: 'POST',
      token: tokA,
      body: { peerAccountIds: [A] },
    });
    assert.equal(selfDm.status, 400);

    const dm1 = await call('channels/dm', {
      method: 'POST',
      token: tokA,
      body: { peerHandles: ['m3-bravo'] },
    });
    assert.equal(dm1.status, 200);
    assert.equal(dm1.json.channel.channelType, 'dm');
    dmABId = dm1.json.channel.id;

    // B calling DM with A returns the exact same 1:1 DM channel!
    const dm2 = await call('channels/dm', {
      method: 'POST',
      token: tokB,
      body: { peerHandles: ['@m3-alpha'] },
    });
    assert.equal(dm2.status, 200);
    assert.equal(dm2.json.channel.id, dmABId);

    // Forbid invite / kick / role on 1:1 DM
    const dmInv = await call('channels/members/invite', {
      method: 'POST',
      token: tokA,
      body: { channelId: dmABId, handle: 'm3-charlie' },
    });
    assert.equal(dmInv.status, 403);
    const dmKick = await call('channels/members/kick', {
      method: 'POST',
      token: tokA,
      body: { channelId: dmABId, accountId: B },
    });
    assert.equal(dmKick.status, 403);

    // safety_block denies DM creation between A and C (handle lookup hides blocked user -> 404; peerAccountIds -> 403)
    await asAccount(C, `INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)`, [C, A]);
    const blockedDmHandle = await call('channels/dm', {
      method: 'POST',
      token: tokA,
      body: { peerHandles: ['m3-charlie'] },
    });
    assert.equal(blockedDmHandle.status, 404);
    const blockedDm = await call('channels/dm', {
      method: 'POST',
      token: tokA,
      body: { peerAccountIds: [C] },
    });
    assert.equal(blockedDm.status, 403);
    await asAccount(C, `DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2`, [C, A]);

    // Group DM (2-8 members): reject >8 on creation, create 3-member group_dm, invite up to 8, reject 9th, kick & leave
    const overGroup = await call('channels/dm', {
      method: 'POST',
      token: tokA,
      body: { peerAccountIds: [B, ...EXTRA_PEERS] }, // 1 + 8 = 9 members
    });
    assert.equal(overGroup.status, 400);

    const gdmRes = await call('channels/dm', {
      method: 'POST',
      token: tokA,
      body: { peerHandles: ['m3-bravo', 'm3-charlie'], displayName: 'Camera & Sound Trio' },
    });
    assert.equal(gdmRes.status, 200);
    assert.equal(gdmRes.json.channel.channelType, 'group_dm');
    groupDmId = gdmRes.json.channel.id;

    // Invite 5 more (3 + 5 = 8) succeeds, then 9th fails
    const inv5 = await call('channels/members/invite', {
      method: 'POST',
      token: tokB,
      body: { channelId: groupDmId, accountIds: EXTRA_PEERS.slice(0, 5) },
    });
    assert.equal(inv5.status, 200);

    const inv9 = await call('channels/members/invite', {
      method: 'POST',
      token: tokB,
      body: { channelId: groupDmId, accountId: EXTRA_PEERS[5] },
    });
    assert.equal(inv9.status, 400);

    // Kick an extra peer and C self-leaves
    const kickExtra = await call('channels/members/kick', {
      method: 'POST',
      token: tokA,
      body: { channelId: groupDmId, accountId: EXTRA_PEERS[0] },
    });
    assert.equal(kickExtra.status, 200);
    const leaveC = await call('channels/members/kick', {
      method: 'POST',
      token: tokC,
      body: { channelId: groupDmId, accountId: C },
    });
    assert.equal(leaveC.status, 200);
  });

  // ── 2. Private Invite/Kick/Role, Last Owner Protection & Direct PG19 RLS ───
  await t.test('private channel invite/kick/role, last-owner protection, non-admin escalation denial, and PG19 RLS', async () => {
    // Non-member C cannot see hidden private channel (RLS hides -> 404)
    const nonMemberInv = await call('channels/members/invite', {
      method: 'POST',
      token: tokC,
      body: { channelId: privHiddenId, handle: 'm3-delta' },
    });
    assert.equal(nonMemberInv.status, 404);

    // Owner A invites B as member and D as guest
    const invB = await call('channels/members/invite', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, handle: 'm3-bravo', role: 'member' },
    });
    assert.equal(invB.status, 200);

    // Non-admin member B cannot invite others to private channel (403)
    const nonAdminInv = await call('channels/members/invite', {
      method: 'POST',
      token: tokB,
      body: { channelId: privHiddenId, handle: 'm3-charlie' },
    });
    assert.equal(nonAdminInv.status, 403);

    const invD = await call('channels/members/invite', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, handle: 'm3-delta', role: 'guest' },
    });
    assert.equal(invD.status, 200);

    // Member B cannot escalate own role to admin/owner
    const escalateSelf = await call('channels/members/role', {
      method: 'POST',
      token: tokB,
      body: { channelId: privHiddenId, accountId: B, role: 'admin' },
    });
    assert.equal(escalateSelf.status, 403);

    // Owner A promotes B to admin
    const promoteB = await call('channels/members/role', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, accountId: B, role: 'admin' },
    });
    assert.equal(promoteB.status, 200);
    assert.equal(promoteB.json.member.role, 'admin');

    // Admin B cannot demote or kick owner A
    const demoteOwner = await call('channels/members/role', {
      method: 'POST',
      token: tokB,
      body: { channelId: privHiddenId, accountId: A, role: 'member' },
    });
    assert.equal(demoteOwner.status, 403);
    const kickOwner = await call('channels/members/kick', {
      method: 'POST',
      token: tokB,
      body: { channelId: privHiddenId, accountId: A },
    });
    assert.equal(kickOwner.status, 403);

    // Last owner A cannot demote or kick themselves from non-DM channel
    const selfDemote = await call('channels/members/role', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, accountId: A, role: 'admin' },
    });
    assert.equal(selfDemote.status, 400);
    const selfLeave = await call('channels/members/kick', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, accountId: A },
    });
    assert.equal(selfLeave.status, 400);

    // Direct PG19 RLS checks as mf_auth vs mf_processor
    // Non-member C cannot see privHiddenId or insert into it directly on PG19
    const rlsHiddenSel = await asAccount(
      C,
      `SELECT id FROM mf_community.workspace_channel WHERE id = $1`,
      [privHiddenId],
    );
    assert.equal(rlsHiddenSel.rowCount, 0);

    await assert.rejects(
      () => asAccount(
        C,
        `INSERT INTO mf_community.channel_post (channel_id, author_id, body) VALUES ($1, $2, 'RLS bypass attempt')`,
        [privHiddenId, C],
      ),
      /row-level security/i,
    );

    // Non-admin B cannot directly UPDATE channel_member.role on PG19 (demote A or promote self after demotion)
    await call('channels/members/role', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, accountId: B, role: 'member' },
    });
    await assert.rejects(
      () => asAccount(
        B,
        `UPDATE mf_community.channel_member SET role = 'owner' WHERE channel_id = $1 AND account_id = $2`,
        [privHiddenId, B],
      ),
      /FORBIDDEN|OWNER_ROLE_REQUIRED/i,
    );

    // mf_auth cannot invoke mf_processor-only RPCs
    await assert.rejects(
      () => db.authPool.query(`SELECT mf_community.sweep_expired_burn_posts()`),
      /permission denied/i,
    );
    await assert.rejects(
      () => db.authPool.query(`SELECT mf_community.claim_next_scheduled_post()`),
      /permission denied/i,
    );
  });

  // ── 3. Unread Sequence Tracking ─────────────────────────────────────────────
  await t.test('unread sequence tracking via channels/read and unreadCount', async () => {
    const joinB = await call('channels/members/invite', {
      method: 'POST',
      token: tokB,
      body: { channelId: pubChId, accountId: B },
    });
    assert.equal(joinB.status, 200);

    const p1 = await call('channels/posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: 'Unread post 1' },
    });
    const p2 = await call('channels/posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: 'Unread post 2' },
    });
    assert.equal(p1.status, 201);
    assert.equal(p2.status, 201);

    const chListB1 = await call('channels', { token: tokB });
    const pubB1 = chListB1.json.channels.find(c => c.id === pubChId);
    assert.ok(pubB1.unreadCount >= 2);

    const markRead = await call('channels/read', {
      method: 'POST',
      token: tokB,
      body: { channelId: pubChId },
    });
    assert.equal(markRead.status, 200);
    assert.ok(markRead.json.lastReadSeq >= p2.json.post.seq);

    const chListB2 = await call('channels', { token: tokB });
    const pubB2 = chListB2.json.channels.find(c => c.id === pubChId);
    assert.equal(pubB2.unreadCount, 0);
  });

  // ── 4. Sidebar Categories, Join Requests, and Channel Bookmarks ─────────────
  await t.test('sidebar_category CRUD+reorder, channel_join_request (no self-approve), and channel_bookmark', async () => {
    // Categories
    const cat1 = await call('categories/upsert', {
      method: 'POST',
      token: tokA,
      body: { displayName: 'Production', sortOrder: 0, channelIds: [pubChId] },
    });
    const cat2 = await call('categories/upsert', {
      method: 'POST',
      token: tokA,
      body: { displayName: 'Private Vaults', sortOrder: 1, channelIds: [privHiddenId] },
    });
    assert.equal(cat1.status, 201);
    assert.equal(cat2.status, 201);

    const reordered = await call('categories/order', {
      method: 'POST',
      token: tokA,
      body: { categoryIds: [cat2.json.category.id, cat1.json.category.id] },
    });
    assert.equal(reordered.status, 200);
    assert.equal(reordered.json.categories[0].id, cat2.json.category.id);

    // Cross-account cannot delete A's category
    const crossDelCat = await call('categories/delete', {
      method: 'POST',
      token: tokB,
      body: { categoryId: cat2.json.category.id },
    });
    assert.equal(crossDelCat.status, 404);

    const delCat = await call('categories/delete', {
      method: 'POST',
      token: tokA,
      body: { categoryId: cat2.json.category.id },
    });
    assert.equal(delCat.status, 200);

    // Join requests: C creates & withdraws, re-creates, self-approve denied (403), owner approves
    const jrCreate1 = await call('join-requests/create', {
      method: 'POST',
      token: tokC,
      body: { channelId: privDiscId, note: 'Need sound mix access' },
    });
    assert.equal(jrCreate1.status, 201);

    const jrWithdraw = await call('join-requests/withdraw', {
      method: 'POST',
      token: tokC,
      body: { requestId: jrCreate1.json.joinRequest.id },
    });
    assert.equal(jrWithdraw.status, 200);

    const jrCreate2 = await call('join-requests/create', {
      method: 'POST',
      token: tokC,
      body: { channelId: privDiscId, note: 'Re-requesting access' },
    });
    assert.equal(jrCreate2.status, 201);
    const reqId2 = jrCreate2.json.joinRequest.id;

    // Requester C cannot self-approve!
    const selfApprove = await call('join-requests/decide', {
      method: 'POST',
      token: tokC,
      body: { requestId: reqId2, decision: 'APPROVED' },
    });
    assert.equal(selfApprove.status, 403);

    // Also verify direct PG19 RLS blocks requester self-approval
    await assert.rejects(
      () => asAccount(
        C,
        `UPDATE mf_community.channel_join_request SET status = 'APPROVED', decided_by = $2 WHERE id = $1`,
        [reqId2, C],
      ),
      /FORBIDDEN|row-level security|0 rows/i,
    ).catch(async () => {
      // PG RLS UPDATE silently affects 0 rows when USING clause fails; assert status remains PENDING!
      const checkRow = await asAccount(C, `SELECT status FROM mf_community.channel_join_request WHERE id = $1`, [reqId2]);
      assert.equal(checkRow.rows[0].status, 'PENDING');
    });

    const approveRes = await call('join-requests/decide', {
      method: 'POST',
      token: tokA,
      body: { requestId: reqId2, decision: 'APPROVED' },
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.json.joinRequest.status, 'APPROVED');

    // C is now a member of privDiscId; B requests and gets DECLINED
    const jrB = await call('join-requests/create', {
      method: 'POST',
      token: tokB,
      body: { channelId: privDiscId, note: 'Camera check' },
    });
    assert.equal(jrB.status, 201);
    const declineB = await call('join-requests/decide', {
      method: 'POST',
      token: tokA,
      body: { requestId: jrB.json.joinRequest.id, decision: 'DECLINED' },
    });
    assert.equal(declineB.status, 200);
    assert.equal(declineB.json.joinRequest.status, 'DECLINED');

    // Bookmarks: HTTPS validation, guest denial, CRUD & reorder
    const badBm = await call('bookmarks/upsert', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, displayName: 'Bad', url: 'http://insecure.example' },
    });
    assert.equal(badBm.status, 400);

    const guestBm = await call('bookmarks/upsert', {
      method: 'POST',
      token: tokD,
      body: { channelId: privHiddenId, displayName: 'Guest Try', url: 'https://example.invalid/doc' },
    });
    assert.equal(guestBm.status, 403);

    const bm1 = await call('bookmarks/upsert', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, displayName: 'Call Sheet', url: 'https://example.invalid/call', emoji: '📋', sortOrder: 0 },
    });
    const bm2 = await call('bookmarks/upsert', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, displayName: 'Script', url: 'https://example.invalid/script', emoji: '🎬', sortOrder: 1 },
    });
    assert.equal(bm1.status, 201);
    assert.equal(bm2.status, 201);

    const bmReord = await call('bookmarks/reorder', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, bookmarkIds: [bm2.json.bookmark.id, bm1.json.bookmark.id] },
    });
    assert.equal(bmReord.status, 200);
    assert.equal(bmReord.json.bookmarks[0].id, bm2.json.bookmark.id);

    const bmDel = await call('bookmarks/delete', {
      method: 'POST',
      token: tokA,
      body: { bookmarkId: bm1.json.bookmark.id, channelId: privHiddenId },
    });
    assert.equal(bmDel.status, 200);
  });

  // ── 5. Threads, Revisions & Restore, Pin, Priority, Ack, Reminders ──────────
  await t.test('threaded replies, cross-channel rejection, revisions & restore, pin, priority, ack, reminders', async () => {
    const rootRes = await call('channels/posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: 'Initial call sheet v1', priority: 'important' },
    });
    assert.equal(rootRes.status, 201);
    const rootId = rootRes.json.post.id;

    // Cross-channel thread injection rejected
    const crossThread = await call('channels/posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: privHiddenId, rootPostId: rootId, body: 'Injected cross-channel reply' },
    });
    assert.equal(crossThread.status, 400);

    // Valid threaded reply
    const replyRes = await call('channels/posts/create', {
      method: 'POST',
      token: tokB,
      body: { channelId: pubChId, rootPostId: rootId, replyToPostId: rootId, body: 'Confirmed on set' },
    });
    assert.equal(replyRes.status, 201);
    assert.equal(replyRes.json.post.rootPostId, rootId);
    assert.equal(replyRes.json.post.replyToPostId, rootId);

    // Edit & revision history & restore
    const editRes = await call('channels/posts/edit', {
      method: 'POST',
      token: tokA,
      body: { postId: rootId, body: 'Updated call sheet v2' },
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.json.post.revision, 2);

    const revList = await call(`channels/posts/revisions?postId=${rootId}`, { token: tokB });
    assert.equal(revList.status, 200);
    assert.equal(revList.json.revisions.length, 1);
    assert.equal(revList.json.revisions[0].revision, 1);
    assert.equal(revList.json.revisions[0].body, 'Initial call sheet v1');

    const restoreRes = await call('channels/posts/restore', {
      method: 'POST',
      token: tokA,
      body: { postId: rootId, revision: 1 },
    });
    assert.equal(restoreRes.status, 200);
    assert.equal(restoreRes.json.post.body, 'Initial call sheet v1');
    assert.equal(restoreRes.json.post.revision, 3);

    // Pin & Priority
    const pinRes = await call('channels/posts/pin', {
      method: 'POST',
      token: tokA,
      body: { postId: rootId, pinned: true },
    });
    assert.equal(pinRes.status, 200);
    assert.equal(pinRes.json.post.isPinned, true);

    const prioRes = await call('channels/posts/priority', {
      method: 'POST',
      token: tokA,
      body: { postId: rootId, priority: 'urgent' },
    });
    assert.equal(prioRes.status, 200);
    assert.equal(prioRes.json.post.priority, 'urgent');

    // Acknowledge
    const ackB = await call('channels/posts/acknowledge', {
      method: 'POST',
      token: tokB,
      body: { postId: rootId, acknowledged: true },
    });
    assert.equal(ackB.status, 200);
    assert.equal(ackB.json.acknowledged, true);
    assert.equal(ackB.json.acknowledgementCount, 1);

    // Reminder create / list / complete
    const remCreate = await call('reminders/create', {
      method: 'POST',
      token: tokB,
      body: { postId: rootId, remindAt: new Date(Date.now() + 60_000).toISOString(), note: 'Check lighting cue' },
    });
    assert.equal(remCreate.status, 201);
    const remId = remCreate.json.reminder.id;

    const remList = await call('reminders', { token: tokB });
    assert.equal(remList.status, 200);
    assert.ok(remList.json.reminders.some(r => r.id === remId));

    const remDone = await call('reminders/complete', {
      method: 'POST',
      token: tokB,
      body: { reminderId: remId },
    });
    assert.equal(remDone.status, 200);
    assert.ok(remDone.json.reminder.completedAt);
  });

  // ── 6. Custom Emojis (PNG magic bytes + sha256) & Reactions ─────────────────
  await t.test('custom_emoji CRUD (PNG magic + sha256 validation) and post_reaction toggle + WS event', async st => {
    const { ws: wsB } = await openWs(st, tokB);

    const badMagic = await call('emojis/create', {
      method: 'POST',
      token: tokA,
      body: { name: 'bad_gif', imageDataUrl: `data:image/png;base64,${Buffer.from('GIF89a123456').toString('base64')}` },
    });
    assert.equal(badMagic.status, 400);

    const badSha = await call('emojis/create', {
      method: 'POST',
      token: tokA,
      body: { name: 'bad_sha', imageDataUrl: VALID_PNG_DATA_URL, mediaSha256: '0'.repeat(64) },
    });
    assert.equal(badSha.status, 400);

    const goodEmoji = await call('emojis/create', {
      method: 'POST',
      token: tokA,
      body: { name: 'slate_ok', imageDataUrl: VALID_PNG_DATA_URL, mediaSha256: VALID_PNG_SHA256 },
    });
    assert.equal(goodEmoji.status, 201);
    const emojiId = goodEmoji.json.emoji.id;
    assert.equal(goodEmoji.json.emoji.mediaSha256, VALID_PNG_SHA256);

    const listEmo = await call('emojis', { token: tokB });
    assert.equal(listEmo.status, 200);
    assert.ok(listEmo.json.emojis.some(e => e.name === 'slate_ok'));

    const postForRx = await call('channels/posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: 'React to this take' },
    });
    const postId = postForRx.json.post.id;

    const rxOn = await call('reactions/toggle', {
      method: 'POST',
      token: tokA,
      body: { postId, emojiName: 'slate_ok' },
    });
    assert.equal(rxOn.status, 200);
    assert.equal(rxOn.json.active, true);
    const evAdd = await wsB.waitForEvent(e => e.event === 'reaction.added' && e.payload?.postId === postId);
    assert.equal(evAdd.payload.emojiName, 'slate_ok');

    const rxOff = await call('reactions/toggle', {
      method: 'POST',
      token: tokA,
      body: { postId, emojiName: 'slate_ok' },
    });
    assert.equal(rxOff.status, 200);
    assert.equal(rxOff.json.active, false);
    await wsB.waitForEvent(e => e.event === 'reaction.removed' && e.payload?.postId === postId);

    // Non-creator cannot delete custom emoji
    const delFail = await call('emojis/delete', { method: 'POST', token: tokB, body: { emojiId } });
    assert.equal(delFail.status, 403);
    const delOk = await call('emojis/delete', { method: 'POST', token: tokA, body: { emojiId } });
    assert.equal(delOk.status, 200);
  });

  // ── 7. Server Drafts & connectionId Echo Suppression (incl. >8KB overflow) ───
  await t.test('server_draft upsert/list/delete with connectionId echo suppression over WS (including >8KB)', async st => {
    const { ws: wsTab1, connectionId: conn1 } = await openWs(st, tokA);
    const { ws: wsTab2 } = await openWs(st, tokA);

    const largeBody = 'D'.repeat(9200);
    const up1 = await call('drafts/upsert', {
      method: 'POST',
      token: tokA,
      headers: { 'x-mf-connection-id': conn1 },
      body: { scope: 'channel', targetId: pubChId, payload: { body: largeBody } },
    });
    assert.equal(up1.status, 200);
    assert.equal(up1.json.draft.version, 1);

    // Both tabs receive draft.updated carrying connectionId === conn1 even after >8KB overflow hydration!
    const [ev1, ev2] = await Promise.all([
      wsTab1.waitForEvent(e => e.event === 'draft.updated' && e.payload?.targetId === pubChId),
      wsTab2.waitForEvent(e => e.event === 'draft.updated' && e.payload?.targetId === pubChId),
    ]);
    assert.equal(ev1.connectionId ?? ev1.payload?.connectionId, conn1);
    assert.equal(ev2.connectionId ?? ev2.payload?.connectionId, conn1);
    assert.equal(ev2.payload.payload.body, largeBody);

    // Stale expectedVersion returns 409
    const stale = await call('drafts/upsert', {
      method: 'POST',
      token: tokA,
      body: { scope: 'channel', targetId: pubChId, payload: { body: 'stale' }, expectedVersion: 99 },
    });
    assert.equal(stale.status, 409);

    const listDrafts = await call(`drafts?scope=channel&targetId=${pubChId}`, { token: tokA });
    assert.equal(listDrafts.status, 200);
    assert.equal(listDrafts.json.drafts.length, 1);

    const delDraft = await call('drafts/delete', {
      method: 'POST',
      token: tokA,
      headers: { 'x-mf-connection-id': conn1 },
      body: { scope: 'channel', targetId: pubChId },
    });
    assert.equal(delDraft.status, 200);
    assert.equal(delDraft.json.deleted, true);

    const delEv = await wsTab2.waitForEvent(e => e.event === 'draft.deleted' && e.payload?.targetId === pubChId);
    assert.equal(delEv.connectionId ?? delEv.payload?.connectionId, conn1);
  });

  // ── 8. Burn-on-Read End-to-End ─────────────────────────────────────────────
  await t.test('burn-on-read: pre-reveal redaction, reveal 400 on normal post, countdown wipe + burn_audit_event + WS post.burned', async st => {
    const { ws: wsA } = await openWs(st, tokA);
    const { ws: wsB } = await openWs(st, tokB);

    const normalPost = await call('channels/posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: 'Normal non-burn message' },
    });
    assert.equal(normalPost.status, 201);

    // Calling reveal on a normal non-burn post is rejected (400)
    const badReveal = await call('channels/posts/reveal', {
      method: 'POST',
      token: tokB,
      body: { postId: normalPost.json.post.id },
    });
    assert.equal(badReveal.status, 400);

    const secretText = 'BURN_SECRET_KEY_M3_8842';
    const burnRes = await call('channels/posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: secretText, burnOnRead: true, burnTtlSeconds: 2 },
    });
    assert.equal(burnRes.status, 201);
    const burnId = burnRes.json.post.id;
    assert.equal(burnRes.json.post.body, null);
    assert.equal(burnRes.json.post.isLocked, true);

    // Pre-reveal WS post.created & timeline GET must NEVER leak plaintext
    const wsCreated = await wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === burnId);
    assert.equal(wsCreated.payload.body, '[BURN_ON_READ]');
    assert.doesNotMatch(JSON.stringify(wsCreated), new RegExp(secretText));

    const timelinePre = await call(`channels/posts?channelId=${pubChId}`, { token: tokB });
    const preItem = timelinePre.json.posts.find(p => p.id === burnId);
    assert.equal(preItem.body, null);
    assert.equal(preItem.isLocked, true);
    assert.doesNotMatch(JSON.stringify(timelinePre.json), new RegExp(secretText));

    // Revisions are denied (403) on unburned burn-on-read posts
    const revDeniedPre = await call(`channels/posts/revisions?postId=${burnId}`, { token: tokA });
    assert.equal(revDeniedPre.status, 403);

    // Reveal returns plaintext + burnExpiresAt + records REVEALED
    const reveal1 = await call('channels/posts/reveal', {
      method: 'POST',
      token: tokB,
      body: { postId: burnId },
    });
    assert.equal(reveal1.status, 200);
    assert.equal(reveal1.json.burned, false);
    assert.equal(reveal1.json.body, secretText);
    assert.ok(reveal1.json.burnExpiresAt);

    // Wait for server countdown timer (~2.2s) to wipe post and emit live WS post.burned
    const burnedEv = await wsB.waitForEvent(e => e.event === 'post.burned' && e.payload?.id === burnId, 5000);
    assert.equal(burnedEv.payload.body, '[BURNED]');
    await wsA.waitForEvent(e => e.event === 'post.burned' && e.payload?.id === burnId, 5000);

    // Verify burn_audit_event has REVEALED + BURNED and post-burn reads cannot recover plaintext
    const auditRes = await call(`channels/posts/burn-audit?postId=${burnId}`, { token: tokA });
    assert.equal(auditRes.status, 200);
    const actions = auditRes.json.events.map(e => e.action);
    assert.deepEqual(actions, ['REVEALED', 'BURNED']);
    assert.doesNotMatch(JSON.stringify(auditRes.json), new RegExp(secretText));

    const postAfter = await call('channels/posts/reveal', {
      method: 'POST',
      token: tokB,
      body: { postId: burnId },
    });
    assert.equal(postAfter.status, 200);
    assert.equal(postAfter.json.burned, true);
    assert.equal(postAfter.json.body, '[BURNED]');

    const revDenied = await call(`channels/posts/revisions?postId=${burnId}`, { token: tokA });
    assert.equal(revDenied.status, 404);

    const timelineAfter = await call(`channels/posts?channelId=${pubChId}`, { token: tokB });
    assert.equal(timelineAfter.json.posts.some(p => p.id === burnId), false);
    assert.doesNotMatch(JSON.stringify(timelineAfter.json), new RegExp(secretText));

    // Also verify sweepExpiredBurnPosts as mf_processor sweeps overdue revealed posts
    const burn2 = await call('channels/posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: 'SWEEP_SECRET_991', burnOnRead: true, burnTtlSeconds: 1 },
    });
    const burn2Id = burn2.json.post.id;
    clearBurnTimers();
    const rev2 = await call('channels/posts/reveal', { method: 'POST', token: tokB, body: { postId: burn2Id } });
    assert.equal(rev2.json.body, 'SWEEP_SECRET_991');
    clearBurnTimers();
    await new Promise(r => setTimeout(r, 1200));
    const swept = await sweepExpiredBurnPosts(db.workerPool);
    assert.ok(swept.burnedCount >= 1);
  });

  // ── 9. Scheduled Post Dispatcher Worker (One-Time, DM, Recurring, Failures) ─
  await t.test('scheduled post dispatcher worker: channel, DM, recurring future scheduling, and failure paths', async () => {
    // 9a. Due one-time scheduled post in public channel + DM
    const pastIso = new Date(Date.now() - 5000).toISOString();
    const schedPub = await call('scheduled-posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: 'Scheduled public announcement', scheduledAt: pastIso, priority: 'important' },
    });
    assert.equal(schedPub.status, 201);

    const schedDm = await call('scheduled-posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: dmABId, body: 'Scheduled DM ping', scheduledAt: pastIso },
    });
    assert.equal(schedDm.status, 201);

    const r1 = await processNextScheduledPost(db.workerPool);
    assert.equal(r1.processed, true);
    assert.equal(r1.status, 'sent');
    assert.ok(r1.sentPostId);

    const r2 = await processNextScheduledPost(db.workerPool);
    assert.equal(r2.processed, true);
    assert.equal(r2.status, 'sent');
    assert.ok(r2.sentPostId);

    const dmTimeline = await call(`channels/posts?channelId=${dmABId}`, { token: tokB });
    assert.ok(dmTimeline.json.posts.some(p => p.id === r2.sentPostId && p.body === 'Scheduled DM ping'));

    // 9b. Recurring daily/weekly/monthly scheduled post dated 5 days in past advances past now()
    for (const rule of ['daily', 'weekly', 'monthly']) {
      const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 3600_000).toISOString();
      const recRes = await call('scheduled-posts/create', {
        method: 'POST',
        token: tokA,
        body: { channelId: pubChId, body: `Recurring ${rule}`, scheduledAt: fiveDaysAgo, recurrenceRule: rule },
      });
      assert.equal(recRes.status, 201);
      const processed = await processNextScheduledPost(db.workerPool);
      assert.equal(processed.status, 'sent');
      assert.ok(processed.nextScheduledId, `Expected nextScheduledId for ${rule}`);

      const listSched = await call(`scheduled-posts?channelId=${pubChId}&status=SCHEDULED`, { token: tokA });
      const nextRow = listSched.json.scheduledPosts.find(sp => sp.id === processed.nextScheduledId);
      assert.ok(nextRow, `Expected next SCHEDULED row for ${rule}`);
      assert.ok(Date.parse(nextRow.scheduledAt) > Date.now(), `Next ${rule} run must be strictly in the future`);

      // Cancel future recurring row so it doesn't interfere with subsequent claims
      await call('scheduled-posts/cancel', { method: 'POST', token: tokA, body: { scheduledPostId: nextRow.id } });
    }

    // 9c. Failure when channel is archived or sender is kicked
    const archChan = await call('channels/create', {
      method: 'POST',
      token: tokA,
      body: { slug: 'm3-arch-sched', displayName: 'Archive Sched', channelType: 'public' },
    });
    const archChId = archChan.json.channel.id;
    const schedArch = await call('scheduled-posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: archChId, body: 'Should fail when archived', scheduledAt: pastIso },
    });
    assert.equal(schedArch.status, 201);
    await call('channels/update', { method: 'POST', token: tokA, body: { channelId: archChId, archived: true } });

    const failArch = await processNextScheduledPost(db.workerPool);
    assert.equal(failArch.processed, true);
    assert.equal(failArch.status, 'failed');
    assert.match(failArch.reason, /CHANNEL_ARCHIVED/i);

    // Failure when sender kicked from private channel
    const schedKick = await call('scheduled-posts/create', {
      method: 'POST',
      token: tokB,
      body: { channelId: privHiddenId, body: 'Should fail after kick', scheduledAt: pastIso },
    });
    assert.equal(schedKick.status, 201);
    await call('channels/members/kick', { method: 'POST', token: tokA, body: { channelId: privHiddenId, accountId: B } });

    const failKick = await processNextScheduledPost(db.workerPool);
    assert.equal(failKick.processed, true);
    assert.equal(failKick.status, 'failed');
    assert.match(failKick.reason, /NOT_CHANNEL_MEMBER/i);
  });

  // ── 10. Gate 2 PG19 Regressions: INSERT role escalation, fail_scheduled_post guard, is_ephemeral redaction ──
  await t.test('Gate 2 PG19 regressions: member INSERT role escalation, fail_scheduled_post SENT/CANCELLED guard, is_ephemeral redaction', async st => {
    // (a) Direct INSERT INTO mf_community.channel_member with role='owner' or 'admin' on another user's public channel is rejected (42501)
    await assert.rejects(
      () => asAccount(
        C,
        `INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES ($1, $2, 'owner')`,
        [pubChId, C],
      ),
      err => err?.code === '42501',
    );
    await assert.rejects(
      () => asAccount(
        C,
        `INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES ($1, $2, 'admin')`,
        [pubChId, C],
      ),
      err => err?.code === '42501',
    );

    // Non-owner admin cannot directly INSERT role='owner' for another user
    const promoteBinPub = await call('channels/members/role', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, accountId: B, role: 'admin' },
    });
    assert.equal(promoteBinPub.status, 200);
    await assert.rejects(
      () => asAccount(
        B,
        `INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES ($1, $2, 'owner')`,
        [pubChId, D],
      ),
      err => err?.code === '42501',
    );
    await call('channels/members/role', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, accountId: B, role: 'member' },
    });

    // (b) fail_scheduled_post preserves SENT and CANCELLED statuses
    const pastIso = new Date(Date.now() - 5000).toISOString();
    const sentSched = await call('scheduled-posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: 'Regression sent guard', scheduledAt: pastIso },
    });
    assert.equal(sentSched.status, 201);
    const sentId = sentSched.json.scheduledPost.id;
    const delivered = await processNextScheduledPost(db.workerPool);
    assert.equal(delivered.status, 'sent');
    assert.equal(delivered.scheduledPostId, sentId);

    const failOnSent = await db.workerPool.query(
      `SELECT mf_community.fail_scheduled_post($1, 'LATE_RACE', NULL) AS res`,
      [sentId],
    );
    assert.equal(failOnSent.rows[0]?.res?.status, 'SENT');
    const checkSent = await asAccount(A, `SELECT status FROM mf_community.scheduled_post WHERE id = $1`, [sentId]);
    assert.equal(checkSent.rows[0]?.status, 'SENT');

    const cancelSched = await call('scheduled-posts/create', {
      method: 'POST',
      token: tokA,
      body: { channelId: pubChId, body: 'Regression cancel guard', scheduledAt: pastIso },
    });
    assert.equal(cancelSched.status, 201);
    const cancelId = cancelSched.json.scheduledPost.id;
    const cancelled = await call('scheduled-posts/cancel', {
      method: 'POST',
      token: tokA,
      body: { scheduledPostId: cancelId },
    });
    assert.equal(cancelled.status, 200);

    const failOnCancel = await db.workerPool.query(
      `SELECT mf_community.fail_scheduled_post($1, 'LATE_RACE', NULL) AS res`,
      [cancelId],
    );
    assert.equal(failOnCancel.rows[0]?.res?.status, 'CANCELLED');
    const checkCancel = await asAccount(A, `SELECT status FROM mf_community.scheduled_post WHERE id = $1`, [cancelId]);
    assert.equal(checkCancel.rows[0]?.status, 'CANCELLED');

    // (c) is_ephemeral = true, burn_on_read = false post is redacted in realtime NOTIFY / hydrate_realtime_event and blocked from channel_post_revision
    const { ws: wsB } = await openWs(st, tokB);
    const ephSecret = 'EPHEMERAL_ONLY_SECRET_M3_REG';
    const ephInsert = await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (channel_id, author_id, body, is_ephemeral, burn_on_read)
       VALUES ($1, $2, $3, true, false)
       RETURNING id`,
      [pubChId, A, ephSecret],
    );
    const ephId = ephInsert.rows[0].id;

    const ephWsEv = await wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === ephId);
    assert.equal(ephWsEv.payload.body, '[BURN_ON_READ]');
    assert.doesNotMatch(JSON.stringify(ephWsEv), new RegExp(ephSecret));

    const hydratedEph = await db.workerPool.query(
      `SELECT mf_platform.hydrate_realtime_event('mf_community.channel_post', $1) AS data`,
      [ephId],
    );
    assert.equal(hydratedEph.rows[0]?.data?.body, '[BURN_ON_READ]');
    assert.doesNotMatch(JSON.stringify(hydratedEph.rows[0]?.data), new RegExp(ephSecret));

    await assert.rejects(
      () => asAccount(
        A,
        `INSERT INTO mf_community.channel_post_revision (post_id, revision, editor_id, body)
         VALUES ($1, 1, $2, 'should be blocked')`,
        [ephId, A],
      ),
      /row-level security/i,
    );
    const revApiDenied = await call(`channels/posts/revisions?postId=${ephId}`, { token: tokA });
    assert.equal(revApiDenied.status, 403);
  });
  } finally {
    clearBurnTimers();
    await gateway.close();
    await api.close();
    await db.pool.end();
  }
});
