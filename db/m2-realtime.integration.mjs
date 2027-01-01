import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import test from 'node:test';
import { Client } from 'pg';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { computeWebSocketAccept } from '../apps/realtime/src/hub.mjs';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000006a1';
const B = '00000000-0000-4000-8000-0000000006b2';
const C = '00000000-0000-4000-8000-0000000006c3';
const D = '00000000-0000-4000-8000-0000000006d4';

const SESS_A = '61000000-0000-4000-8000-0000000000a1';
const SESS_B = '61000000-0000-4000-8000-0000000000b2';
const SESS_C = '61000000-0000-4000-8000-0000000000c3';
const SESS_D = '61000000-0000-4000-8000-0000000000d4';

const CH_PUB = '62000000-0000-4000-8000-000000000001';
const CH_PRIV = '62000000-0000-4000-8000-000000000002';
const PROJ = '63000000-0000-4000-8000-000000000001';
const OPP = '63000000-0000-4000-8000-000000000002';
const APP = '63000000-0000-4000-8000-000000000003';
const DM_THREAD = '64000000-0000-4000-8000-000000000001';

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUDIENCE = 'manfund-web';
const ALLOWED_ORIGIN = 'http://127.0.0.1:3000';
const EVIL_ORIGIN = 'https://evil.invalid';

function encodeClientWsFrame(opcode, payload, { fin = true, mask = true } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = data.length;
  const firstByte = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  const maskBit = mask ? 0x80 : 0x00;

  let header;
  if (len < 126) {
    header = Buffer.from([firstByte, maskBit | len]);
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = firstByte;
    header[1] = maskBit | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = firstByte;
    header[1] = maskBit | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  if (!mask) {
    return Buffer.concat([header, data]);
  }
  const maskKey = randomBytes(4);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) {
    masked[i] = data[i] ^ maskKey[i & 3];
  }
  return Buffer.concat([header, maskKey, masked]);
}

function normalizeMsg(raw) {
  if (!raw || typeof raw !== 'object') return { event: '', payload: {} };
  const event = String(raw.event ?? raw.type ?? '');
  const payload = raw.payload && typeof raw.payload === 'object' ? raw.payload : raw;
  return { ...raw, event, payload };
}

/**
 * Clean-room RFC 6455 test client over node:net supporting 7/16/64-bit frames,
 * coalesced reads, ping/pong, close codes, and unmasked/invalid-UTF-8 negative probes.
 */
async function connectWs({ port, path = '/api/v1/realtime/ws', origin = ALLOWED_ORIGIN, headers = {}, timeoutMs = 4000 }) {
  const socket = net.createConnection({ host: '127.0.0.1', port });
  socket.on('error', () => {
    notifyClose({ code: 1006, reason: 'socket_error' });
  });
  await once(socket, 'connect');

  const wsKey = randomBytes(16).toString('base64');
  const reqLines = [
    `GET ${path} HTTP/1.1`,
    `Host: 127.0.0.1:${port}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${wsKey}`,
    'Sec-WebSocket-Version: 13',
  ];
  if (origin !== null) reqLines.push(`Origin: ${origin}`);
  for (const [k, v] of Object.entries(headers)) {
    reqLines.push(`${k}: ${v}`);
  }
  socket.write(reqLines.join('\r\n') + '\r\n\r\n');

  let rawBuf = Buffer.alloc(0);
  let upgraded = false;
  let closedInfo = null;
  let fragOpcode = null;
  let fragChunks = [];

  const events = [];
  const pongs = [];
  const waiters = new Set();
  const closeWaiters = new Set();
  const pongWaiters = new Set();

  const notifyEvent = msg => {
    events.push(msg);
    for (const w of waiters) w();
  };

  const notifyClose = info => {
    if (closedInfo) return;
    closedInfo = info;
    for (const w of closeWaiters) w(info);
  };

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
        const bigLen = rawBuf.readBigUInt64BE(2);
        len = Number(bigLen);
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (rawBuf.length < offset + maskLen + len) return;

      let payload = rawBuf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const key = rawBuf.subarray(offset, offset + 4);
        const out = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ key[i & 3];
        payload = out;
      }
      rawBuf = rawBuf.subarray(offset + maskLen + len);

      if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
        notifyClose({ code, reason });
        socket.end();
        continue;
      }
      if (opcode === 0x9) {
        if (!socket.destroyed) socket.write(encodeClientWsFrame(0xA, payload));
        continue;
      }
      if (opcode === 0xA) {
        pongs.push(payload);
        for (const w of pongWaiters) w(payload);
        continue;
      }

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
        const text = fullPayload.toString('utf8');
        try {
          notifyEvent(normalizeMsg(JSON.parse(text)));
        } catch {
          notifyEvent({ event: '_text', payload: { text }, text });
        }
      }
    }
  };

  const handshakeResult = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`WS handshake timeout for ${path}`));
    }, timeoutMs);

    const onError = err => {
      clearTimeout(timer);
      reject(err);
    };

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
        socket.off('error', onError);
        if (statusCode !== 101) {
          socket.destroy();
          resolve({ statusCode, headers: resHeaders, upgraded: false });
          return;
        }
        assert.equal(resHeaders['sec-websocket-accept'], computeWebSocketAccept(wsKey));
        upgraded = true;
        socket.on('close', () => notifyClose({ code: closedInfo?.code ?? 1006, reason: closedInfo?.reason ?? '' }));
        socket.on('error', () => notifyClose({ code: 1006, reason: 'socket_error' }));
        parseFrames();
        resolve({ statusCode, headers: resHeaders, upgraded: true });
        return;
      }
      parseFrames();
    };

    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', () => {
      if (!upgraded) {
        clearTimeout(timer);
        resolve({ statusCode: 0, headers: {}, upgraded: false });
      }
    });
  });

  if (!handshakeResult.upgraded) {
    return handshakeResult;
  }

  let readCursor = 0;
  return {
    ...handshakeResult,
    events,
    sendRawFrame(opcode, payload, opts) {
      socket.write(encodeClientWsFrame(opcode, payload, opts));
    },
    sendText(text) {
      socket.write(encodeClientWsFrame(0x1, text));
    },
    sendJson(obj) {
      socket.write(encodeClientWsFrame(0x1, JSON.stringify(obj)));
    },
    sendPing(payload = 'ping') {
      socket.write(encodeClientWsFrame(0x9, payload));
    },
    async waitForEvent(predicate, waitMs = timeoutMs) {
      const callerStack = new Error('waitForEvent').stack;
      const scan = () => {
        for (let i = readCursor; i < events.length; i++) {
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
          const err = new Error(`Timed out waiting for WS event after ${waitMs}ms. Seen: ${JSON.stringify(events.slice(readCursor))}`);
          err.stack = `${err.message}\n${callerStack.split('\n').slice(1).join('\n')}`;
          reject(err);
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
      assert.equal(found, undefined, `Unexpected WS event delivered: ${JSON.stringify(found)}`);
    },
    async waitForPong(waitMs = timeoutMs) {
      if (pongs.length > 0) return pongs.shift();
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pongWaiters.delete(onPong);
          reject(new Error('Timed out waiting for WS pong'));
        }, waitMs);
        const onPong = p => {
          clearTimeout(timer);
          pongWaiters.delete(onPong);
          resolve(p);
        };
        pongWaiters.add(onPong);
      });
    },
    async waitForClose(waitMs = timeoutMs) {
      if (closedInfo) return closedInfo;
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          closeWaiters.delete(onClose);
          reject(new Error('Timed out waiting for WS close'));
        }, waitMs);
        const onClose = info => {
          clearTimeout(timer);
          closeWaiters.delete(onClose);
          resolve(info);
        };
        closeWaiters.add(onClose);
      });
    },
    async close(code = 1000) {
      if (!socket.destroyed) {
        try {
          const buf = Buffer.allocUnsafe(2);
          buf.writeUInt16BE(code, 0);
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
          }, 250);
          socket.once('close', () => {
            clearTimeout(tmr);
            resolve();
          });
        });
      }
    },
  };
}

/**
 * Clean-room SSE client over fetch streaming body.
 */
