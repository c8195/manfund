import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire, registerHooks } from 'node:module';
import net from 'node:net';
import { resolve, join as joinPath } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { Pool } from 'pg';
import { computeWebSocketAccept } from '../apps/realtime/src/hub.mjs';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { createRealtimeServer } from '../apps/realtime/src/server.mjs';
import { WsFrameParser } from '../apps/realtime/src/ws-protocol.mjs';
import { createAuthHttpHandler } from '../packages/identity/auth-http.mjs';
import { createSupersetHttpHandler } from '../packages/superset/superset-http.mjs';
import { localPostgres } from './local-postgres.mjs';
import { createCluster } from './disposable.mjs';
import { bootstrapStagingDatabase } from './staging/bootstrap.mjs';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';

async function stagingPostgres(t, { database = 'manfund_staging', environment = 'staging' } = {}) {
  const { data, run, sql } = createCluster(t);
  sql(`CREATE DATABASE ${database};`, { db: 'postgres' });
  sql(
    `DO $b$ BEGIN FOR attempt IN 1..16384 LOOP CREATE TEMP SEQUENCE oid_probe; IF 'pg_temp.oid_probe'::regclass::oid >= 16384 THEN RETURN; END IF; DROP SEQUENCE pg_temp.oid_probe; END LOOP; END $b$;`,
    { db: database },
  );
  writeFileSync(joinPath(data, 'pg_hba.conf'), 'host all all 127.0.0.1/32 trust\n');
  const reservation = net.createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolveClose => reservation.close(resolveClose));
  const start = () => run('pg_ctl', ['start', '-D', data, '-w', '-t', '30', '-l', joinPath(data, '..', 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`]);
  const stop = () => run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w', '-t', '15']);
  start();
  const adminPool = new Pool({ host: '127.0.0.1', port, database, user: 'mf_bootstrap', ssl: false, max: 2 });
  const adminClient = await adminPool.connect();
  try {
    await bootstrapStagingDatabase({ client: adminClient, environment });
  } finally {
    adminClient.release();
    await adminPool.end();
  }
  const pool = new Pool({ host: '127.0.0.1', port, database, user: 'mf_probe', ssl: false, max: 1 });
  const authPool = new Pool({ host: '127.0.0.1', port, database, user: 'mf_auth', ssl: false, max: 2 });
  pool.on('error', () => {});
  authPool.on('error', () => {});
  t.after(() => Promise.allSettled([authPool.end()]));
  return {
    pool,
    authPool,
    start,
    stop,
    sql: (command, opts = {}) => sql(command, { db: database, ...opts }),
  };
}

const webRequire = createRequire(resolve(import.meta.dirname, '../apps/web/package.json'));
const nextServerUrl = pathToFileURL(webRequire.resolve('next/server')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/server') {
      return { url: nextServerUrl, shortCircuit: true };
    }
    if (specifier.startsWith('@/')) {
      const base = resolve(import.meta.dirname, '../apps/web', specifier.slice(2));
      for (const ext of ['', '.ts', '.tsx', '.mjs', '.js']) {
        if (existsSync(base + ext)) {
          return { url: pathToFileURL(base + ext).href, shortCircuit: true };
        }
      }
    }
    if (specifier.endsWith('/lib/oidc-server')) {
      return { url: pathToFileURL(resolve(import.meta.dirname, '../apps/web/lib/oidc-server.ts')).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { NextRequest } = await import(nextServerUrl);
const oidcServer = await import('../apps/web/lib/oidc-server.ts');
const { GET: oidcStartGet } = await import('../apps/web/app/api/auth/oidc/start/route.ts');
const { GET: oidcCallbackGet } = await import('../apps/web/app/api/auth/callback/route.ts');
const { POST: proxyPost } = await import('../apps/web/app/api/proxy/[...path]/route.ts');
const { RealtimeClient } = await import('../apps/web/lib/realtime-client.ts');

const STAGING_ORIGIN = 'https://staging.example.invalid';
const STAGING_ISSUER = 'https://auth.staging.example.invalid/realms/manfund';
const STAGING_CLIENT_ID = 'manfund-web';
const STAGING_COOKIE_SECRET = 'synthetic-j17-cookie-secret-0123456789abcdef';
const STAGING_BRIDGE_SECRET = 'synthetic-j17-bridge-secret-0123456789abcdef';

function sha256(value) {
  return createHash('sha256').update(String(value)).digest();
}

function makeSignedIdToken({ issuer, clientId, aud = clientId, azp = clientId, sub, nonce, kid, privateKey, email }) {
  const hdr = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const pay = Buffer.from(
    JSON.stringify({
      iss: issuer,
      aud,
      azp,
      sub,
      nonce,
      exp: Math.floor(Date.now() / 1000) + 3600,
      email,
      email_verified: true,
      name: 'J17 Synthetic User',
    }),
  ).toString('base64url');
  const sig = sign('RSA-SHA256', Buffer.from(`${hdr}.${pay}`), privateKey).toString('base64url');
  return `${hdr}.${pay}.${sig}`;
}

function connectRawWs({ port, path, origin = STAGING_ORIGIN }) {
  return new Promise((resolveConn, rejectConn) => {
    const socket = net.connect(port, '127.0.0.1');
    const key = randomBytes(16).toString('base64');
    const expectedAccept = computeWebSocketAccept(key);
    const parser = new WsFrameParser({ requireMasked: false, maxPayloadBytes: 1024 * 1024 });
    let headerBuf = Buffer.alloc(0);
    let upgraded = false;
    let settled = false;
    const frames = [];
    const waiters = [];

    const dispatch = (newFrames, error) => {
      if (error) {
        while (waiters.length) waiters.shift().reject(error);
        return;
      }
      for (const f of newFrames) {
        frames.push(f);
        if (waiters.length) waiters.shift().resolve(frames.shift());
      }
    };

    socket.on('error', err => {
      if (!settled) {
        settled = true;
        rejectConn(err);
      }
      while (waiters.length) waiters.shift().reject(err);
    });

    socket.on('data', chunk => {
      if (!upgraded) {
        headerBuf = Buffer.concat([headerBuf, chunk]);
        const idx = headerBuf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const headText = headerBuf.subarray(0, idx).toString('utf8');
        const leftover = headerBuf.subarray(idx + 4);
        const statusLine = headText.split('\r\n')[0];
        if (!statusLine.startsWith('HTTP/1.1 101')) {
          settled = true;
          socket.destroy();
          resolveConn({ statusLine, headers: headText });
          return;
        }
        assert.ok(headText.includes(`Sec-WebSocket-Accept: ${expectedAccept}`));
        upgraded = true;
        settled = true;
        if (leftover.length > 0) {
          const parsed = parser.push(leftover);
          dispatch(parsed.frames, parsed.error);
        }
        resolveConn({
          statusLine,
          socket,
          nextFrame(timeoutMs = 3000) {
            if (frames.length > 0) return Promise.resolve(frames.shift());
            return new Promise((res, rej) => {
              const timer = setTimeout(() => rej(new Error('WS_FRAME_TIMEOUT')), timeoutMs);
              waiters.push({
                resolve(f) { clearTimeout(timer); res(f); },
                reject(e) { clearTimeout(timer); rej(e); },
              });
            });
          },
          close() {
            socket.destroy();
          },
        });
        return;
      }
      const parsed = parser.push(chunk);
      dispatch(parsed.frames, parsed.error);
    });

    socket.on('connect', () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Origin: ${origin}\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          'Sec-WebSocket-Version: 13\r\n\r\n',
      );
    });
  });
}

async function openSseStream({ port, path, origin = STAGING_ORIGIN, signal }) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: { origin, accept: 'text/event-stream' },
    signal,
  });
  return res;
}

function createSseReader(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events = [];
  let done = false;

  async function pump() {
    while (!done) {
      const { value, done: streamDone } = await reader.read();
      if (streamDone) {
        done = true;
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        let event = 'message';
        let id = null;
        const dataLines = [];
        for (const line of block.split('\n')) {
          if (line.startsWith(':')) continue;
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('id:')) id = line.slice(3).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length > 0) {
          events.push({ event, id, data: JSON.parse(dataLines.join('\n')) });
        }
      }
    }
  }
  const pumpPromise = pump().catch(() => { done = true; });

  return {
    async waitForEvent(predicate, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const foundIdx = events.findIndex(predicate);
        if (foundIdx !== -1) {
          return events.splice(foundIdx, 1)[0];
        }
        if (done) break;
        await new Promise(r => setTimeout(r, 25));
      }
      throw new Error(`SSE_EVENT_TIMEOUT (buffered: ${events.map(e => e.event).join(',')})`);
    },
    async cancel() {
      done = true;
      await reader.cancel().catch(() => {});
      await pumpPromise;
    },
  };
}

function saveAndApplyEnv(t, overrides) {
  const keys = Object.keys(overrides);
  const prev = {};
  for (const k of keys) {
    prev[k] = process.env[k];
    if (overrides[k] === undefined) delete process.env[k];
    else process.env[k] = overrides[k];
  }
  t.after(() => {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });
}

async function startApiServer(handler) {
  const srv = createServer(handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return {
    port: srv.address().port,
    close: () => new Promise(r => srv.close(r)),
  };
}

function withAuthEnvOverrides(baseEnv, overrides) {
  return { ...baseEnv, ...overrides };
}

test('J17: sign-in flow proves issuer/client/callback, fail-closed bridge, no local reviewer in release, restart durability, revocation, and zero credential logs', async t => {
  const pg = await stagingPostgres(t);
  pg.pool.on('error', () => {});
  t.after(() => pg.pool.end());
  const authPool = pg.authPool;

  // Seed a local_reviewer_assignment row directly to prove release mode ignores it completely!
  const reviewerSub = `j17-reviewer-${randomUUID().slice(0, 8)}`;
  pg.stop();
  pg.sql(`INSERT INTO mf_identity.local_reviewer_assignment(issuer, subject, expires_at)
          VALUES ('${STAGING_ISSUER}', '${reviewerSub}', clock_timestamp() + interval '1 day');`);
  pg.start();

  let apiSrv = await startApiServer(createAuthHttpHandler({ authPool }));
  t.after(async () => { await apiSrv?.close(); });

  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'j17-key-1';
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' };

  const baseEnv = {
    MANFUND_MODE: 'staging',
    OIDC_ISSUER: STAGING_ISSUER,
    OIDC_CLIENT_ID: STAGING_CLIENT_ID,
    OIDC_COOKIE_SECRET: STAGING_COOKIE_SECRET,
    OIDC_BRIDGE_SECRET: STAGING_BRIDGE_SECRET,
    MANFUND_PUBLIC_ORIGIN: STAGING_ORIGIN,
    API_INTERNAL_URL: `http://api:3001`,
    API_BASE_URL: undefined,
    PUBLIC_REALTIME_ORIGIN: STAGING_ORIGIN,
  };
  saveAndApplyEnv(t, baseEnv);
  oidcServer.resetOidcCircuitBreakers();

  // Record warnings to prove zero credentials are logged
  const loggedLines = [];
  const origWarn = console.warn;
  console.warn = (...args) => { loggedLines.push(args.map(String).join(' ')); };
  t.after(() => { console.warn = origWarn; });

  // Intercept external IdP & internal Compose DNS `http://api:3001` -> local disposable API server
  let activeIdToken = '';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (rawUrl === `${STAGING_ISSUER}/.well-known/openid-configuration`) {
      return Response.json({
        authorization_endpoint: `${STAGING_ISSUER}/protocol/openid-connect/auth`,
        token_endpoint: `${STAGING_ISSUER}/protocol/openid-connect/token`,
        jwks_uri: `${STAGING_ISSUER}/protocol/openid-connect/certs`,
      });
    }
    if (rawUrl === `${STAGING_ISSUER}/protocol/openid-connect/token`) {
      return Response.json({ id_token: activeIdToken });
    }
    if (rawUrl === `${STAGING_ISSUER}/protocol/openid-connect/certs`) {
      return Response.json({ keys: [jwk] });
    }
    if (rawUrl.startsWith('http://api:3001/')) {
      const rewritten = `http://127.0.0.1:${apiSrv.port}${rawUrl.slice('http://api:3001'.length)}`;
      return origFetch(rewritten, init);
    }
    return origFetch(input, init);
  };
  t.after(() => { globalThis.fetch = origFetch; });

  // 1. Negative: synthetic /register route forbidden in release mode
  const regRes = await origFetch(`http://127.0.0.1:${apiSrv.port}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject: 'syn-j17',
      email: 'syn-j17@example.invalid',
    }),
  });
  assert.equal(regRes.status, 403);

  // 1b. Negative: in-memory auth fallback forbidden in release mode
  const memSrv = await startApiServer(createAuthHttpHandler());
  t.after(async () => { await memSrv.close(); });
  const memReg = await origFetch(`http://127.0.0.1:${memSrv.port}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject: 'syn-j17-mem',
      email: 'syn-j17-mem@example.invalid',
    }),
  });
  assert.equal(memReg.status, 403);
  const memMe = await origFetch(`http://127.0.0.1:${memSrv.port}/api/v1/auth/me`);
  assert.equal(memMe.status, 503);

  // 1c. Negative: resolveCookieSigningKey enforces >=32-byte secret across ALL release modes
  for (const modeEnv of [
    { MANFUND_MODE: 'pilot' },
    { MANFUND_MODE: 'production' },
    { MANFUND_MODE: 'prod' },
    { MANFUND_ENV: 'production' },
    { MANFUND_MODE: 'production', OIDC_BRIDGE_SECRET: STAGING_BRIDGE_SECRET },
  ]) {
    assert.throws(() => oidcServer.resolveCookieSigningKey(modeEnv), /OIDC_COOKIE_SECRET_REQUIRED/);
  }

  // 2. Negative: direct bridge rejects bad secret, weak secret, synthetic issuer, and loopback issuer in release
  const badSecretRes = await origFetch(`http://127.0.0.1:${apiSrv.port}/api/v1/auth/oidc/local-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mf-bridge-secret': 'wrong-secret' },
    body: JSON.stringify({
      issuer: STAGING_ISSUER,
      audience: STAGING_CLIENT_ID,
      subject: reviewerSub,
      email: 'j17@example.invalid',
      emailVerified: true,
      subjectExpiresAt: Date.now() + 3600_000,
    }),
  });
  assert.equal(badSecretRes.status, 403);

  const badIssuerRes = await origFetch(`http://127.0.0.1:${apiSrv.port}/api/v1/auth/oidc/local-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mf-bridge-secret': STAGING_BRIDGE_SECRET },
    body: JSON.stringify({
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: STAGING_CLIENT_ID,
      subject: reviewerSub,
      email: 'j17@example.invalid',
      emailVerified: true,
      subjectExpiresAt: Date.now() + 3600_000,
    }),
  });
  assert.equal(badIssuerRes.status, 400);

  // Weak bridge secret (< 32 chars) rejected by both API and callback
  process.env.OIDC_BRIDGE_SECRET = 'too-short-secret';
  const weakApiRes = await origFetch(`http://127.0.0.1:${apiSrv.port}/api/v1/auth/oidc/local-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mf-bridge-secret': 'too-short-secret' },
    body: JSON.stringify({
      issuer: STAGING_ISSUER,
      audience: STAGING_CLIENT_ID,
      subject: reviewerSub,
      email: 'j17@example.invalid',
      emailVerified: true,
      subjectExpiresAt: Date.now() + 3600_000,
    }),
  });
  assert.equal(weakApiRes.status, 403);

  // Restore strong bridge secret
  process.env.OIDC_BRIDGE_SECRET = STAGING_BRIDGE_SECRET;

  // 3. oidc/start verifies issuer, client_id, PKCE S256, redirect_uri, max_age=0, prompt=login
  const startRes = await oidcStartGet(
    new NextRequest(`${STAGING_ORIGIN}/api/auth/oidc/start?provider=keycloak`, {
      headers: { host: 'staging.example.invalid', 'x-forwarded-proto': 'https' },
    }),
  );
  assert.equal(startRes.status, 307);
  const authRedirect = new URL(startRes.headers.get('location'));
  assert.equal(authRedirect.origin + authRedirect.pathname, `${STAGING_ISSUER}/protocol/openid-connect/auth`);
  assert.equal(authRedirect.searchParams.get('client_id'), STAGING_CLIENT_ID);
  assert.equal(authRedirect.searchParams.get('redirect_uri'), `${STAGING_ORIGIN}/api/auth/callback`);
  assert.equal(authRedirect.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authRedirect.searchParams.get('max_age'), '0');
  assert.equal(authRedirect.searchParams.get('prompt'), 'login');
  const txCookieRaw = startRes.cookies.get(oidcServer.OIDC_TX_COOKIE)?.value;
  assert.ok(txCookieRaw);
  const txPayload = oidcServer.verifyCookiePayload(txCookieRaw);
  assert.ok(txPayload?.state && txPayload?.nonce && txPayload?.codeVerifier);

  // 4. Negative: callback fails closed (no connected-without-DB-token) when OIDC_BRIDGE_SECRET missing or weak
  const authCode = 'secret-auth-code-value-j17';
  activeIdToken = makeSignedIdToken({
    issuer: STAGING_ISSUER,
    clientId: STAGING_CLIENT_ID,
    sub: reviewerSub,
    nonce: txPayload.nonce,
    kid,
    privateKey,
    email: 'j17@example.invalid',
  });
  for (const badBridge of [undefined, 'short-secret-value']) {
    if (badBridge === undefined) delete process.env.OIDC_BRIDGE_SECRET;
    else process.env.OIDC_BRIDGE_SECRET = badBridge;
    const failCb = await oidcCallbackGet(
      new NextRequest(`${STAGING_ORIGIN}/api/auth/callback?code=${authCode}&state=${txPayload.state}`, {
        headers: {
          host: 'staging.example.invalid',
          'x-forwarded-proto': 'https',
          cookie: `${oidcServer.OIDC_TX_COOKIE}=${txCookieRaw}`,
        },
      }),
    );
    assert.equal(failCb.status, 307);
    assert.equal(failCb.headers.get('location'), `${STAGING_ORIGIN}/login?oidc_error=session_bridge_unavailable`);
    assert.equal(Boolean(failCb.cookies.get(oidcServer.OIDC_SESSION_COOKIE)?.value), false);
    assert.equal(Boolean(failCb.cookies.get('mf_session')?.value), false);
  }
  process.env.OIDC_BRIDGE_SECRET = STAGING_BRIDGE_SECRET;

  // 5. Negative: wrong issuer / wrong audience rejected without creating session
  for (const badToken of [
    makeSignedIdToken({ issuer: 'https://evil.example.invalid/realms/manfund', clientId: STAGING_CLIENT_ID, sub: reviewerSub, nonce: txPayload.nonce, kid, privateKey, email: 'j17@example.invalid' }),
    makeSignedIdToken({ issuer: STAGING_ISSUER, clientId: STAGING_CLIENT_ID, aud: 'other-client', azp: 'other-client', sub: reviewerSub, nonce: txPayload.nonce, kid, privateKey, email: 'j17@example.invalid' }),
  ]) {
    activeIdToken = badToken;
    const badCb = await oidcCallbackGet(
      new NextRequest(`${STAGING_ORIGIN}/api/auth/callback?code=${authCode}&state=${txPayload.state}`, {
        headers: {
          host: 'staging.example.invalid',
          'x-forwarded-proto': 'https',
          cookie: `${oidcServer.OIDC_TX_COOKIE}=${txCookieRaw}`,
        },
      }),
    );
    assert.equal(badCb.status, 307);
    assert.equal(badCb.headers.get('location'), `${STAGING_ORIGIN}/login?oidc_error=token_verification_failed`);
    assert.equal(Boolean(badCb.cookies.get('mf_session')?.value), false);
  }

  // 6. Happy path: real callback -> DB session creation -> stage lookup
  activeIdToken = makeSignedIdToken({
    issuer: STAGING_ISSUER,
    clientId: STAGING_CLIENT_ID,
    sub: reviewerSub,
    nonce: txPayload.nonce,
    kid,
    privateKey,
    email: 'j17@example.invalid',
  });
  const okCb = await oidcCallbackGet(
    new NextRequest(`${STAGING_ORIGIN}/api/auth/callback?code=${authCode}&state=${txPayload.state}`, {
      headers: {
        host: 'staging.example.invalid',
        'x-forwarded-proto': 'https',
        cookie: `${oidcServer.OIDC_TX_COOKIE}=${txCookieRaw}`,
      },
    }),
  );
  assert.equal(okCb.status, 307);
  const okLocation = okCb.headers.get('location');
  assert.ok(okLocation && !okLocation.includes('oidc_status=connected') && !okLocation.includes('oidc_error='));
  const mfSessionCookie = okCb.cookies.get('mf_session');
  assert.ok(mfSessionCookie?.value);
  assert.equal(mfSessionCookie.secure, true);
  assert.equal(mfSessionCookie.httpOnly, true);
  const dbSessionToken = mfSessionCookie.value;

  // Verify local reviewer impersonation was NOT applied in release mode!
  const capRes = await authPool.query(`SELECT count(*)::int AS cnt FROM mf_profile.admin_capability WHERE capability = 'opportunities'`);
  assert.equal(capRes.rows[0].cnt, 0, 'local_reviewer_assignment must NOT be applied in release mode');

  // Verify session works via /api/v1/auth/me
  const meBeforeRestart = await origFetch(`http://127.0.0.1:${apiSrv.port}/api/v1/auth/me`, {
    headers: { authorization: `Bearer ${dbSessionToken}` },
  });
  assert.equal(meBeforeRestart.status, 200);
  const meJson = await meBeforeRestart.json();
  assert.equal(meJson.stage, 'NEEDS_PHONE_OTP');

  // 7. Restart durability: close API server + spin up a brand-new handler instance
  await apiSrv.close();
  apiSrv = await startApiServer(createAuthHttpHandler({ authPool }));
  const meAfterRestart = await origFetch(`http://127.0.0.1:${apiSrv.port}/api/v1/auth/me`, {
    headers: { authorization: `Bearer ${dbSessionToken}` },
  });
  assert.equal(meAfterRestart.status, 200);

  // 8. Cross-origin logout denied; same-origin logout revokes DB session
  const crossLogout = await oidcServer.executeOidcLogout(
    {
      url: `${STAGING_ORIGIN}/api/auth/oidc/logout`,
      headers: new Headers({ host: 'staging.example.invalid', 'x-forwarded-proto': 'https', origin: 'https://evil.example.invalid' }),
      cookies: { get: name => (name === 'mf_session' ? { value: dbSessionToken } : undefined) },
    },
    { fetchImpl: globalThis.fetch, env: withAuthEnvOverrides(baseEnv, { API_INTERNAL_URL: `http://127.0.0.1:${apiSrv.port}` }) },
  );
  assert.equal(crossLogout.status, 403);
  assert.equal(crossLogout.body.error, 'ORIGIN_DENIED');

  const okLogout = await oidcServer.executeOidcLogout(
    {
      url: `${STAGING_ORIGIN}/api/auth/oidc/logout`,
      headers: new Headers({ host: 'staging.example.invalid', 'x-forwarded-proto': 'https', origin: STAGING_ORIGIN }),
      cookies: { get: name => (name === 'mf_session' ? { value: dbSessionToken } : undefined) },
    },
    { fetchImpl: globalThis.fetch, env: withAuthEnvOverrides(baseEnv, { API_INTERNAL_URL: `http://api:3001` }) },
  );
  assert.equal(okLogout.status, 200);
  assert.equal(okLogout.body.cleared, true);
  assert.equal(okLogout.body.dbRevoked, true);

  const meAfterRevoke = await origFetch(`http://127.0.0.1:${apiSrv.port}/api/v1/auth/me`, {
    headers: { authorization: `Bearer ${dbSessionToken}` },
  });
  assert.equal(meAfterRevoke.status, 401);

  // 8b. Missing OIDC_ISSUER in release mode fails closed cleanly on start, callback, and logout
  process.env.OIDC_ISSUER = '';
  const badStartMissingIssuer = await oidcStartGet(
    new NextRequest(`${STAGING_ORIGIN}/api/auth/oidc/start?provider=keycloak`, {
      headers: { host: 'staging.example.invalid', 'x-forwarded-proto': 'https' },
    }),
  );
  assert.equal(badStartMissingIssuer.status, 307);
  assert.equal(badStartMissingIssuer.headers.get('location'), `${STAGING_ORIGIN}/login?oidc_error=oidc_misconfigured`);

  const badCbMissingIssuer = await oidcCallbackGet(
    new NextRequest(`${STAGING_ORIGIN}/api/auth/callback?code=${authCode}&state=${txPayload.state}`, {
      headers: {
        host: 'staging.example.invalid',
        'x-forwarded-proto': 'https',
        cookie: `${oidcServer.OIDC_TX_COOKIE}=${txCookieRaw}`,
      },
    }),
  );
  assert.equal(badCbMissingIssuer.status, 307);
  assert.equal(badCbMissingIssuer.headers.get('location'), `${STAGING_ORIGIN}/login?oidc_error=oidc_misconfigured`);

  const missingIssuerLogout = await oidcServer.executeOidcLogout(
    {
      url: `${STAGING_ORIGIN}/api/auth/oidc/logout`,
      headers: new Headers({ host: 'staging.example.invalid', 'x-forwarded-proto': 'https', origin: STAGING_ORIGIN }),
      cookies: { get: () => undefined },
    },
    { fetchImpl: globalThis.fetch, env: withAuthEnvOverrides(baseEnv, { OIDC_ISSUER: undefined }) },
  );
  assert.equal(missingIssuerLogout.status, 200);
  assert.equal(missingIssuerLogout.body.cleared, true);
  assert.equal(missingIssuerLogout.body.logoutUrl, `${STAGING_ORIGIN}/login`);
  process.env.OIDC_ISSUER = STAGING_ISSUER;

  // 9. Verify zero sensitive credential values leaked into structured auth logs
  const combinedLogs = loggedLines.join('\n');
  for (const secretVal of [authCode, txPayload.codeVerifier, activeIdToken, STAGING_BRIDGE_SECRET, dbSessionToken, STAGING_COOKIE_SECRET]) {
    assert.equal(combinedLogs.includes(secretVal), false, `Secret leaked into logs (len=${secretVal.length})`);
  }
});

