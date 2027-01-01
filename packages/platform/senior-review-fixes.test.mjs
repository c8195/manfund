import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSchemaCompatibleReadiness,
  isSandboxEnabled,
  normalizeRuntimeProfile,
  SCHEMA_COMPATIBILITY,
  validateRuntimeConfig,
} from './runtime-config.mjs';
import { postgresHiring } from '../hiring/postgres-hiring.mjs';
import { postgresEngagements } from '../engagements/postgres-engagements.mjs';
import { checkOpenApiContracts } from '../../tools/check-openapi-contracts.mjs';

test('P0-03 & P1-07: runtime-config separates local-synthetic from release profiles and disables sandbox', () => {
  assert.equal(normalizeRuntimeProfile({}), 'local-synthetic');
  assert.equal(normalizeRuntimeProfile({ MANFUND_ENV: 'live' }), 'production');
  assert.equal(normalizeRuntimeProfile({ MANFUND_ENV: 'staging' }), 'staging');
  assert.equal(isSandboxEnabled({ MANFUND_ENV: 'local-synthetic' }), true);
  assert.equal(isSandboxEnabled({ MANFUND_ENV: 'staging' }), false);
  assert.equal(isSandboxEnabled({ MANFUND_ENV: 'pilot' }), false);
  assert.equal(isSandboxEnabled({ MANFUND_ENV: 'production' }), false);
  assert.equal(isSandboxEnabled({ MANFUND_ENV: 'local-synthetic', MANFUND_ENABLE_SANDBOX: '0' }), false);

  const badProd = validateRuntimeConfig({
    MANFUND_ENV: 'production',
    DATABASE_URL: 'postgres://mf_auth@db.example.com:5432/manfund_synthetic',
    ALLOW_SYNTHETIC_EMAIL: '1',
    MANFUND_ENABLE_SANDBOX: '1',
  });
  assert.equal(badProd.ok, false);
  assert.ok(badProd.errors.includes('SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE'));
  assert.ok(badProd.errors.includes('OIDC_COOKIE_SECRET_REQUIRED_IN_RELEASE'));
  assert.ok(badProd.errors.includes('MANFUND_PUBLIC_ORIGIN_REQUIRED_IN_RELEASE'));
  assert.ok(badProd.errors.includes('SYNTHETIC_EMAIL_FORBIDDEN_IN_RELEASE'));
  assert.ok(badProd.errors.includes('SANDBOX_FORBIDDEN_IN_RELEASE'));

  const okProd = validateRuntimeConfig({
    MANFUND_ENV: 'production',
    DATABASE_URL: 'postgres://mf_auth@prod-db.internal:5432/manfund_prod',
    OIDC_COOKIE_SECRET: 'x'.repeat(32),
    MANFUND_PUBLIC_ORIGIN: 'https://manfund.in',
  });
  assert.equal(okProd.ok, true);
  assert.equal(okProd.sandboxEnabled, false);
  assert.equal(okProd.syntheticEmailAllowed, false);
});

test('P0-02: createSchemaCompatibleReadiness enforces DB liveness and exact schema bounds', async () => {
  const makePool = (maxVersion, shouldFail = false) => ({
    connect: async () => ({
      query: async (sql) => {
        if (shouldFail) throw new Error('DB_DOWN');
        if (String(sql).includes('SELECT 1')) return { rows: [{ ok: 1 }] };
        if (String(sql).includes('mf_meta.schema_version') || String(sql).includes('current_schema_version')) return { rows: [{ max_version: maxVersion }] };
        return { rows: [] };
      },
      release: () => {},
    }),
  });
  const sig = new AbortController().signal;
  assert.equal(await createSchemaCompatibleReadiness(makePool(SCHEMA_COMPATIBILITY.expected))(sig), true);
  assert.equal(await createSchemaCompatibleReadiness(makePool(SCHEMA_COMPATIBILITY.min - 1))(sig), false);
  assert.equal(await createSchemaCompatibleReadiness(makePool(SCHEMA_COMPATIBILITY.max + 1))(sig), false);
  assert.equal(await createSchemaCompatibleReadiness(makePool(SCHEMA_COMPATIBILITY.expected, true))(sig), false);
});