async function connectSse({ port, path = '/api/v1/realtime/stream', origin = ALLOWED_ORIGIN, headers = {}, timeoutMs = 4000 }) {
  const ac = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: {
      ...(origin !== null ? { origin } : {}),
      ...headers,
    },
    signal: ac.signal,
  });

  if (res.status !== 200) {
    const body = await res.text();
    ac.abort();
    return { status: res.status, headers: res.headers, body, connected: false };
  }

  const events = [];
  const waiters = new Set();
  const endWaiters = new Set();
  let ended = false;
  let readCursor = 0;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';

  const dispatchBlock = block => {
    const lines = block.split(/\r?\n/);
    let id = null;
    let sseEvent = 'message';
    const dataLines = [];
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('id:')) id = line.slice(3).trim();
      else if (line.startsWith('event:')) sseEvent = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0 && sseEvent === 'message') return;
    const rawData = dataLines.join('\n');
    let parsed = {};
    try {
      parsed = rawData ? JSON.parse(rawData) : {};
    } catch {
      parsed = { raw: rawData };
    }
    const msg = normalizeMsg({ id, sseEvent, ...parsed, event: parsed.event || sseEvent });
    events.push(msg);
    for (const w of waiters) w();
  };

  (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.search(/\r?\n\r?\n/)) !== -1) {
          const match = /\r?\n\r?\n/.exec(buf);
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + match[0].length);
          if (block.trim()) dispatchBlock(block);
        }
      }
      if (buf.trim()) dispatchBlock(buf);
    } catch {
      // Aborted or stream closed
    } finally {
      ended = true;
      for (const w of endWaiters) w();
    }
  })();

  return {
    status: 200,
    headers: res.headers,
    connected: true,
    events,
    async waitForEvent(predicate, waitMs = timeoutMs) {
      const callerStack = new Error('waitForEvent').stack;
      const scan = () => {
        for (let i = readCursor; i < events.length; i++) {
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
          const err = new Error(`Timed out waiting for SSE event after ${waitMs}ms. Seen: ${JSON.stringify(events.slice(readCursor))}`);
          err.stack = `${err.message}\n${callerStack.split('\n').slice(1).join('\n')}`;
          reject(err);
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
      assert.equal(found, undefined, `Unexpected SSE event delivered: ${JSON.stringify(found)}`);
    },
    async waitForEnd(waitMs = timeoutMs) {
      if (ended) return true;
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          endWaiters.delete(done);
          reject(new Error('Timed out waiting for SSE stream end'));
        }, waitMs);
        const done = () => {
          clearTimeout(timer);
          endWaiters.delete(done);
          resolve(true);
        };
        endWaiters.add(done);
      });
    },
    close() {
      ac.abort();
    },
  };
}

