import assert from 'node:assert/strict';
import test from 'node:test';
import { postgresHiring } from './postgres-hiring.mjs';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const V1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const V2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const V3_GRANTED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const V4_OTHER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function makeMockPool({ vaults, onBatchQuery }) {
  const queries = [];
  const pool = {
    queries,
    connect: async () => ({
      query: async (sql, params = []) => {
        const s = String(sql);
        queries.push({ sql: s, params });
        if (s.includes('row_security_active')) return { rows: [{ ok: true }] };
        if (s.includes('FROM mf_identity.session WHERE token_sha256')) {
          return { rows: [{ account_id: OWNER_ID }] };
        }
        if (s.includes('FROM mf_identity.account WHERE id=')) {
          return { rows: [{ id: OWNER_ID, lifecycle_status: 'ACTIVE', revocation_epoch: 1 }] };
        }
        if (s.includes('FROM mf_identity.session s')) return { rows: [{ id: 'sess-1' }] };
        if (s.includes('mf_vault.list_my_vaults')) {
          return { rows: [{ vaults }] };
        }
        if (s.includes('FROM mf_vault.vault_provisioning_check')) {
          return onBatchQuery(params, s);
        }
        return { rows: [] };
      },
      release: () => {},
    }),
  };
  return pool;
}

test('J28 GET /vault batches provisioning checks in one query for authorized owned IDs only', async () => {
  let batchCalls = 0;
  let capturedIds = null;
  let capturedActor = null;

  const pool = makeMockPool({
    vaults: [
      { id: V1, projectId: 'p1', isOwner: true, status: 'READY' },
      { id: V2, projectId: 'p2', isOwner: true, status: 'PROVISIONING' },
      // Duplicate owned ID must be deduplicated
      { id: V1, projectId: 'p1', isOwner: true, status: 'READY' },
      // Granted non-owner Vault must never be queried
      { id: V3_GRANTED, projectId: 'p3', isOwner: false, status: 'READY' },
    ],
    onBatchQuery: (params) => {
      batchCalls += 1;
      capturedIds = params[0];
      capturedActor = params[1];
      return {
        rows: [
          {
            id: 'chk-1',
            vaultId: V1,
            attemptId: '10000000-0000-4000-8000-000000000001',
            checkKind: 'ACCESS_POLICY_RLS',
            status: 'PASS',
            evidenceDetail: 'FORCE RLS active',
            probedAt: '2026-12-30T10:00:00.000Z',
          },
          // Defense-in-depth: unexpected row for another vault must be ignored
          {
            id: 'chk-leak',
            vaultId: V4_OTHER,
            attemptId: '10000000-0000-4000-8000-000000000009',
            checkKind: 'STORAGE_PRIVATE_BOUNDARY',
            status: 'PASS',
            evidenceDetail: 'must not leak',
            probedAt: '2026-12-30T10:00:00.000Z',
          },
        ],
      };
    },
  });

  const [status, body] = await postgresHiring(pool, {
    route: 'vault',
    method: 'GET',
    token: 'tok-j28',
  });

  assert.equal(status, 200);
  assert.equal(batchCalls, 1, 'Expected exactly one batched provisioning check query');
  assert.deepEqual(capturedIds, [V1, V2], 'Expected only unique authorized owned vault IDs');
  assert.equal(capturedActor, OWNER_ID);
  assert.equal(body.provisioningChecksStatus, 'available');
  assert.equal(body.provisioningChecksError, undefined);

  // V1 has rows -> available
  assert.equal(body.vaults[0].provisioningChecksStatus, 'available');
  assert.equal(body.vaults[0].provisioningChecks.length, 1);
  assert.equal(body.vaults[0].provisioningChecks[0].id, 'chk-1');

  // V2 has zero rows -> never_checked (empty array, NOT unavailable)
  assert.equal(body.vaults[1].provisioningChecksStatus, 'never_checked');
  assert.deepEqual(body.vaults[1].provisioningChecks, []);

  // V3 non-owner grantee -> no provisioningChecks disclosed
  assert.equal('provisioningChecks' in body.vaults[3], false);
  assert.equal('provisioningChecksStatus' in body.vaults[3], false);

  // Ensure legacy N+1 function is NOT called
  assert.equal(
    pool.queries.some((q) => q.sql.includes('get_vault_provisioning_checks(')),
    false,
  );
  // Savepoint started and released cleanly
  assert.equal(pool.queries.some((q) => q.sql === 'SAVEPOINT mf_vault_checks_batch'), true);
  assert.equal(pool.queries.some((q) => q.sql === 'RELEASE SAVEPOINT mf_vault_checks_batch'), true);
});