test('P0-01: Vault creation ignores forged client storagePolicyOk=true when server storage probe fails', async () => {
  let capturedArgs = null;
  const mockPool = {
    connect: async () => ({
      query: async (sql, params) => {
        const s = String(sql);
        if (s.includes("current_database()='manfund_synthetic'")) return { rows: [{ ok: true }] };
        if (s.includes('FROM mf_identity.session WHERE token_sha256')) return { rows: [{ account_id: '11111111-1111-4111-8111-111111111111' }] };
        if (s.includes('FROM mf_identity.account WHERE id=')) {
          return { rows: [{ id: '11111111-1111-4111-8111-111111111111', email_normalized: 'a@example.invalid', email_verified_at: new Date(), phone_verified_at: new Date(), age_eligible: true, lifecycle_status: 'ACTIVE' }] };
        }
        if (s.includes('FROM mf_identity.session s')) return { rows: [{ id: 'sess-1' }] };
        if (s.includes('row_security_active')) return { rows: [{ ok: true }] };
        if (s.includes('mf_vault.create_vault')) {
          capturedArgs = params;
          return { rows: [{ result: { id: 'v-1', status: params[2] && params[3] ? 'READY' : 'PROVISIONING', storagePolicyOk: params[2], accessPolicyOk: params[3] } }] };
        }
        return { rows: [] };
      },
      release: () => {},
    }),
  };
  const failingStorage = {
    enabled: true,
    async getObject() {
      throw new Error('OBJECT_STORAGE_UNREACHABLE');
    },
  };
  const [status, body] = await postgresHiring(mockPool, {
    route: 'vault/create',
    method: 'POST',
    token: 'tok-valid-123',
    body: {
      projectId: '22222222-2222-4222-8222-222222222222',
      storagePolicyOk: true,
      accessPolicyOk: true,
    },
    objectStorage: failingStorage,
  });
  assert.equal(status, 201);
  assert.equal(capturedArgs[2], false, 'server storage probe outage must override client true');
  assert.equal(body.status, 'PROVISIONING');
  assert.equal(body.storagePolicyOk, false);
});

test('P1-10: postgresEngagements never issues double ROLLBACK or trailing ROLLBACK after COMMIT', async () => {
  const verbs = [];
  const makePool = (actorId = '11111111-1111-4111-8111-111111111111') => ({
    connect: async () => ({
      query: async (sql) => {
        const s = String(sql).trim();
        if (s === 'BEGIN' || s === 'COMMIT' || s === 'ROLLBACK') verbs.push(s);
        if (s.includes('require_active_actor')) return { rows: [{ account_id: actorId }] };
        if (s.includes('get_roster')) return { rows: [{ data: [] }] };
        return { rows: [] };
      },
      release: () => {},
    }),
  });

  // Happy path: BEGIN -> COMMIT (no trailing ROLLBACK!)
  const [okSt] = await postgresEngagements(makePool(), {
    route: 'roster',
    method: 'GET',
    token: 'tok-valid-123',
    params: new URLSearchParams({ projectId: '22222222-2222-4222-8222-222222222222' }),
  });
  assert.equal(okSt, 200);
  assert.deepEqual(verbs, ['BEGIN', 'COMMIT']);

  // Early validation return: BEGIN -> single ROLLBACK
  verbs.length = 0;
  const [badSt] = await postgresEngagements(makePool(), {
    route: 'roster',
    method: 'GET',
    token: 'tok-valid-123',
    params: new URLSearchParams({ projectId: 'not-a-uuid' }),
  });
  assert.equal(badSt, 400);
  assert.deepEqual(verbs, ['BEGIN', 'ROLLBACK']);
});

test('P1-08: OpenAPI contract validator checks bidirectional parity, methods, responses, and generated client', () => {
  const res = checkOpenApiContracts();
  assert.equal(res.ok, true, `Expected clean OpenAPI contracts, got errors: ${res.errors.join('; ')}`);
  assert.ok(res.pathCount >= 509);
  assert.ok(res.operationCount >= 509);
  assert.ok(res.sandboxPathCount >= 18);
});