test('J17: realtime flow proves explicit HTTPS/WSS config, no enabled=false in release, ticket consumption, WS->SSE fallback, degraded state, and cross-instance delivery after reconnect', async t => {
  const pg = await localPostgres(t, { auth: true });
  pg.pool.on('error', () => {});
  t.after(() => pg.pool.end());
  const authPool = pg.authPool;
  const workerPool = pg.workerPool;

  // Seed synthetic active account, session, and channel membership for realtime delivery
  const accountId = '00000000-0000-4000-8000-0000000017a1';
  const sessionId = '17000000-0000-4000-8000-000000000001';
  const channelId = '17000000-0000-4000-8000-0000000000c1';
  const sessionToken = randomBytes(24).toString('base64url');
  const tokenHex = sha256(sessionToken).toString('hex');

  pg.stop();
  pg.sql(`
    INSERT INTO mf_identity.account(id, email_normalized, email_verified_at, phone_verified_at, age_eligible)
    VALUES ('${accountId}', 'j17-rt@example.invalid', clock_timestamp(), clock_timestamp(), true);
    INSERT INTO mf_identity.external_identity(issuer, subject, audience, account_id, subject_expires_at)
    VALUES ('${STAGING_ISSUER}', 'j17-rt-sub', '${STAGING_CLIENT_ID}', '${accountId}', clock_timestamp() + interval '2 hours');
    INSERT INTO mf_identity.session(id, account_id, issuer, subject, audience, expires_at, token_sha256, device_id, epoch)
    VALUES ('${sessionId}', '${accountId}', '${STAGING_ISSUER}', 'j17-rt-sub', '${STAGING_CLIENT_ID}', clock_timestamp() + interval '2 hours', decode('${tokenHex}','hex'), 'j17-dev', 1);
    INSERT INTO mf_community.workspace_channel(id, slug, display_name, channel_type, creator_id)
    VALUES ('${channelId}', 'j17-room', 'J17 Room', 'public', '${accountId}');
    INSERT INTO mf_community.channel_member(channel_id, account_id, role)
    VALUES ('${channelId}', '${accountId}', 'owner');
    CREATE OR REPLACE FUNCTION public._j17_test_exec(p_sql text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $fn$
    BEGIN
      EXECUTE p_sql;
    END $fn$;
    REVOKE ALL ON FUNCTION public._j17_test_exec(text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public._j17_test_exec(text) TO mf_probe;
  `);
  pg.start();

  const supersetSrv = await startApiServer(createSupersetHttpHandler({ authPool }));
  t.after(async () => { await supersetSrv.close(); });

  saveAndApplyEnv(t, {
    MANFUND_MODE: 'staging',
    MANFUND_PUBLIC_ORIGIN: STAGING_ORIGIN,
    REALTIME_ALLOWED_ORIGINS: STAGING_ORIGIN,
    PUBLIC_REALTIME_ORIGIN: STAGING_ORIGIN,
    REALTIME_PORT: undefined,
    API_INTERNAL_URL: `http://api:3001`,
    REALTIME_INTERNAL_URL: `http://realtime:3002`,
  });

  // Boot two independent realtime gateway instances connected to the same disposable PG19
  const pgConfig = {
    host: '127.0.0.1',
    port: workerPool.options.port,
    database: workerPool.options.database,
    user: 'mf_processor',
    ssl: false,
    password: () => { throw new Error('Unexpected authentication challenge'); },
  };
  const gw1 = await startRealtimeGateway({ host: '127.0.0.1', port: 0, pgConfig, workerPool, nodeId: 'gw-1', authCheckIntervalMs: 100 });
  const gw2 = await startRealtimeGateway({ host: '127.0.0.1', port: 0, pgConfig, workerPool, nodeId: 'gw-2', authCheckIntervalMs: 100 });
  t.after(async () => {
    await gw1.close();
    await gw2.close();
  });

  // Intercept internal Compose DNS `http://api:3001` -> local superset API server
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (rawUrl.startsWith('http://api:3001/')) {
      const rewritten = `http://127.0.0.1:${supersetSrv.port}${rawUrl.slice('http://api:3001'.length)}`;
      return origFetch(rewritten, init);
    }
    return origFetch(input, init);
  };
  t.after(() => { globalThis.fetch = origFetch; });

  // 1. Direct createRealtimeServer() in staging rejects loopback & missing Origin
  const { server: directSrv } = createRealtimeServer({
    issueTicket: async () => ({ ticket: 'should-never-be-issued-1234', expiresAt: new Date(Date.now() + 30000).toISOString() }),
    authorize: async () => ({ ok: true, accountId }),
  });
  await new Promise(r => directSrv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => directSrv.close(r)));
  const directPort = directSrv.address().port;
  const directLoop = await origFetch(`http://127.0.0.1:${directPort}/api/v1/realtime/ticket`, {
    method: 'POST',
    headers: { authorization: `Bearer ${sessionToken}`, origin: 'http://127.0.0.1:3000' },
  });
  const directNoOrigin = await origFetch(`http://127.0.0.1:${directPort}/api/v1/realtime/ticket`, {
    method: 'POST',
    headers: { authorization: `Bearer ${sessionToken}` },
  });
  assert.equal(directLoop.status, 403);
  assert.equal(directNoOrigin.status, 403);

  // 2. Proxy route in release mode NEVER returns 200 enabled=false and NEVER builds loopback URLs
  for (const cfgCase of [
    { PUBLIC_REALTIME_ORIGIN: undefined, REALTIME_PORT: undefined },
    { PUBLIC_REALTIME_ORIGIN: undefined, REALTIME_PORT: '3456' },
    { PUBLIC_REALTIME_ORIGIN: 'http://staging.example.invalid', REALTIME_PORT: undefined },
    { PUBLIC_REALTIME_ORIGIN: 'https://127.0.0.1:3002', REALTIME_PORT: undefined },
    { PUBLIC_REALTIME_ORIGIN: 'http://realtime:3002', REALTIME_PORT: undefined },
  ]) {
    if (cfgCase.PUBLIC_REALTIME_ORIGIN === undefined) delete process.env.PUBLIC_REALTIME_ORIGIN;
    else process.env.PUBLIC_REALTIME_ORIGIN = cfgCase.PUBLIC_REALTIME_ORIGIN;
    if (cfgCase.REALTIME_PORT === undefined) delete process.env.REALTIME_PORT;
    else process.env.REALTIME_PORT = cfgCase.REALTIME_PORT;

    const unauthRes = await proxyPost(
      new NextRequest(`${STAGING_ORIGIN}/api/proxy/superset/realtime/ticket`, {
        method: 'POST',
        headers: { host: 'staging.example.invalid', origin: STAGING_ORIGIN, 'x-forwarded-proto': 'https' },
        body: '{}',
      }),
      { params: Promise.resolve({ path: ['superset', 'realtime', 'ticket'] }) },
    );
    assert.equal(unauthRes.status, 401);

    const misconfRes = await proxyPost(
      new NextRequest(`${STAGING_ORIGIN}/api/proxy/superset/realtime/ticket`, {
        method: 'POST',
        headers: {
          host: 'staging.example.invalid',
          origin: STAGING_ORIGIN,
          'x-forwarded-proto': 'https',
          authorization: `Bearer ${sessionToken}`,
        },
        body: '{}',
      }),
      { params: Promise.resolve({ path: ['superset', 'realtime', 'ticket'] }) },
    );
    assert.equal(misconfRes.status, 503);
    const misconfBody = await misconfRes.json();
    assert.equal(misconfBody.error, 'REALTIME_MISCONFIGURED');
  }

  // Restore explicit HTTPS public realtime origin
  process.env.PUBLIC_REALTIME_ORIGIN = STAGING_ORIGIN;
  delete process.env.REALTIME_PORT;

  // Helper to mint a real single-use ticket via the proxy route -> real PG19 superset handler
  async function mintTicketViaProxy() {
    const res = await proxyPost(
      new NextRequest(`${STAGING_ORIGIN}/api/proxy/superset/realtime/ticket`, {
        method: 'POST',
        headers: {
          host: 'staging.example.invalid',
          origin: STAGING_ORIGIN,
          'x-forwarded-proto': 'https',
          authorization: `Bearer ${sessionToken}`,
        },
        body: '{}',
      }),
      { params: Promise.resolve({ path: ['superset', 'realtime', 'ticket'] }) },
    );
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.enabled, true);
    assert.equal(body.wsUrl, `wss://staging.example.invalid/api/v1/realtime/ws`);
    assert.equal(body.sseUrl, `https://staging.example.invalid/api/v1/realtime/stream`);
    assert.ok(typeof body.ticket === 'string' && body.ticket.length >= 16);
    return body;
  }

  // 3. Disallowed loopback origin rejected by gateway & superset ticket issuer
  const badOriginTicket = await proxyPost(
    new NextRequest(`${STAGING_ORIGIN}/api/proxy/superset/realtime/ticket`, {
      method: 'POST',
      headers: {
        host: 'staging.example.invalid',
        origin: 'http://127.0.0.1:3000',
        'x-forwarded-proto': 'https',
        authorization: `Bearer ${sessionToken}`,
      },
      body: '{}',
    }),
    { params: Promise.resolve({ path: ['superset', 'realtime', 'ticket'] }) },
  );
  assert.equal(badOriginTicket.status, 403);

  const t1 = await mintTicketViaProxy();
  const loopWs = await connectRawWs({ port: gw1.port, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(t1.ticket)}`, origin: 'http://127.0.0.1:3000' });
  assert.ok(loopWs.statusLine.startsWith('HTTP/1.1 403'), `expected 403 for loopback origin, got ${loopWs.statusLine}`);

  // 4. Consume ticket once on gw1 via WS; replay on gw1 AND gw2 must fail 401
  // Also prove missing Origin header is rejected 403 on WS and SSE in release mode
  const noOriginWs = await connectRawWs({ port: gw1.port, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(t1.ticket)}`, origin: '' });
  assert.ok(noOriginWs.statusLine.startsWith('HTTP/1.1 403'), `expected 403 for empty origin WS, got ${noOriginWs.statusLine}`);
  const noOriginSse = await origFetch(`http://127.0.0.1:${gw1.port}/api/v1/realtime/stream?ticket=${encodeURIComponent(t1.ticket)}`);
  assert.equal(noOriginSse.status, 403);
  const rawNoOriginWsStatus = await new Promise((resolveStatus, rejectStatus) => {
    const s = net.connect(gw1.port, '127.0.0.1');
    s.on('error', rejectStatus);
    s.on('connect', () => {
      s.write(
        `GET /api/v1/realtime/ws?ticket=${encodeURIComponent(t1.ticket)} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${gw1.port}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n` +
          'Sec-WebSocket-Version: 13\r\n\r\n',
      );
    });
    s.on('data', d => {
      resolveStatus(d.toString().split('\r\n')[0]);
      s.destroy();
    });
  });
  assert.ok(rawNoOriginWsStatus.startsWith('HTTP/1.1 403'), `expected 403 for missing Origin WS, got ${rawNoOriginWsStatus}`);

  // Concurrent replay race: same ticket hits gw1 and gw2 simultaneously -> strictly 1x 101 and 1x 401
  const tRace = await mintTicketViaProxy();
  const [raceA, raceB] = await Promise.all([
    connectRawWs({ port: gw1.port, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tRace.ticket)}`, origin: STAGING_ORIGIN }),
    connectRawWs({ port: gw2.port, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(tRace.ticket)}`, origin: STAGING_ORIGIN }),
  ]);
  const raceStatuses = [raceA.statusLine, raceB.statusLine].sort();
  assert.ok(raceStatuses[0].startsWith('HTTP/1.1 101'), `expected 1 winner (101), got ${raceStatuses.join(' | ')}`);
  assert.ok(raceStatuses[1].startsWith('HTTP/1.1 401'), `expected 1 loser (401), got ${raceStatuses.join(' | ')}`);
  raceA.close?.();
  raceB.close?.();

  const ws1 = await connectRawWs({ port: gw1.port, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(t1.ticket)}`, origin: STAGING_ORIGIN });
  assert.ok(ws1.statusLine.startsWith('HTTP/1.1 101'), ws1.statusLine);
  const connectedFrame = JSON.parse((await ws1.nextFrame()).text);
  assert.equal(connectedFrame.event, 'connected');
  assert.ok(connectedFrame.payload?.connectionId);

  const replayGw1 = await connectRawWs({ port: gw1.port, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(t1.ticket)}`, origin: STAGING_ORIGIN });
  assert.ok(replayGw1.statusLine.startsWith('HTTP/1.1 401'));
  const replayGw2 = await connectRawWs({ port: gw2.port, path: `/api/v1/realtime/ws?ticket=${encodeURIComponent(t1.ticket)}`, origin: STAGING_ORIGIN });
  assert.ok(replayGw2.statusLine.startsWith('HTTP/1.1 401'));

  // Interrupt WS abruptly (simulate network/proxy drop)
  ws1.close();

  // 5. Reconnect onto gw2 (different instance) via SSE with fresh ticket and prove cross-instance PG NOTIFY delivery
  const t2 = await mintTicketViaProxy();
  const sseAbort = new AbortController();
  const sseRes = await openSseStream({
    port: gw2.port,
    path: `/api/v1/realtime/stream?ticket=${encodeURIComponent(t2.ticket)}&connectionId=${encodeURIComponent(connectedFrame.payload.connectionId)}`,
    origin: STAGING_ORIGIN,
    signal: sseAbort.signal,
  });
  assert.equal(sseRes.status, 200);
  const sseReader = createSseReader(sseRes);
  const sseConnected = await sseReader.waitForEvent(e => e.event === 'connected');
  assert.ok(sseConnected.data.connectionId);

  // Trigger a real PG row insert -> PG LISTEN/NOTIFY -> gw2 SSE delivery!
  const postId = randomUUID();
  const c = await authPool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('manfund.account_id', $1, true)`, [accountId]);
    await c.query(
      `INSERT INTO mf_community.channel_post(id, channel_id, author_id, body) VALUES ($1, $2, $3, 'J17 cross-instance post')`,
      [postId, channelId, accountId],
    );
    await c.query('COMMIT');
  } finally {
    c.release();
  }
  const deliveredPost = await sseReader.waitForEvent(e => e.event === 'channel.post' || e.event === 'post.created');
  assert.ok(deliveredPost, 'Expected real PG NOTIFY event delivered on gw2 after reconnect');

  // Revoke session in DB and assert gw2 auth reaper emits session.revoked & closes stream
  await pg.pool.query('SELECT public._j17_test_exec($1)', [`UPDATE mf_identity.session SET revoked_at = clock_timestamp() WHERE id = '${sessionId}'`]);
  const revokedEv = await sseReader.waitForEvent(e => e.event === 'session.revoked', 4000);
  assert.equal(revokedEv.event, 'session.revoked');
  sseAbort.abort();
  await sseReader.cancel();

  // 6. Prove RealtimeClient falls back from interrupted WS to SSE and reports degraded state on 503
  const statuses = [];
  let wsAttempts = 0;
  let sseOpened = false;
  let sseListeners = {};
  let mode = 'fallback';
  const client = new RealtimeClient({
    fetchImpl: async () => {
      if (mode === 'degraded') {
        return { ok: false, status: 503, json: async () => ({ error: 'REALTIME_MISCONFIGURED' }) };
      }
      return {
        ok: true,
        status: 201,
        json: async () => ({
          enabled: true,
          ticket: `fake-ticket-${wsAttempts}-0123456789`,
          wsUrl: 'wss://staging.example.invalid/api/v1/realtime/ws',
          sseUrl: 'https://staging.example.invalid/api/v1/realtime/stream',
        }),
      };
    },
    WebSocketImpl: class BrokenWs {
      constructor() {
        wsAttempts += 1;
        this.onopen = null; this.onmessage = null; this.onerror = null; this.onclose = null;
        queueMicrotask(() => this.onclose?.({ code: 1006, reason: 'WS_DROPPED' }));
      }
      close() {}
    },
    EventSourceImpl: class WorkingSse {
      constructor() {
        sseOpened = true;
        this.onopen = null; this.onmessage = null; this.onerror = null;
        queueMicrotask(() => {
          sseListeners.connected?.({ data: JSON.stringify({ event: 'connected', seq: 1, payload: { connectionId: 'sse-conn-1' } }) });
        });
      }
      addEventListener(type, fn) { sseListeners[type] = fn; }
      close() {}
    },
    onStatusChange: s => statuses.push(s),
    backoff: { baseMs: 10, maxMs: 50, jitterRatio: 0 },
  });
  client.connect();
  await new Promise(r => setTimeout(r, 40));
  assert.equal(wsAttempts >= 1, true);
  assert.equal(sseOpened, true);
  assert.equal(client.getStatus(), 'connected');
  assert.equal(client.getActiveTransport(), 'sse');
  client.disconnect();

  // Degraded state when proxy returns 503 REALTIME_MISCONFIGURED
  mode = 'degraded';
  const degradedStatuses = [];
  const degradedClient = new RealtimeClient({
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ error: 'REALTIME_MISCONFIGURED' }) }),
    onStatusChange: s => degradedStatuses.push(s),
    backoff: { baseMs: 5000, maxMs: 5000, jitterRatio: 0 },
  });
  degradedClient.connect();
  await new Promise(r => setTimeout(r, 30));
  assert.equal(degradedClient.getStatus(), 'reconnecting');
  assert.equal(degradedStatuses.includes('connected'), false);
  degradedClient.disconnect();
});