test('Milestone M2 end-to-end: PG LISTEN/NOTIFY, WS/SSE gateway, RFC 6455, CSWSH, filter-before-emit, deadQueue & reaper', async t => {
  const db = await localPostgres(t, { auth: true });
  t.after(() => db.pool.end());
  assert.equal(fixtureDb, 'manfund_synthetic');

  const tokA = randomBytes(24).toString('base64url');
  const tokB = randomBytes(24).toString('base64url');
  const tokC = randomBytes(24).toString('base64url');
  const tokD = randomBytes(24).toString('base64url');
  const shaA = createHash('sha256').update(tokA).digest('hex');
  const shaB = createHash('sha256').update(tokB).digest('hex');
  const shaC = createHash('sha256').update(tokC).digest('hex');
  const shaD = createHash('sha256').update(tokD).digest('hex');

  db.stop();
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('${A}', 'm2-a@example.invalid', now(), now(), true),
      ('${B}', 'm2-b@example.invalid', now(), now(), true),
      ('${C}', 'm2-c@example.invalid', now(), now(), true),
      ('${D}', 'm2-d@example.invalid', now(), now(), true);

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('${ISSUER}', 'm2-sub-a', '${A}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm2-sub-b', '${B}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm2-sub-c', '${C}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm2-sub-d', '${D}', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at) VALUES
      ('${SESS_A}', '${A}', 'dev-m2-a', 1, decode('${shaA}', 'hex'), '${ISSUER}', 'm2-sub-a', '${AUDIENCE}', now() + interval '2 hours'),
      ('${SESS_B}', '${B}', 'dev-m2-b', 1, decode('${shaB}', 'hex'), '${ISSUER}', 'm2-sub-b', '${AUDIENCE}', now() + interval '2 hours'),
      ('${SESS_C}', '${C}', 'dev-m2-c', 1, decode('${shaC}', 'hex'), '${ISSUER}', 'm2-sub-c', '${AUDIENCE}', now() + interval '2 hours'),
      ('${SESS_D}', '${D}', 'dev-m2-d', 1, decode('${shaD}', 'hex'), '${ISSUER}', 'm2-sub-d', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_community.workspace_channel (id, slug, display_name, channel_type, creator_id) VALUES
      ('${CH_PUB}', 'm2-stage-public', 'M2 Stage Public', 'public', '${A}'),
      ('${CH_PRIV}', 'm2-vault-private', 'M2 Vault Private', 'private', '${A}');

    INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES
      ('${CH_PUB}', '${A}', 'owner'),
      ('${CH_PUB}', '${B}', 'member'),
      ('${CH_PUB}', '${C}', 'member'),
      ('${CH_PRIV}', '${A}', 'owner'),
      ('${CH_PRIV}', '${B}', 'member');

    INSERT INTO mf_community.dm_thread (id, initiator_id, recipient_id, status) VALUES
      ('${DM_THREAD}', '${A}', '${B}', 'ACCEPTED');

    INSERT INTO mf_opportunities.project (id, owner_id, title, format, summary, primary_language, region, publisher_verified, photo_id_live_match, evidence_status) VALUES
      ('${PROJ}', '${A}', 'M2 Live Production', 'film', 'Synthetic project for M2 inquiry realtime test', 'Telugu', 'Hyderabad', true, true, 'APPROVED');

    INSERT INTO mf_opportunities.opportunity (id, project_id, owner_id, department, craft_id, title, language, region, engagement_type, pay_status, status) VALUES
      ('${OPP}', '${PROJ}', '${A}', 'Camera', 'cinematographer', 'M2 Camera Lead', 'Telugu', 'Hyderabad', 'CONTRACT', 'UNPAID', 'PUBLISHED');

    INSERT INTO mf_hiring.application (id, opportunity_id, project_id, owner_id, applicant_id, qualifying_basis, status, internal_notes) VALUES
      ('${APP}', '${OPP}', '${PROJ}', '${A}', '${B}', 'PROVISIONAL_PENDING_REVIEW', 'SUBMITTED', 'CONFIDENTIAL_INTERNAL_NOTE_M2');

    INSERT INTO mf_hiring.project_delegate (id, project_id, owner_id, delegate_id, scope, starts_at, expires_at) VALUES
      ('${randomUUID()}', '${PROJ}', '${A}', '${D}', 'INBOX_RESPONDER', now() - interval '1 minute', now() + interval '1 hour');

    CREATE OR REPLACE FUNCTION public._m2_test_exec(p_sql text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $fn$
    BEGIN
      EXECUTE p_sql;
    END $fn$;
    REVOKE ALL ON FUNCTION public._m2_test_exec(text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public._m2_test_exec(text) TO mf_probe;
  `);

  const metaSql = db.sql(`
    SELECT EXISTS(SELECT 1 FROM mf_meta.schema_version WHERE version = 50) AS has_v50,
           (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'mf_identity' AND c.relname = 'realtime_ticket') AS rls_ticket,
           (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'mf_community' AND c.relname = 'account_presence') AS rls_presence,
           has_function_privilege('mf_auth', 'mf_identity.issue_realtime_ticket(bytea, bytea, text, integer)', 'EXECUTE') AS auth_issue,
           has_function_privilege('mf_auth', 'mf_identity.consume_realtime_ticket(bytea, text)', 'EXECUTE') AS auth_consume,
           has_function_privilege('mf_auth', 'mf_identity.resolve_realtime_session(bytea)', 'EXECUTE') AS auth_resolve,
           has_function_privilege('mf_auth', 'mf_identity.check_active_sessions(uuid[])', 'EXECUTE') AS auth_check,
           has_function_privilege('mf_auth', 'mf_identity.refresh_realtime_subscriber_state(uuid)', 'EXECUTE') AS auth_refresh,
           has_function_privilege('mf_auth', 'mf_platform.hydrate_realtime_event(text, uuid)', 'EXECUTE') AS auth_hydrate,
           has_function_privilege('mf_processor', 'mf_identity.consume_realtime_ticket(bytea, text)', 'EXECUTE') AS proc_consume,
           has_function_privilege('mf_processor', 'mf_identity.resolve_realtime_session(bytea)', 'EXECUTE') AS proc_resolve,
           has_function_privilege('mf_processor', 'mf_identity.check_active_sessions(uuid[])', 'EXECUTE') AS proc_check,
           has_function_privilege('mf_processor', 'mf_identity.refresh_realtime_subscriber_state(uuid)', 'EXECUTE') AS proc_refresh,
           has_function_privilege('mf_processor', 'mf_platform.hydrate_realtime_event(text, uuid)', 'EXECUTE') AS proc_hydrate;
  `);
  db.start();

  const openHandles = new Set();
  const trackWs = ws => {
    if (ws && typeof ws.close === 'function') openHandles.add(ws);
    return ws;
  };
  const trackSse = sse => {
    if (sse && typeof sse.close === 'function') openHandles.add(sse);
    return sse;
  };
  t.after(async () => {
    for (const h of openHandles) {
      await Promise.resolve(h.close()).catch(() => {});
    }
    openHandles.clear();
  });

  const adminExec = async sqlText => {
    await db.pool.query('SELECT public._m2_test_exec($1)', [sqlText]);
  };

  const asAccount = async (accountId, sqlText, params = []) => {
    const client = await db.authPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('manfund.account_id', $1, true)`, [accountId]);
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

  // Direct mf_processor PG listener to assert 8000-byte pg_notify safety and inspect raw envelopes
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
      assert.ok(
        Buffer.byteLength(msg.payload, 'utf8') <= 8000,
        `pg_notify payload exceeded 8000 bytes: ${Buffer.byteLength(msg.payload, 'utf8')}`,
      );
      rawNotifies.push(JSON.parse(msg.payload));
    }
  });
  await rawPgClient.query('LISTEN mf_realtime');
  t.after(async () => {
    await rawPgClient.end().catch(() => {});
  });

  const api = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => api.close());
  const supersetBase = `${await api.getUrl()}/api/v1/superset/`;

  const gateway = await startRealtimeGateway({
    host: '127.0.0.1',
    port: 0,
    allowedOrigins: [ALLOWED_ORIGIN, 'http://localhost:3000'],
    authPool: db.authPool,
    workerPool: db.workerPool,
    pgConfig: {
      host: db.workerPool.options.host,
      port: db.workerPool.options.port,
      database: fixtureDb,
      user: 'mf_processor',
      ssl: false,
    },
    authCheckIntervalMs: 200,
    deadQueueSize: 8,
  });
  t.after(async () => {
    if (typeof gateway.stop === 'function') await gateway.stop();
    else if (typeof gateway.close === 'function') await gateway.close();
    else gateway.server?.close();
  });
  const rtPort = gateway.port ?? gateway.server?.address()?.port;
  assert.ok(Number.isInteger(rtPort) && rtPort > 0, 'Expected realtime gateway to bind an ephemeral port');

  const issueSupersetTicket = async (token, origin = ALLOWED_ORIGIN) => {
    const res = await fetch(supersetBase + 'realtime/ticket', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        ...(origin ? { origin } : {}),
        'content-type': 'application/json',
      },
      body: '{}',
    });
    const payload = await res.json();
    return { status: res.status, payload };
  };

  // ── 1. Schema v50, Forced RLS & Role Separation ─────────────────────────────
  await t.test('schema v50, forced RLS, and mf_auth vs mf_processor role separation', async () => {
    for (const col of [
      'has_v50', 'rls_ticket', 'rls_presence', 'auth_issue',
      'proc_consume', 'proc_resolve', 'proc_check', 'proc_refresh', 'proc_hydrate',
    ]) {
      assert.match(metaSql, new RegExp(`${col} = "t"`), `Expected ${col} = true`);
    }
    for (const col of ['auth_consume', 'auth_resolve', 'auth_check', 'auth_refresh', 'auth_hydrate']) {
      assert.match(metaSql, new RegExp(`${col} = "f"`), `Expected ${col} = false`);
    }

    // Runtime execution check: mf_auth fails with permission denied; mf_processor succeeds
    await assert.rejects(
      () => db.authPool.query(`SELECT mf_platform.hydrate_realtime_event('mf_community.channel_post', $1::uuid)`, [randomUUID()]),
      /permission denied/i,
    );
    await assert.rejects(
      () => db.authPool.query(`SELECT mf_identity.refresh_realtime_subscriber_state($1::uuid)`, [SESS_A]),
      /permission denied/i,
    );
    await assert.rejects(
      () => db.authPool.query(`SELECT mf_identity.consume_realtime_ticket($1::bytea, $2)`, [Buffer.alloc(32, 1), ALLOWED_ORIGIN]),
      /permission denied/i,
    );
    await assert.rejects(
      () => db.authPool.query(`SELECT mf_identity.check_active_sessions(ARRAY[$1::uuid])`, [SESS_A]),
      /permission denied/i,
    );

    const procCheck = await db.workerPool.query(`SELECT mf_identity.check_active_sessions(ARRAY[$1::uuid]) AS active`, [SESS_A]);
    assert.deepEqual(procCheck.rows[0].active, [SESS_A]);
    const procRefresh = await db.workerPool.query(`SELECT mf_identity.refresh_realtime_subscriber_state($1::uuid) AS state`, [SESS_A]);
    assert.equal(procRefresh.rows[0].state.ok, true);
    assert.equal(procRefresh.rows[0].state.accountId, A);
  });

  // ── 2. Ticket API, Cookie Auth & CSWSH 403 Protection ──────────────────────
  await t.test('ticket API (Superset + Gateway), single-use ticket, cookie auth, and CSWSH 403 checks', async () => {
    const health = await fetch(`http://127.0.0.1:${rtPort}/api/v1/realtime/health`).then(r => r.json());
    assert.equal(health.status, 'ok');
    assert.equal(health.pgListening, true);

    // Wrong Origin rejected with 403 on Superset ticket, Gateway ticket, SSE stream, and WS upgrade
    const badSupersetTicket = await issueSupersetTicket(tokA, EVIL_ORIGIN);
    assert.equal(badSupersetTicket.status, 403);

    const badGwTicket = await fetch(`http://127.0.0.1:${rtPort}/api/v1/realtime/ticket`, {
      method: 'POST',
      headers: { origin: EVIL_ORIGIN, authorization: `Bearer ${tokA}` },
    });
    assert.equal(badGwTicket.status, 403);

    const okTicket = await issueSupersetTicket(tokA, ALLOWED_ORIGIN);
    assert.equal(okTicket.status, 201);
    assert.ok(typeof okTicket.payload.ticket === 'string' && okTicket.payload.ticket.length >= 16);
    assert.equal(okTicket.payload.ttlSeconds, 30);
    assert.equal(okTicket.payload.wsPath, '/api/v1/realtime/ws');
    assert.equal(okTicket.payload.ssePath, '/api/v1/realtime/stream');

    const badSseOrigin = await connectSse({
      port: rtPort,
      path: `/api/v1/realtime/stream?ticket=${encodeURIComponent(okTicket.payload.ticket)}`,
      origin: EVIL_ORIGIN,
    });
    assert.equal(badSseOrigin.status, 403);

    const badSseSecFetch = await connectSse({
      port: rtPort,
      path: `/api/v1/realtime/stream?ticket=${encodeURIComponent(okTicket.payload.ticket)}`,
      origin: ALLOWED_ORIGIN,
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    assert.equal(badSseSecFetch.status, 403);

    const badWsOrigin = await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(okTicket.payload.ticket)}`,
      origin: EVIL_ORIGIN,
    });
    assert.equal(badWsOrigin.statusCode, 403);

    // Valid ticket connects WS, and reusing the same single-use ticket fails with 401
    const wsA = trackWs(await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(okTicket.payload.ticket)}`,
      origin: ALLOWED_ORIGIN,
    }));
    assert.equal(wsA.statusCode, 101);
    const connEv = await wsA.waitForEvent(e => e.event === 'connected');
    assert.ok(connEv.payload?.connectionId || connEv.connectionId);
    await wsA.close();

    const replayTicketWs = await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(okTicket.payload.ticket)}`,
      origin: ALLOWED_ORIGIN,
    });
    assert.equal(replayTicketWs.statusCode, 401);

    // Gateway POST /api/v1/realtime/ticket + HttpOnly cookie auth (mf_session & mf_oidc_session)
    const gwTicketRes = await fetch(`http://127.0.0.1:${rtPort}/api/v1/realtime/ticket`, {
      method: 'POST',
      headers: { origin: ALLOWED_ORIGIN, cookie: `mf_session=${tokB}` },
    });
    assert.equal(gwTicketRes.status, 201);
    const gwTicketJson = await gwTicketRes.json();
    assert.ok(gwTicketJson.ticket);

    const sseViaTicket = trackSse(await connectSse({
      port: rtPort,
      path: `/api/v1/realtime/stream?ticket=${encodeURIComponent(gwTicketJson.ticket)}`,
      origin: ALLOWED_ORIGIN,
    }));
    assert.equal(sseViaTicket.status, 200);
    await sseViaTicket.waitForEvent(e => e.event === 'connected');
    sseViaTicket.close();

    const wsViaCookie = trackWs(await connectWs({
      port: rtPort,
      path: '/api/v1/realtime/ws',
      origin: ALLOWED_ORIGIN,
      headers: { cookie: `mf_oidc_session=${tokB}` },
    }));
    assert.equal(wsViaCookie.statusCode, 101);
    await wsViaCookie.waitForEvent(e => e.event === 'connected');
    await wsViaCookie.close();
  });

  // ── 3. RFC 6455 Frame Parser & Encoder (>64KB, Ping/Pong, 1007, 1002) ───────
  await t.test('RFC 6455 >64KB (70KB) frame round-trip, ping/pong, invalid UTF-8 1007, and unmasked 1002', async () => {
    const tRes = await issueSupersetTicket(tokA);
    const ws = trackWs(await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tRes.payload.ticket)}`,
    }));
    assert.equal(ws.statusCode, 101);
    await ws.waitForEvent(e => e.event === 'connected');

    // Ping -> auto-Pong
    ws.sendPing('m2-hb');
    const pong = await ws.waitForPong();
    assert.equal(pong.toString('utf8'), 'm2-hb');

    // >64KB (70KB) masked client JSON echo frame -> 64-bit length server response
    const bigText = 'Z'.repeat(70_000);
    ws.sendJson({ type: 'echo', payload: { text: bigText } });
    const echoEv = await ws.waitForEvent(
      e => (e.payload?.text ?? e.text) === bigText,
    );
    assert.equal((echoEv.payload?.text ?? echoEv.text).length, 70_000);

    // Invalid UTF-8 text frame -> close code 1007
    ws.sendRawFrame(0x1, Buffer.from([0xff, 0xfe, 0x80, 0xc3, 0x28]), { mask: true });
    const close1007 = await ws.waitForClose();
    assert.equal(close1007.code, 1007);
    await ws.close();

    // Unmasked client frame -> close code 1002
    const tRes2 = await issueSupersetTicket(tokA);
    const wsUnmasked = trackWs(await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tRes2.payload.ticket)}`,
    }));
    assert.equal(wsUnmasked.statusCode, 101);
    await wsUnmasked.waitForEvent(e => e.event === 'connected');
    wsUnmasked.sendRawFrame(0x1, Buffer.from('{"type":"ping"}', 'utf8'), { mask: false });
    const close1002 = await wsUnmasked.waitForClose();
    assert.equal(close1002.code, 1002);
    await wsUnmasked.close();
  });

  // ── 4. Live PG Triggers + >8KB Hydration + Burned Post + All 12 Tables ────
  await t.test('PG triggers across all realtime tables + >8KB hydration + burned post protection over WS & SSE', async () => {
    const tWsA = await issueSupersetTicket(tokA);
    const tWsB = await issueSupersetTicket(tokB);
    const tSseB = await issueSupersetTicket(tokB);
    const tWsC = await issueSupersetTicket(tokC);
    const tWsD = await issueSupersetTicket(tokD);

    const wsA = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsA.payload.ticket)}` }));
    const wsB = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsB.payload.ticket)}` }));
    const sseB = trackSse(await connectSse({ port: rtPort, path: `/api/v1/realtime/stream?ticket=${encodeURIComponent(tSseB.payload.ticket)}` }));
    const wsC = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsC.payload.ticket)}` }));
    const wsD = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsD.payload.ticket)}` }));

    t.after(async () => {
      await wsA.close();
      await wsB.close();
      sseB.close();
      await wsC.close();
      await wsD.close();
    });

    await Promise.all([
      wsA.waitForEvent(e => e.event === 'connected'),
      wsB.waitForEvent(e => e.event === 'connected'),
      sseB.waitForEvent(e => e.event === 'connected'),
      wsC.waitForEvent(e => e.event === 'connected'),
      wsD.waitForEvent(e => e.event === 'connected'),
    ]);

    // 4a. channel_post INSERT (>8KB body = 9500 bytes -> truncated notify + full hydrated delivery)
    const longBody = 'L'.repeat(9500) + '-END-M2';
    const longPostId = randomUUID();
    const rawCountBefore = rawNotifies.length;
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, $4)`,
      [longPostId, CH_PUB, A, longBody],
    );
    const [wsLongB, sseLongB] = await Promise.all([
      wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === longPostId),
      sseB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === longPostId),
    ]);
    assert.equal(wsLongB.payload.body, longBody);
    assert.equal(sseLongB.payload.body, longBody);
    const longNotify = rawNotifies.slice(rawCountBefore).find(n => n.id === longPostId);
    assert.ok(longNotify, 'Expected raw PG NOTIFY for >8KB channel_post');
    assert.equal(longNotify.needsHydration, true);

    // 4b. channel_post UPDATE & DELETE
    await asAccount(A, `UPDATE mf_community.channel_post SET body = 'Edited M2 line', revision = 2 WHERE id = $1`, [longPostId]);
    await Promise.all([
      wsB.waitForEvent(e => e.event === 'post.updated' && e.payload?.id === longPostId),
      sseB.waitForEvent(e => e.event === 'post.updated' && e.payload?.id === longPostId),
    ]);
    await asAccount(A, `DELETE FROM mf_community.channel_post WHERE id = $1`, [longPostId]);
    await wsB.waitForEvent(e => e.event === 'post.deleted' && e.payload?.id === longPostId);

    // 4c. Burned ephemeral channel_post MUST NEVER leak original secret body
    const secretPostId = randomUUID();
    const secretText = 'TOP_SECRET_BURN_SLATE_9911';
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body, is_ephemeral, burn_on_read)
       VALUES ($1, $2, $3, $4, true, true)`,
      [secretPostId, CH_PRIV, A, secretText],
    );
    await wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === secretPostId);

    const burnNotifyStart = rawNotifies.length;
    await asAccount(B, `SELECT mf_community.burn_ephemeral_post($1, $2)`, [secretPostId, B]);
    const burnedEv = await wsB.waitForEvent(e => e.event === 'post.burned' && e.payload?.id === secretPostId);
    assert.doesNotMatch(JSON.stringify(burnedEv), new RegExp(secretText));
    const burnedHydrated = await db.workerPool.query(
      `SELECT mf_platform.hydrate_realtime_event('mf_community.channel_post', $1::uuid) AS data`,
      [secretPostId],
    );
    assert.equal(burnedHydrated.rows[0].data.body, '[BURNED]');
    assert.doesNotMatch(JSON.stringify(rawNotifies.slice(burnNotifyStart)), new RegExp(secretText));

    // 4d. feed_post (INSERT, UPDATE, DELETE) + post_comment (INSERT, UPDATE, DELETE)
    const pubFeedId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.feed_post (id, author_id, title, body, visibility, moderation_state)
       VALUES ($1, $2, 'Public Call Sheet', 'Shooting starts at 06:00 IST', 'PUBLIC', 'VISIBLE')`,
      [pubFeedId, A],
    );
    await Promise.all([
      wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === pubFeedId),
      sseB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === pubFeedId),
    ]);

    const pubCommentId = randomUUID();
    await asAccount(
      B,
      `INSERT INTO mf_community.post_comment (id, post_id, author_id, body) VALUES ($1, $2, $3, 'Copy that, camera ready')`,
      [pubCommentId, pubFeedId, B],
    );
    await wsA.waitForEvent(e => e.event === 'post.commented' && e.payload?.id === pubCommentId);
    await asAccount(B, `UPDATE mf_community.post_comment SET body = 'Copy that, camera rolling' WHERE id = $1`, [pubCommentId]);
    await wsA.waitForEvent(e => e.event === 'post.comment_updated' && e.payload?.id === pubCommentId);
    await asAccount(B, `DELETE FROM mf_community.post_comment WHERE id = $1`, [pubCommentId]);
    await wsA.waitForEvent(e => e.event === 'post.comment_deleted' && e.payload?.id === pubCommentId);

    // feed_post UPDATE to HIDDEN restricts visibility & omits body in hydration, then DELETE
    await asAccount(
      A,
      `UPDATE mf_community.feed_post SET moderation_state = 'HIDDEN' WHERE id = $1`,
      [pubFeedId],
    );
    await Promise.all([
      wsA.waitForEvent(e => e.event === 'post.updated' && e.payload?.id === pubFeedId),
      wsC.assertNoEvent(e => e.event === 'post.updated' && e.payload?.id === pubFeedId),
    ]);
    const hiddenFeedHydrated = await db.workerPool.query(
      `SELECT mf_platform.hydrate_realtime_event('mf_community.feed_post', $1::uuid) AS data`,
      [pubFeedId],
    );
    assert.equal(hiddenFeedHydrated.rows[0].data.body ?? null, null);
    await asAccount(A, `DELETE FROM mf_community.feed_post WHERE id = $1`, [pubFeedId]);
    await wsA.waitForEvent(e => e.event === 'post.deleted' && e.payload?.id === pubFeedId);

    // 4e. dm_thread UPDATE + dm_message INSERT (delivered only to A & B, never C)
    await asAccount(A, `UPDATE mf_community.dm_thread SET allow_attachments = true WHERE id = $1`, [DM_THREAD]);
    await Promise.all([
      wsB.waitForEvent(e => e.event === 'dm.thread_updated' && e.payload?.id === DM_THREAD),
      wsC.assertNoEvent(e => e.event === 'dm.thread_updated' && e.payload?.id === DM_THREAD),
    ]);
    const dmId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.dm_message (id, thread_id, sender_id, body) VALUES ($1, $2, $3, 'Private DM cue 42')`,
      [dmId, DM_THREAD, A],
    );
    await Promise.all([
      wsB.waitForEvent(e => e.event === 'dm.message' && e.payload?.id === dmId),
      sseB.waitForEvent(e => e.event === 'dm.message' && e.payload?.id === dmId),
      wsC.assertNoEvent(e => e.payload?.id === dmId),
    ]);

    // 4f. inquiry_message INSERT + UPDATE (delivered to A, B, and active INBOX_RESPONDER delegate D; never C; never internal_notes)
    const inqId = randomUUID();
    await asAccount(
      B,
      `INSERT INTO mf_hiring.inquiry_message (id, application_id, sender_id, owner_id, applicant_id, body)
       VALUES ($1, $2, $3, $4, $5, 'Can you share availability for Tuesday?')`,
      [inqId, APP, B, A, B],
    );
    const [inqA, inqD] = await Promise.all([
      wsA.waitForEvent(e => e.event === 'dm.inquiry' && e.payload?.id === inqId),
      wsD.waitForEvent(e => e.event === 'dm.inquiry' && e.payload?.id === inqId),
      wsC.assertNoEvent(e => e.payload?.id === inqId),
    ]);
    assert.doesNotMatch(JSON.stringify(inqA), /CONFIDENTIAL_INTERNAL_NOTE_M2/);
    assert.doesNotMatch(JSON.stringify(inqD), /CONFIDENTIAL_INTERNAL_NOTE_M2/);
    await asAccount(A, `UPDATE mf_hiring.inquiry_message SET read_at = clock_timestamp() WHERE id = $1`, [inqId]);
    await wsB.waitForEvent(e => e.event === 'dm.inquiry' && e.payload?.id === inqId);

    // 4g. workspace_channel (public broadcast + UPDATE + private creator-only + channel_member refresh)
    const newPubChan = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.workspace_channel (id, slug, display_name, channel_type, creator_id)
       VALUES ($1, 'm2-sound-dept', 'Sound Dept', 'public', $2)`,
      [newPubChan, A],
    );
    await wsB.waitForEvent(e => e.event === 'channel.created' && (e.payload?.channelId === newPubChan || e.payload?.id === newPubChan));
    await adminExec(`UPDATE mf_community.workspace_channel SET purpose = 'Updated M2 sound room' WHERE id = '${newPubChan}'`);
    await wsB.waitForEvent(e => e.event === 'channel.updated' && (e.payload?.channelId === newPubChan || e.payload?.id === newPubChan));

    const newPrivChan = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.workspace_channel (id, slug, display_name, channel_type, creator_id)
       VALUES ($1, 'm2-secret-room', 'Secret Room', 'private', $2)`,
      [newPrivChan, A],
    );
    await Promise.all([
      wsA.waitForEvent(e => e.event === 'channel.created' && (e.payload?.channelId === newPrivChan || e.payload?.id === newPrivChan)),
      wsC.assertNoEvent(e => e.event === 'channel.created' && (e.payload?.channelId === newPrivChan || e.payload?.id === newPrivChan)),
    ]);

    // Adding A (owner) & C (member) to newPrivChan triggers channel.member_added & live membership refresh so C receives next post
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES ($1, $2, 'owner')`,
      [newPrivChan, A],
    );
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES ($1, $2, 'member')`,
      [newPrivChan, C],
    );
    await wsC.waitForEvent(e => e.event === 'channel.member_added');
    const postInNewPriv = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'Welcome C to private room')`,
      [postInNewPriv, newPrivChan, A],
    );
    await wsC.waitForEvent(e => e.event === 'post.created' && e.payload?.id === postInNewPriv);

    // 4h. notification_inbox INSERT + UPDATE (only recipient B)
    const notifId = randomUUID();
    await adminExec(
      `INSERT INTO mf_hiring.notification_inbox (id, recipient_id, event_type, title, summary, resource_ref, idempotency_key)
       VALUES ('${notifId}', '${B}', 'APPLICATION_STATUS', 'Shortlisted', 'Your reel was shortlisted', '/applications/1', 'm2-notif-${notifId}')`,
    );
    await Promise.all([
      wsB.waitForEvent(e => e.event === 'notification.created' && e.payload?.id === notifId),
      sseB.waitForEvent(e => e.event === 'notification.created' && e.payload?.id === notifId),
      wsC.assertNoEvent(e => e.payload?.id === notifId),
    ]);
    await asAccount(B, `UPDATE mf_hiring.notification_inbox SET read_at = clock_timestamp() WHERE id = $1`, [notifId]);
    await wsB.waitForEvent(e => e.event === 'notification.updated' && e.payload?.id === notifId);

    // 4i. account_presence INSERT + UPDATE via Superset POST /api/v1/superset/presence + GET
    const presRes = await fetch(supersetBase + 'presence', {
      method: 'POST',
      headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'away', customText: 'On sound stage 2' }),
    });
    assert.equal(presRes.status, 200);
    await Promise.all([
      wsB.waitForEvent(e => e.event === 'presence.updated' && e.payload?.accountId === A && e.payload?.status === 'away'),
      sseB.waitForEvent(e => e.event === 'presence.updated' && e.payload?.accountId === A && e.payload?.status === 'away'),
    ]);
    const presUpd = await fetch(supersetBase + 'presence', {
      method: 'POST',
      headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'dnd', customText: 'Rolling take 4' }),
    });
    assert.equal(presUpd.status, 200);
    await wsB.waitForEvent(e => e.event === 'presence.updated' && e.payload?.accountId === A && e.payload?.status === 'dnd');
    const getPres = await fetch(supersetBase + 'presence', { headers: { authorization: `Bearer ${tokB}` } });
    assert.equal(getPres.status, 200);
    const getPresJson = await getPres.json();
    assert.ok(JSON.stringify(getPresJson).includes('Rolling take 4'));
  });

  // ── 4b. Fail-closed pg_notify overflow & authoritative hydration (>200 delegates) ─
  await t.test('inquiry_message with >200 active INBOX_RESPONDER delegates (>7800B) fails closed in pg_notify and restores via hydrate_realtime_event without leaking', async () => {
    const tWsA = await issueSupersetTicket(tokA);
    const tWsB = await issueSupersetTicket(tokB);
    const tWsC = await issueSupersetTicket(tokC);
    const tWsD = await issueSupersetTicket(tokD);

    const wsA = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsA.payload.ticket)}` }));
    const wsB = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsB.payload.ticket)}` }));
    const wsC = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsC.payload.ticket)}` }));
    const wsD = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsD.payload.ticket)}` }));

    t.after(async () => {
      await wsA.close();
      await wsB.close();
      await wsC.close();
      await wsD.close();
    });

    await Promise.all([
      wsA.waitForEvent(e => e.event === 'connected'),
      wsB.waitForEvent(e => e.event === 'connected'),
      wsC.waitForEvent(e => e.event === 'connected'),
      wsD.waitForEvent(e => e.event === 'connected'),
    ]);

    // Seed >200 active INBOX_RESPONDER delegates so recipientIds JSON exceeds 7800 bytes
    await adminExec(`
      WITH new_delegates AS (
        SELECT ('00000000-0000-4000-8200-' || lpad(to_hex(g), 12, '0'))::uuid AS acct_id,
               'm2-del-' || g::text || '@example.invalid' AS email
        FROM generate_series(1, 220) AS g
      ),
      ins_accts AS (
        INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible)
        SELECT acct_id, email, now(), now(), true
        FROM new_delegates
        ON CONFLICT (id) DO NOTHING
      )
      INSERT INTO mf_hiring.project_delegate (id, project_id, owner_id, delegate_id, scope, starts_at, expires_at)
      SELECT gen_random_uuid(), '${PROJ}', '${A}', acct_id, 'INBOX_RESPONDER', now() - interval '1 minute', now() + interval '1 hour'
      FROM new_delegates
      ON CONFLICT DO NOTHING;
    `);

    const overflowInqId = randomUUID();
    const rawIdxBefore = rawNotifies.length;
    await asAccount(
      B,
      `INSERT INTO mf_hiring.inquiry_message (id, application_id, sender_id, owner_id, applicant_id, body)
       VALUES ($1, $2, $3, $4, $5, 'Overflow delegate recipient list check')`,
      [overflowInqId, APP, B, A, B],
    );

    await Promise.all([
      wsA.waitForEvent(e => e.event === 'dm.inquiry' && e.payload?.id === overflowInqId),
      wsB.waitForEvent(e => e.event === 'dm.inquiry' && e.payload?.id === overflowInqId),
      wsD.waitForEvent(e => e.event === 'dm.inquiry' && e.payload?.id === overflowInqId),
      wsC.assertNoEvent(e => e.payload?.id === overflowInqId),
    ]);

    const overflowNotify = rawNotifies.slice(rawIdxBefore).find(n => n.id === overflowInqId);
    assert.ok(overflowNotify, 'Expected raw PG NOTIFY for overflow inquiry_message');
    assert.ok(Buffer.byteLength(JSON.stringify(overflowNotify), 'utf8') <= 8000);
    assert.deepEqual(overflowNotify.recipientIds, [], 'Overflow recipientIds must fail closed to [] (never null)');
    assert.equal(overflowNotify.needsHydration, true);

    const hydratedInq = await db.workerPool.query(
      `SELECT mf_platform.hydrate_realtime_event('mf_hiring.inquiry_message', $1::uuid) AS data`,
      [overflowInqId],
    );
    const recips = hydratedInq.rows[0]?.data?.recipientIds;
    assert.ok(Array.isArray(recips) && recips.length >= 223, `Expected >= 223 hydrated recipientIds, got ${recips?.length}`);
    assert.ok(recips.includes(A));
    assert.ok(recips.includes(B));
    assert.ok(recips.includes(D));
    assert.equal(recips.includes(C), false);

    // Also verify authoritative recipientIds in hydrate_realtime_event for dm_message and notification_inbox
    const dmHydrateId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.dm_message (id, thread_id, sender_id, body) VALUES ($1, $2, $3, 'Hydrate recipientIds DM')`,
      [dmHydrateId, DM_THREAD, A],
    );
    const hydratedDm = await db.workerPool.query(
      `SELECT mf_platform.hydrate_realtime_event('mf_community.dm_message', $1::uuid) AS data`,
      [dmHydrateId],
    );
    assert.deepEqual(hydratedDm.rows[0]?.data?.recipientIds?.slice().sort(), [A, B].sort());

    const notifHydrateId = randomUUID();
    await adminExec(
      `INSERT INTO mf_hiring.notification_inbox (id, recipient_id, event_type, title, summary, resource_ref, idempotency_key)
       VALUES ('${notifHydrateId}', '${B}', 'APPLICATION_STATUS', 'Hydrate Notif', 'Check recipientIds', '/applications/2', 'm2-hyd-${notifHydrateId}')`,
    );
    const hydratedNotif = await db.workerPool.query(
      `SELECT mf_platform.hydrate_realtime_event('mf_hiring.notification_inbox', $1::uuid) AS data`,
      [notifHydrateId],
    );
    assert.deepEqual(hydratedNotif.rows[0]?.data?.recipientIds, [B]);

    // Cleanup extra 220 delegates
    await adminExec(`DELETE FROM mf_hiring.project_delegate WHERE project_id = '${PROJ}' AND delegate_id <> '${D}'`);
  });

  // ── 5. Filter-before-emit Enforcement & Privacy Invariants ─────────────────
  await t.test('filter-before-emit: membership, safety_block (2-way + blocker-only notify), mod_list, thread_mute, CustomFilter, non-public posts', async () => {
    const tWsA = await issueSupersetTicket(tokA);
    const tWsB = await issueSupersetTicket(tokB);
    const tWsC = await issueSupersetTicket(tokC);

    const wsA = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsA.payload.ticket)}` }));
    const wsB = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsB.payload.ticket)}` }));
    const wsC = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tWsC.payload.ticket)}` }));

    t.after(async () => {
      await wsA.close();
      await wsB.close();
      await wsC.close();
    });

    await Promise.all([
      wsA.waitForEvent(e => e.event === 'connected'),
      wsB.waitForEvent(e => e.event === 'connected'),
      wsC.waitForEvent(e => e.event === 'connected'),
    ]);

    // 5a. Private channel post dropped for non-member C
    const privPostId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'Members-only slate')`,
      [privPostId, CH_PRIV, A],
    );
    await Promise.all([
      wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === privPostId),
      wsC.assertNoEvent(e => e.payload?.id === privPostId),
    ]);

    // 5b. Non-public feed_post and post_comment on non-public parent never leak beyond authorized authors
    const privFeedId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.feed_post (id, author_id, title, body, visibility, moderation_state)
       VALUES ($1, $2, 'Private Draft Post', 'Private script idea do not broadcast', 'PRIVATE', 'VISIBLE')`,
      [privFeedId, A],
    );
    await Promise.all([
      wsA.waitForEvent(e => e.event === 'post.created' && e.payload?.id === privFeedId),
      wsB.assertNoEvent(e => e.payload?.id === privFeedId),
      wsC.assertNoEvent(e => e.payload?.id === privFeedId),
    ]);

    const privCommentId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.post_comment (id, post_id, author_id, body)
       VALUES ($1, $2, $3, 'Private author note on private post')`,
      [privCommentId, privFeedId, A],
    );
    await Promise.all([
      wsA.waitForEvent(e => e.event === 'post.commented' && e.payload?.id === privCommentId),
      wsB.assertNoEvent(e => e.payload?.id === privCommentId),
      wsC.assertNoEvent(e => e.payload?.id === privCommentId),
    ]);

    // 5c. safety_block: notifies ONLY blocker (B), NEVER blocked (C); drops events in BOTH directions
    await asAccount(B, `INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ($1, $2)`, [B, C]);
    await Promise.all([
      wsB.waitForEvent(e => e.event === 'filters_changed'),
      wsC.assertNoEvent(e => e.event === 'filters_changed'),
    ]);

    const cToPubId = randomUUID();
    await asAccount(
      C,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'Message from C while blocked by B')`,
      [cToPubId, CH_PUB, C],
    );
    await Promise.all([
      wsA.waitForEvent(e => e.event === 'post.created' && e.payload?.id === cToPubId),
      wsB.assertNoEvent(e => e.payload?.id === cToPubId),
    ]);

    const bToPubId = randomUUID();
    await asAccount(
      B,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'Message from B invisible to blocked C')`,
      [bToPubId, CH_PUB, B],
    );
    await Promise.all([
      wsA.waitForEvent(e => e.event === 'post.created' && e.payload?.id === bToPubId),
      wsC.assertNoEvent(e => e.payload?.id === bToPubId),
    ]);

    // Cleanup safety_block so C & B can participate in subsequent tests
    await asAccount(B, `DELETE FROM mf_profile.safety_block WHERE blocker_id = $1 AND blocked_id = $2`, [B, C]);
    await wsB.waitForEvent(e => e.event === 'filters_changed');

    // 5d. mod_list mute (INSERT, UPDATE, DELETE): C mutes A via mod_list -> drops A's posts for C
    const modListId = randomUUID();
    await adminExec(
      `INSERT INTO mf_governance.mod_list (id, owner_id, title, purpose, member_account_ids)
       VALUES ('${modListId}', '${C}', 'M2 Muted Creators', 'mute', ARRAY[]::uuid[])`,
    );
    await wsC.waitForEvent(e => e.event === 'filters_changed');
    await adminExec(
      `UPDATE mf_governance.mod_list SET member_account_ids = ARRAY['${A}'::uuid] WHERE id = '${modListId}'`,
    );
    await wsC.waitForEvent(e => e.event === 'filters_changed');

    const mutedAuthorPostId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'A post muted by C mod_list')`,
      [mutedAuthorPostId, CH_PUB, A],
    );
    await Promise.all([
      wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === mutedAuthorPostId),
      wsC.assertNoEvent(e => e.payload?.id === mutedAuthorPostId),
    ]);
    await adminExec(`DELETE FROM mf_governance.mod_list WHERE id = '${modListId}'`);
    await wsC.waitForEvent(e => e.event === 'filters_changed');

    // 5e. thread_mute: B mutes rootPostId -> drops reply under that rootPostId for B
    const rootPostId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'Root thread post')`,
      [rootPostId, CH_PUB, A],
    );
    await wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === rootPostId);

    await adminExec(
      `INSERT INTO mf_governance.thread_mute (account_id, root_post_id) VALUES ('${B}', '${rootPostId}')`,
    );
    await wsB.waitForEvent(e => e.event === 'filters_changed');

    const replyPostId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, root_post_id, body)
       VALUES ($1, $2, $3, $4, 'Reply in muted thread')`,
      [replyPostId, CH_PUB, A, rootPostId],
    );
    await Promise.all([
      wsC.waitForEvent(e => e.event === 'post.created' && e.payload?.id === replyPostId),
      wsB.assertNoEvent(e => e.payload?.id === replyPostId),
    ]);
    await adminExec(`DELETE FROM mf_governance.thread_mute WHERE account_id = '${B}' AND root_post_id = '${rootPostId}'`);
    await wsB.waitForEvent(e => e.event === 'filters_changed');

    // 5f. CustomFilter: hide drops before emit; blur/warn attaches filterMatch; mandatory security notif bypasses hide
    const hideFilterId = randomUUID();
    const blurFilterId = randomUUID();
    await asAccount(
      B,
      `INSERT INTO mf_governance.custom_filter (id, account_id, phrase, action, contexts) VALUES
       ($1, $3, 'secret-spoiler', 'hide', ARRAY['feed', 'notifications']),
       ($2, $3, 'mild-caution', 'blur', ARRAY['feed'])`,
      [hideFilterId, blurFilterId, B],
    );
    await wsB.waitForEvent(e => e.event === 'filters_changed');

    const hiddenPostId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'Contains secret-spoiler inside')`,
      [hiddenPostId, CH_PUB, A],
    );
    await Promise.all([
      wsC.waitForEvent(e => e.event === 'post.created' && e.payload?.id === hiddenPostId),
      wsB.assertNoEvent(e => e.payload?.id === hiddenPostId),
    ]);

    const blurredPostId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'Contains mild-caution tag')`,
      [blurredPostId, CH_PUB, A],
    );
    const blurredEv = await wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === blurredPostId);
    assert.equal(blurredEv.filterMatch?.action ?? blurredEv.payload?.filterMatch?.action, 'blur');

    // CustomFilter UPDATE ('blur' -> 'warn') immediately updates active filterMatch
    await asAccount(B, `UPDATE mf_governance.custom_filter SET action = 'warn' WHERE id = $1`, [blurFilterId]);
    await wsB.waitForEvent(e => e.event === 'filters_changed');
    const warnedPostId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'Contains mild-caution warn tag')`,
      [warnedPostId, CH_PUB, A],
    );
    const warnedEv = await wsB.waitForEvent(e => e.event === 'post.created' && e.payload?.id === warnedPostId);
    assert.equal(warnedEv.filterMatch?.action ?? warnedEv.payload?.filterMatch?.action, 'warn');

    // Mandatory VAULT_SECURITY notification bypasses 'hide' filter!
    const mandatoryNotifId = randomUUID();
    await adminExec(
      `INSERT INTO mf_hiring.notification_inbox (id, recipient_id, event_type, title, summary, resource_ref, idempotency_key)
       VALUES ('${mandatoryNotifId}', '${B}', 'VAULT_SECURITY', 'Security alert secret-spoiler', 'Mandatory check', '/vault', 'm2-sec-${mandatoryNotifId}')`,
    );
    await wsB.waitForEvent(e => e.event === 'notification.created' && e.payload?.id === mandatoryNotifId);

    await asAccount(B, `DELETE FROM mf_governance.custom_filter WHERE id IN ($1, $2)`, [hideFilterId, blurFilterId]);
    await wsB.waitForEvent(e => e.event === 'filters_changed');
  });

  // ── 6. deadQueue Resume & Reconnect Diagnostics ────────────────────────────
  await t.test('deadQueue resume: old_conn_still_open, conn_not_found, filtered lossless replay, and missed_events_evicted', async () => {
    const tObs = await issueSupersetTicket(tokA);
    const wsObs = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tObs.payload.ticket)}` }));
    t.after(() => wsObs.close());
    await wsObs.waitForEvent(e => e.event === 'connected');

    // Unknown connectionId -> conn_not_found
    const tUnknown = await issueSupersetTicket(tokB);
    const wsUnknown = trackWs(await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tUnknown.payload.ticket)}&connectionId=${randomUUID()}&seq=1`,
    }));
    const diagNotFound = await wsUnknown.waitForEvent(e => e.event === 'reconnect_diagnostic');
    assert.equal(diagNotFound.payload.reason, 'conn_not_found');
    assert.equal(diagNotFound.payload.resyncRequired, true);
    await wsUnknown.close();

    // Connect B, save connectionId and seq
    const tB1 = await issueSupersetTicket(tokB);
    const wsB1 = trackWs(await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tB1.payload.ticket)}`,
    }));
    const connB1 = await wsB1.waitForEvent(e => e.event === 'connected');
    const connIdB = connB1.payload?.connectionId ?? connB1.connectionId;
    assert.ok(connIdB);

    // Baseline post so B captures lastSeq
    const basePostId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES ($1, $2, $3, 'Seq baseline post')`,
      [basePostId, CH_PUB, A],
    );
    const baseEv = await wsB1.waitForEvent(e => e.event === 'post.created' && e.payload?.id === basePostId);
    const lastSeq = baseEv.seq;
    assert.ok(Number.isInteger(lastSeq) && lastSeq > 0);

    // old_conn_still_open while wsB1 is still open
    const tBStillOpen = await issueSupersetTicket(tokB);
    const wsBStillOpen = trackWs(await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tBStillOpen.payload.ticket)}&connectionId=${encodeURIComponent(connIdB)}&seq=${lastSeq}`,
    }));
    const diagStillOpen = await wsBStillOpen.waitForEvent(e => e.event === 'reconnect_diagnostic');
    assert.equal(diagStillOpen.payload.reason, 'old_conn_still_open');
    assert.equal(diagStillOpen.payload.resyncRequired, true);
    await wsBStillOpen.close();

    // Disconnect wsB1 cleanly without revoking session
    await wsB1.close();
    await new Promise(resolve => setTimeout(resolve, 100));

    // While B is offline: add CustomFilter 'offline-hidden', insert 1 allowed post & 1 hidden post
    const offFilterId = randomUUID();
    await asAccount(
      B,
      `INSERT INTO mf_governance.custom_filter (id, account_id, phrase, action, contexts)
       VALUES ($1, $2, 'offline-hidden', 'hide', ARRAY['feed'])`,
      [offFilterId, B],
    );
    await new Promise(resolve => setTimeout(resolve, 150));

    const allowedOfflineId = randomUUID();
    const hiddenOfflineId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body) VALUES
       ($1, $3, $4, 'Allowed offline post'),
       ($2, $3, $4, 'Contains offline-hidden phrase')`,
      [allowedOfflineId, hiddenOfflineId, CH_PUB, A],
    );
    await wsObs.waitForEvent(e => e.event === 'post.created' && e.payload?.id === hiddenOfflineId);

    // Reconnect via SSE with Last-Event-ID + connectionId -> lossless filtered replay!
    const tSseResume = await issueSupersetTicket(tokB);
    const sseResume = trackSse(await connectSse({
      port: rtPort,
      path: `/api/v1/realtime/stream?ticket=${encodeURIComponent(tSseResume.payload.ticket)}&connectionId=${encodeURIComponent(connIdB)}`,
      headers: { 'last-event-id': String(lastSeq) },
    }));
    assert.equal(sseResume.status, 200);
    await sseResume.waitForEvent(e => e.event === 'connected');
    await sseResume.waitForEvent(e => e.event === 'post.created' && e.payload?.id === allowedOfflineId);
    await sseResume.assertNoEvent(e => e.payload?.id === hiddenOfflineId);
    const resumeConnEv = sseResume.events.find(e => e.event === 'connected');
    const connIdB2 = resumeConnEv?.payload?.connectionId ?? connIdB;
    const seqAfterReplay = sseResume.events.filter(e => Number.isInteger(e.seq)).at(-1)?.seq ?? lastSeq;
    sseResume.close();
    await new Promise(resolve => setTimeout(resolve, 100));

    // Cleanup offline filter
    await asAccount(B, `DELETE FROM mf_governance.custom_filter WHERE id = $1`, [offFilterId]);

    // missed_events_evicted: overflow deadQueue while offline
    const overflowCount = (gateway.hub?.deadQueueSize ?? 128) + 4;
    const lastOverflowId = randomUUID();
    await asAccount(
      A,
      `INSERT INTO mf_community.channel_post (id, channel_id, author_id, body)
       SELECT CASE WHEN g = $1 THEN $2::uuid ELSE gen_random_uuid() END,
              $3::uuid, $4::uuid, 'Overflow post #' || g::text
       FROM generate_series(1, $1) AS g`,
      [overflowCount, lastOverflowId, CH_PUB, A],
    );
    await wsObs.waitForEvent(e => e.event === 'post.created' && e.payload?.id === lastOverflowId, 8000);

    const tEvicted = await issueSupersetTicket(tokB);
    const wsEvicted = trackWs(await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tEvicted.payload.ticket)}&connectionId=${encodeURIComponent(connIdB2)}&seq=${seqAfterReplay}`,
    }));
    const diagEvicted = await wsEvicted.waitForEvent(e => e.event === 'reconnect_diagnostic');
    assert.equal(diagEvicted.payload.reason, 'missed_events_evicted');
    assert.equal(diagEvicted.payload.resyncRequired, true);
    await wsEvicted.close();
  });

  // ── 7. authCheckInterval Session Revocation Reaper & deadQueue Purge ──────
  await t.test('authCheckInterval reaper drops revoked_at, epoch bump, and suspended accounts and purges deadQueue', async () => {
    // 7a. Revoke session via revoked_at on active WS -> dropped with 4001 & resume returns conn_not_found
    const tA = await issueSupersetTicket(tokA);
    const wsA = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tA.payload.ticket)}` }));
    const connA = await wsA.waitForEvent(e => e.event === 'connected');
    const connIdA = connA.payload?.connectionId ?? connA.connectionId;

    await asAccount(A, `UPDATE mf_identity.session SET revoked_at = clock_timestamp() WHERE id = $1`, [SESS_A]);
    const closeA = await wsA.waitForClose(4500);
    assert.equal(closeA.code, 4001);
    await wsA.close();

    // Create a fresh session for A and confirm deadQueue for connIdA was purged
    const tokA2 = randomBytes(24).toString('base64url');
    const shaA2 = createHash('sha256').update(tokA2).digest('hex');
    await adminExec(
      `INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at)
       VALUES ('${randomUUID()}', '${A}', 'dev-m2-a2', 1, decode('${shaA2}', 'hex'), '${ISSUER}', 'm2-sub-a', '${AUDIENCE}', now() + interval '1 hour')`,
    );
    const tA2 = await issueSupersetTicket(tokA2);
    const wsA2 = trackWs(await connectWs({
      port: rtPort,
      path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tA2.payload.ticket)}&connectionId=${encodeURIComponent(connIdA)}&seq=1`,
    }));
    const diagPurged = await wsA2.waitForEvent(e => e.event === 'reconnect_diagnostic');
    assert.equal(diagPurged.payload.reason, 'conn_not_found');
    await wsA2.close();

    // 7b. Bump revocation_epoch on active SSE (B) -> receives session.revoked & closes
    const tB = await issueSupersetTicket(tokB);
    const sseB = trackSse(await connectSse({ port: rtPort, path: `/api/v1/realtime/stream?ticket=${encodeURIComponent(tB.payload.ticket)}` }));
    await sseB.waitForEvent(e => e.event === 'connected');
    await adminExec(`UPDATE mf_identity.account SET revocation_epoch = revocation_epoch + 1 WHERE id = '${B}'`);
    await sseB.waitForEvent(e => e.event === 'session.revoked', 4500);
    await sseB.waitForEnd(4500);
    sseB.close();

    // 7c. Suspend account C on active WS -> dropped with 4001
    const tC = await issueSupersetTicket(tokC);
    const wsC = trackWs(await connectWs({ port: rtPort, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tC.payload.ticket)}` }));
    await wsC.waitForEvent(e => e.event === 'connected');
    await adminExec(`UPDATE mf_identity.account SET lifecycle_status = 'TRUST_SUSPENDED' WHERE id = '${C}'`);
    const closeC = await wsC.waitForClose(4500);
    assert.equal(closeC.code, 4001);
    await wsC.close();
  });
});