test('J28 GET /vault distinguishes unavailable query errors from never_checked empty history', async () => {
  const pool = makeMockPool({
    vaults: [
      { id: V1, projectId: 'p1', isOwner: true, status: 'READY' },
      { id: V3_GRANTED, projectId: 'p3', isOwner: false, status: 'READY' },
    ],
    onBatchQuery: () => {
      const err = new Error('statement timeout');
      err.code = '57014';
      throw err;
    },
  });

  const [status, body] = await postgresHiring(pool, {
    route: 'vault',
    method: 'GET',
    token: 'tok-j28',
  });

  assert.equal(status, 200);
  assert.equal(body.provisioningChecksStatus, 'unavailable');
  assert.equal(body.provisioningChecksError, 'PROVISIONING_CHECKS_UNAVAILABLE');
  assert.equal(body.vaults[0].provisioningChecks, null);
  assert.equal(body.vaults[0].provisioningChecksStatus, 'unavailable');
  assert.equal(body.vaults[0].provisioningChecksError, 'PROVISIONING_CHECKS_UNAVAILABLE');
  // Non-owner vault remains unaffected
  assert.equal('provisioningChecks' in body.vaults[1], false);
  // Savepoint rolled back and released cleanly
  assert.equal(pool.queries.some((q) => q.sql === 'ROLLBACK TO SAVEPOINT mf_vault_checks_batch'), true);
  assert.equal(pool.queries.some((q) => q.sql === 'RELEASE SAVEPOINT mf_vault_checks_batch'), true);
  assert.equal(pool.queries.some((q) => q.sql === 'COMMIT'), true);
});

test('J28 GET /vault returns none when user owns zero vaults and skips batch query', async () => {
  let batchCalls = 0;
  const pool = makeMockPool({
    vaults: [{ id: V3_GRANTED, projectId: 'p3', isOwner: false, status: 'READY' }],
    onBatchQuery: () => {
      batchCalls += 1;
      return { rows: [] };
    },
  });

  const [status, body] = await postgresHiring(pool, {
    route: 'vault',
    method: 'GET',
    token: 'tok-j28',
  });

  assert.equal(status, 200);
  assert.equal(batchCalls, 0);
  assert.equal(body.provisioningChecksStatus, 'none');
  assert.equal('provisioningChecks' in body.vaults[0], false);
});

test('J28 GET /vault marks malformed owned vault ID unavailable without crashing batch for valid IDs', async () => {
  let capturedIds = null;
  const pool = makeMockPool({
    vaults: [
      { id: 'not-a-uuid', projectId: 'p-bad', isOwner: true, status: 'PROVISIONING' },
      { id: V2, projectId: 'p2', isOwner: true, status: 'PROVISIONING' },
    ],
    onBatchQuery: (params) => {
      capturedIds = params[0];
      return { rows: [] };
    },
  });

  const [status, body] = await postgresHiring(pool, {
    route: 'vault',
    method: 'GET',
    token: 'tok-j28',
  });

  assert.equal(status, 200);
  assert.deepEqual(capturedIds, [V2]);
  assert.equal(body.vaults[0].provisioningChecks, null);
  assert.equal(body.vaults[0].provisioningChecksStatus, 'unavailable');
  assert.deepEqual(body.vaults[1].provisioningChecks, []);
  assert.equal(body.vaults[1].provisioningChecksStatus, 'never_checked');
  assert.equal(body.provisioningChecksStatus, 'unavailable');
});

test('J28 GET /vault propagates connection-lost errors instead of masking as 200', async () => {
  const pool = makeMockPool({
    vaults: [{ id: V1, projectId: 'p1', isOwner: true, status: 'READY' }],
    onBatchQuery: () => {
      const err = new Error('connection terminated');
      err.code = '08006';
      throw err;
    },
  });

  const [status, body] = await postgresHiring(pool, {
    route: 'vault',
    method: 'GET',
    token: 'tok-j28',
  });

  assert.equal(status, 503);
  assert.equal(body.error, 'HIRING_UNAVAILABLE');
});
