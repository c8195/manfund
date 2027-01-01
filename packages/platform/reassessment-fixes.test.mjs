import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import {
  createSchemaCompatibleReadiness,
  SCHEMA_COMPATIBILITY,
  validateRuntimeConfig,
} from './runtime-config.mjs';
import { resolveApiListenPort } from './service-discovery.mjs';
import {
  probeVaultStorage,
  VAULT_HEALTH_PROBE_CONTENT,
  VAULT_HEALTH_PROBE_KEY,
} from '../uploads/object-storage.mjs';
import { createSmtpTransportFromEnv, getEmailOutboxHealth } from '../hiring/email-outbox-worker.mjs';
import { postgresHiring } from '../hiring/postgres-hiring.mjs';
import { stripImageMetadata, resolveVaultBlobKey } from '../engagements/media-watermark.mjs';
import { checkOpenApiContracts } from '../../tools/check-openapi-contracts.mjs';
import { processNextEmailOutbox } from '../hiring/email-outbox-worker.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

test('Finding #01 & #02: staging compose passes required API/storage/mail env vars without secrets and runtime-config reports warnings', () => {
  const compose = readFileSync(join(repoRoot, 'docker-compose.staging.yml'), 'utf8');
  for (const requiredKey of [
    'OIDC_COOKIE_SECRET: "${OIDC_COOKIE_SECRET:?Required}"',
    'MANFUND_PUBLIC_ORIGIN: "${MANFUND_PUBLIC_ORIGIN:?Required}"',
    'MANFUND_VAULT_BLOB_KEY: "${MANFUND_VAULT_BLOB_KEY:?Required}"',
    'S3_ACCESS_KEY_ID: "${S3_ACCESS_KEY_ID:?Required}"',
    'S3_SECRET_ACCESS_KEY: "${S3_SECRET_ACCESS_KEY:?Required}"',
    'S3_QUARANTINE_BUCKET: "${S3_QUARANTINE_BUCKET:?Required}"',
    'S3_DERIVATIVES_BUCKET: "${S3_DERIVATIVES_BUCKET:?Required}"',
    'API_PORT: "3001"',
    'MAIL_MODE: "${MAIL_MODE:-DISABLED}"',
    'SMTP_PORT: "${SMTP_PORT:-}"',
    'WORKER_HEALTH_PORT: "${WORKER_HEALTH_PORT:-3003}"',
  ]) {
    assert.ok(compose.includes(requiredKey), `docker-compose.staging.yml missing ${requiredKey}`);
  }
  assert.ok(compose.includes('mailpit:'), 'staging compose should define optional mailpit staging-sink profile');

  const baseStaging = {
    MANFUND_ENV: 'staging',
    DATABASE_URL: 'postgres://mf_auth@db.internal:5432/manfund_staging',
    OIDC_COOKIE_SECRET: 'placeholder-not-real-secret-32chars!!',
    MANFUND_PUBLIC_ORIGIN: 'https://staging.manfund.example',
  };
  const missingOrigin = validateRuntimeConfig({ ...baseStaging, MANFUND_PUBLIC_ORIGIN: '' });
  assert.equal(missingOrigin.ok, false);
  assert.ok(missingOrigin.errors.includes('MANFUND_PUBLIC_ORIGIN_REQUIRED_IN_RELEASE'));

  const missingSecret = validateRuntimeConfig({ ...baseStaging, OIDC_COOKIE_SECRET: '' });
  assert.equal(missingSecret.ok, false);
  assert.ok(missingSecret.errors.includes('OIDC_COOKIE_SECRET_REQUIRED_IN_RELEASE'));

  const noDeps = validateRuntimeConfig(baseStaging);
  assert.equal(noDeps.ok, true);
  assert.ok(noDeps.warnings.includes('VAULT_STORAGE_NOT_CONFIGURED'));
  assert.ok(noDeps.warnings.includes('EMAIL_DELIVERY_DISABLED'));
  assert.equal(noDeps.dependencies.storageConfigured, false);
  assert.equal(noDeps.dependencies.emailConfigured, false);

  const withDeps = validateRuntimeConfig({
    ...baseStaging,
    S3_ENDPOINT: 'https://storage.internal',
    S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's',
    S3_QUARANTINE_BUCKET: 'q',
    S3_DERIVATIVES_BUCKET: 'd',
    MAIL_MODE: 'LIVE',
    SMTP_HOST: 'smtp.internal',
  });
  assert.equal(withDeps.ok, true);
  assert.deepEqual(withDeps.warnings, []);
  assert.equal(withDeps.dependencies.storageConfigured, true);
  assert.equal(withDeps.dependencies.emailConfigured, true);

  const sameBucket = validateRuntimeConfig({
    ...baseStaging,
    S3_ENDPOINT: 'https://storage.internal',
    S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's',
    S3_QUARANTINE_BUCKET: 'same-bucket',
    S3_DERIVATIVES_BUCKET: 'same-bucket',
  });
  assert.equal(sameBucket.dependencies.storageConfigured, false);
  assert.ok(sameBucket.warnings.includes('VAULT_STORAGE_CONFIG_INVALID:SEPARATE_BUCKETS_REQUIRED'));
});

test('Finding #03: configurable non-loopback SMTP transport & outbox health helper', async () => {
  assert.throws(() => createSmtpTransportFromEnv({}, { host: 'smtp.example.com', port: 587 }), /NON_LOOPBACK_SMTP_DENIED/);
  const stagingSink = createSmtpTransportFromEnv(
    { MAIL_MODE: 'STAGING_SINK', SMTP_HOST: 'mailpit', SMTP_PORT: '1025' },
  );
  assert.equal(typeof stagingSink.sendMail, 'function');
  stagingSink.close();

  assert.throws(
    () => createSmtpTransportFromEnv({ MAIL_MODE: 'LIVE', SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587' }),
    /SMTP_LIVE_CONFIG_REQUIRED/,
  );

  const liveTransport = createSmtpTransportFromEnv({
    MAIL_MODE: 'LIVE',
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '465',
    SMTP_USER: 'user',
    SMTP_PASS: 'pass',
    SMTP_FROM: 'no-reply@example.com',
  });
  assert.equal(typeof liveTransport.sendMail, 'function');
  liveTransport.close();

  const urlTransport = createSmtpTransportFromEnv({
    MAIL_MODE: 'LIVE',
    WORKER_SMTP_URL: 'smtps://smtpuser:smtppass@smtp.example.com:465',
    SMTP_FROM: 'alerts@example.com',
  });
  assert.equal(typeof urlTransport.sendMail, 'function');
  urlTransport.close();

  let sentFrom = null;
  const mockWorkerPool = {
    connect: async () => ({
      query: async (sql) => {
        const s = String(sql);
        if (s.includes('UPDATE mf_platform.outbox_event e')) {
          return { rows: [{ event_id: 'evt-1', event_type: 'SECURITY_ALERT', payload: { subject: 'S', summary: 'B' }, attempts: 1 }] };
        }
        if (s.includes('event_delivery WHERE')) return { rowCount: 0, rows: [] };
        if (s.includes('resolve_outbox_recipient_email')) return { rows: [{ email: 'u@example.invalid' }] };
        return { rows: [], rowCount: 1 };
      },
      release: () => {},
    }),
  };
  const sendRes = await processNextEmailOutbox(
    mockWorkerPool,
    { sendMail: async (msg) => { sentFrom = msg.from; return { messageId: 'm1' }; } },
    { from: 'alerts@example.com', retry: false },
  );
  assert.equal(sendRes.status, 'SENT');
  assert.equal(sentFrom, 'alerts@example.com');

  const mockPool = {
    query: async () => ({
      rows: [{ pending_count: 3, processing_count: 1, poison_count: 2, oldest_pending_age_seconds: 42.7 }],
    }),
  };
  const health = await getEmailOutboxHealth(mockPool);
  assert.deepEqual(health, {
    pendingCount: 3,
    processingCount: 1,
    poisonCount: 2,
    oldestPendingAgeSeconds: 43,
  });
});

test('Finding #04: probeVaultStorage separates reachability from readiness across missing, wrong content, timeout, exposed boundary, and valid fixture', async () => {
  const unconfigured = await probeVaultStorage({ enabled: false });
  assert.equal(unconfigured.reachable, false);
  assert.equal(unconfigured.ready, false);
  assert.equal(unconfigured.reason, 'STORAGE_NOT_CONFIGURED');

  const missingObj = await probeVaultStorage({
    enabled: true,
    config: { quarantineBucket: 'q', derivativesBucket: 'd' },
    getObject: async () => null,
  });
  assert.equal(missingObj.reachable, true);
  assert.equal(missingObj.ready, false);
  assert.equal(missingObj.contentMatched, false);
  assert.equal(missingObj.reason, 'PROBE_OBJECT_MISSING');

  const wrongContent = await probeVaultStorage({
    enabled: true,
    config: { quarantineBucket: 'q', derivativesBucket: 'd' },
    getObject: async () => Buffer.from('corrupted-content'),
  });
  assert.equal(wrongContent.reachable, true);
  assert.equal(wrongContent.ready, false);
  assert.equal(wrongContent.contentMatched, false);
  assert.equal(wrongContent.reason, 'PROBE_CONTENT_MISMATCH');

  const timedOut = await probeVaultStorage({
    enabled: true,
    getObject: () => new Promise(() => {}),
  }, { timeoutMs: 25 });
  assert.equal(timedOut.reachable, false);
  assert.equal(timedOut.ready, false);
  assert.equal(timedOut.reason, 'STORAGE_TIMEOUT');

  const exposedBoundary = await probeVaultStorage({
    enabled: true,
    config: { quarantineBucket: 'q', derivativesBucket: 'd' },
    getObject: async () => Buffer.from(VAULT_HEALTH_PROBE_CONTENT),
    checkPrivateBoundary: async () => false,
  });
  assert.equal(exposedBoundary.reachable, true);
  assert.equal(exposedBoundary.contentMatched, true);
  assert.equal(exposedBoundary.privateBoundaryVerified, false);
  assert.equal(exposedBoundary.ready, false);
  assert.equal(exposedBoundary.reason, 'PRIVATE_BOUNDARY_EXPOSED');

  const unsignedPublic = await probeVaultStorage({
    enabled: true,
    config: { endpoint: 'https://storage.internal', forcePathStyle: true, quarantineBucket: 'q', derivativesBucket: 'd' },
    getObject: async () => Buffer.from(VAULT_HEALTH_PROBE_CONTENT),
  }, {
    fetchImpl: async () => new Response('leaked', { status: 200 }),
  });
  assert.equal(unsignedPublic.ready, false);
  assert.equal(unsignedPublic.reason, 'PRIVATE_BOUNDARY_EXPOSED');

  const unsignedPartial = await probeVaultStorage({
    enabled: true,
    config: { endpoint: 'https://storage.internal', forcePathStyle: true, quarantineBucket: 'q', derivativesBucket: 'd' },
    getObject: async () => Buffer.from(VAULT_HEALTH_PROBE_CONTENT),
  }, {
    fetchImpl: async () => new Response('partial-leak', { status: 206 }),
  });
  assert.equal(unsignedPartial.ready, false);
  assert.equal(unsignedPartial.privateBoundaryVerified, false);
  assert.equal(unsignedPartial.reason, 'PRIVATE_BOUNDARY_EXPOSED');

  const unsignedRedirectErr = await probeVaultStorage({
    enabled: true,
    config: { endpoint: 'https://storage.internal', forcePathStyle: true, quarantineBucket: 'q', derivativesBucket: 'd' },
    getObject: async () => Buffer.from(VAULT_HEALTH_PROBE_CONTENT),
  }, {
    fetchImpl: async () => { throw new TypeError('redirect mode is error'); },
  });
  assert.equal(unsignedRedirectErr.ready, false);
  assert.equal(unsignedRedirectErr.privateBoundaryVerified, false);
  assert.equal(unsignedRedirectErr.reason, 'PRIVATE_BOUNDARY_CHECK_FAILED');

  const unsigned500 = await probeVaultStorage({
    enabled: true,
    config: { endpoint: 'https://storage.internal', forcePathStyle: true, quarantineBucket: 'q', derivativesBucket: 'd' },
    getObject: async () => Buffer.from(VAULT_HEALTH_PROBE_CONTENT),
  }, {
    fetchImpl: async () => new Response('err', { status: 500 }),
  });
  assert.equal(unsigned500.ready, false);
  assert.equal(unsigned500.privateBoundaryVerified, false);
  assert.equal(unsigned500.reason, 'PRIVATE_BOUNDARY_CHECK_FAILED');

  const valid = await probeVaultStorage({
    enabled: true,
    config: { endpoint: 'https://storage.internal', forcePathStyle: true, quarantineBucket: 'q', derivativesBucket: 'd' },
    getObject: async ({ key }) => (key === VAULT_HEALTH_PROBE_KEY ? Buffer.from(VAULT_HEALTH_PROBE_CONTENT) : null),
  }, {
    fetchImpl: async () => new Response('forbidden', { status: 403 }),
  });
  assert.equal(valid.reachable, true);
  assert.equal(valid.contentMatched, true);
  assert.equal(valid.privateBoundaryVerified, true);
  assert.equal(valid.ready, true);
  assert.equal(valid.reason, 'OK');
});

test('Finding #02 & #04: postgresHiring GET /vault warns on missing release storage and POST /vault/create rejects null 404 probe', async () => {
  const prevEnv = process.env.MANFUND_ENV;
  process.env.MANFUND_ENV = 'staging';
  try {
    const mockPool = {
      connect: async () => ({
        query: async (sql, params) => {
          const s = String(sql);
          if (s.includes("current_database() <> 'manfund_synthetic' AND mf_meta.is_release_database()")) return { rows: [{ ok: true }] };
          if (s.includes("current_database()='manfund_synthetic'")) return { rows: [{ ok: false }] };
          if (s.includes('FROM mf_identity.session WHERE token_sha256')) return { rows: [{ account_id: '11111111-1111-4111-8111-111111111111' }] };
          if (s.includes('FROM mf_identity.account WHERE id=')) {
            return { rows: [{ id: '11111111-1111-4111-8111-111111111111', email_normalized: 'a@example.invalid', email_verified_at: new Date(), phone_verified_at: new Date(), age_eligible: true, lifecycle_status: 'ACTIVE' }] };
          }
          if (s.includes('FROM mf_identity.session s')) return { rows: [{ id: 'sess-1' }] };
          if (s.includes('list_my_vaults')) return { rows: [{ vaults: [] }] };
          if (s.includes('row_security_active')) return { rows: [{ ok: true }] };
          if (s.includes('mf_vault.create_vault')) {
            return { rows: [{ result: { id: 'v-1', status: params[2] && params[3] ? 'READY' : 'PROVISIONING', storagePolicyOk: params[2], accessPolicyOk: params[3] } }] };
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    };
    const [listStatus, listBody] = await postgresHiring(mockPool, {
      route: 'vault',
      method: 'GET',
      token: 'tok-valid-123',
      objectStorage: { enabled: false, mode: 'pg-fallback' },
    });
    assert.equal(listStatus, 200);
    assert.equal(listBody.storageStatus.configured, false);
    assert.ok(listBody.operatorWarnings.includes('VAULT_STORAGE_NOT_CONFIGURED'));

    const [createStatus, createBody] = await postgresHiring(mockPool, {
      route: 'vault/create',
      method: 'POST',
      token: 'tok-valid-123',
      body: { projectId: '22222222-2222-4222-8222-222222222222', storagePolicyOk: true, accessPolicyOk: true },
      objectStorage: { enabled: true, getObject: async () => null },
    });
    assert.equal(createStatus, 201);
    assert.equal(createBody.status, 'PROVISIONING');
    assert.equal(createBody.storageProbe.reachable, true);
    assert.equal(createBody.storageProbe.ready, false);
    assert.equal(createBody.storageProbe.reason, 'PROBE_OBJECT_MISSING');
  } finally {
    if (prevEnv === undefined) delete process.env.MANFUND_ENV;
    else process.env.MANFUND_ENV = prevEnv;
  }
});

test('Finding #07, #08, #09: OpenAPI validator enforces non-empty responses, 2xx/3xx/default, accurate counters, and exact method+path generated client checks', () => {
  const real = checkOpenApiContracts();
  assert.equal(real.ok, true, real.errors.join('; '));
  assert.ok(real.missingOperationIdCount <= real.operationCount);
  assert.equal(real.missingOperationIdCount, 375);
  assert.equal(real.emptyResponseCount, 114);
  assert.equal(real.unexpectedEmptyResponseCount, 0);
  assert.equal(real.deliberateExceptionCount, 1);
  assert.equal(real.missingOperationsInGenerated.length, 0);
  assert.equal(real.missingTypedMaps.length, 0);

  const tmp = mkdtempSync(join(tmpdir(), 'mf-oa-test-'));
  try {
    mkdirSync(join(tmp, 'openapi'), { recursive: true });
    mkdirSync(join(tmp, 'apps/web/lib'), { recursive: true });
    const spec = {
      openapi: '3.1.0',
      info: { title: 'Test' },
      servers: [{ url: 'http://127.0.0.1:3001/api/v1/demo' }],
      paths: {
        '/api/v1/demo/items': {
          get: { operationId: 'getItems', responses: { '200': { description: 'ok' } } },
          post: { operationId: 'postItems', responses: { '201': { description: 'created' } } },
        },
        '/api/v1/demo/empty': {
          get: { responses: {} },
        },
        '/api/v1/demo/only403': {
          post: { responses: { '403': { description: 'denied' } } },
        },
      },
    };
    writeFileSync(join(tmp, 'openapi/demo.json'), JSON.stringify(spec), 'utf8');
    // Generated client keeps path 'demo/items' with GET only (missing POST!).
    writeFileSync(
      join(tmp, 'apps/web/lib/generated-api.ts'),
      `export const OPENAPI_OPERATIONS = {\n` +
        `  "demo/items": { path: "demo/items", domain: "demo", methods: ["GET"], summary: "", proxyAllowed: true },\n` +
        `  "demo/empty": { path: "demo/empty", domain: "demo", methods: ["GET"], summary: "", proxyAllowed: true },\n` +
        `  "demo/only403": { path: "demo/only403", domain: "demo", methods: ["POST"], summary: "", proxyAllowed: true },\n` +
        `} as const;\n` +
        `export interface ProxyGetResponseMap {\n  "demo/items": Record<string, unknown>;\n  "demo/empty": Record<string, unknown>;\n}\n` +
        `export interface ProxyPostRequestMap {\n  "demo/only403": Record<string, unknown>;\n}\n` +
        `export interface ProxyPostResponseMap {\n  "demo/only403": Record<string, unknown>;\n}\n`,
      'utf8',
    );
    const bad = checkOpenApiContracts(tmp, { checkParity: false, baseline: { emptyResponses: [], deliberateNon2xxOperations: {} } });
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some(e => e.includes('EMPTY_RESPONSES')));
    assert.ok(bad.errors.some(e => e.includes('NO_EXPECTED_SUCCESS_RESPONSE')));
    assert.ok(bad.errors.some(e => e.includes('GENERATED_CLIENT_MISSING_OPERATIONS:POST demo/items')));
    assert.equal(bad.missingOperationIdCount, 2);
    assert.ok(bad.missingOperationIdCount <= bad.operationCount);

    // Null or empty-object 200 response entries must also fail validation.
    writeFileSync(join(tmp, 'openapi/invalid-resp.json'), JSON.stringify({
      openapi: '3.1.0',
      info: { title: 'InvalidResp' },
      servers: [{ url: 'http://127.0.0.1:3001/api/v1/bad' }],
      paths: {
        '/api/v1/bad/null': { get: { operationId: 'n', responses: { '200': null } } },
        '/api/v1/bad/emptyobj': { get: { operationId: 'e', responses: { '200': {} } } },
      },
    }), 'utf8');
    const badResp = checkOpenApiContracts(tmp, { checkParity: false, checkGeneratedClient: false, baseline: { emptyResponses: [], deliberateNon2xxOperations: {} } });
    assert.equal(badResp.ok, false);
    assert.ok(badResp.errors.some(e => e.includes('invalid-resp.json:GET /api/v1/bad/null: INVALID_RESPONSE_OBJECT:200')));
    assert.ok(badResp.errors.some(e => e.includes('invalid-resp.json:GET /api/v1/bad/emptyobj: INVALID_RESPONSE_OBJECT:200')));
    rmSync(join(tmp, 'openapi/invalid-resp.json'));

    // Documented deliberate 403-only exception passes the success-response rule.
    const withException = checkOpenApiContracts(tmp, {
      checkParity: false,
      checkGeneratedClient: false,
      baseline: {
        emptyResponses: ['demo.json:GET /api/v1/demo/empty'],
        deliberateNon2xxOperations: { 'demo.json:POST /api/v1/demo/only403': 'Intentional denial test' },
      },
    });
    assert.equal(withException.ok, true);
    assert.equal(withException.deliberateExceptionCount, 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Finding #10: resolveApiListenPort enforces single precedence rule and supports ephemeral port 0', () => {
  assert.deepEqual(resolveApiListenPort({}), { port: 3001, source: 'default', conflict: false });
  assert.deepEqual(resolveApiListenPort({ API_PORT: '0' }), { port: 0, source: 'API_PORT', conflict: false });
  assert.deepEqual(resolveApiListenPort({ PORT: '0' }), { port: 0, source: 'PORT', conflict: false });
  assert.deepEqual(resolveApiListenPort({ API_PORT: '4010' }), { port: 4010, source: 'API_PORT', conflict: false });
  assert.deepEqual(resolveApiListenPort({ PORT: '4020' }), { port: 4020, source: 'PORT', conflict: false });
  assert.deepEqual(resolveApiListenPort({ API_PORT: '4010', PORT: '4020' }), { port: 4010, source: 'API_PORT', conflict: true });
  assert.deepEqual(resolveApiListenPort({ API_PORT: '4010', PORT: '4010' }), { port: 4010, source: 'API_PORT', conflict: false });
  assert.deepEqual(resolveApiListenPort({ API_PORT: '4010', PORT: '4020' }, 0), { port: 0, source: 'explicit', conflict: false });
  assert.throws(() => resolveApiListenPort({ API_PORT: 'not-a-port' }), /INVALID_SERVICE_PORT/);
});

test('Finding #11: SCHEMA_COMPATIBILITY matches migration 0073 and rejects min-1 / max+1', async () => {
  assert.equal(SCHEMA_COMPATIBILITY.min, 73);
  assert.equal(SCHEMA_COMPATIBILITY.expected, 73);
  assert.equal(SCHEMA_COMPATIBILITY.max, 73);
  const makePool = (v) => ({
    connect: async () => ({
      query: async (sql) => (String(sql).includes('SELECT 1') ? { rows: [{ ok: 1 }] } : { rows: [{ max_version: v }] }),
      release: () => {},
    }),
  });
  const sig = new AbortController().signal;
  assert.equal(await createSchemaCompatibleReadiness(makePool(73))(sig), true);
  assert.equal(await createSchemaCompatibleReadiness(makePool(72))(sig), false);
  assert.equal(await createSchemaCompatibleReadiness(makePool(74))(sig), false);
});

test('Caveat #3: stripImageMetadata strips EXIF/orientation from JPEG before encryption and leaves PDF untouched', async () => {
  const dirtyJpeg = await sharp({
    create: { width: 64, height: 48, channels: 3, background: { r: 20, g: 80, b: 140 } },
  })
    .withMetadata({
      orientation: 6,
      exif: { IFD0: { Make: 'TestCam', Model: 'PrivateGPS' } },
    })
    .jpeg({ quality: 90 })
    .toBuffer();

  const beforeMeta = await sharp(dirtyJpeg).metadata();
  assert.ok(beforeMeta.exif || beforeMeta.orientation, 'fixture should carry EXIF/orientation metadata');

  const stripped = await stripImageMetadata(dirtyJpeg, 'image/jpeg');
  assert.equal(stripped.stripped, true);
  const afterMeta = await sharp(stripped.bytes).metadata();
  assert.equal(afterMeta.exif, undefined);
  assert.equal(afterMeta.xmp, undefined);
  assert.equal(afterMeta.iptc, undefined);
  assert.equal(afterMeta.orientation, undefined);

  const pdfBuf = Buffer.from('%PDF-1.4\n%%EOF\n');
  const pdfRes = await stripImageMetadata(pdfBuf, 'application/pdf');
  assert.equal(pdfRes.stripped, false);
  assert.deepEqual(pdfRes.bytes, pdfBuf);

  for (const mode of ['production', 'pilot', 'staging', 'live']) {
    assert.throws(() => resolveVaultBlobKey({ env: {}, mode }), /VAULT_ENCRYPTION_KEY_REQUIRED_IN_LIVE/);
  }
});
