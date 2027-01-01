import test from 'node:test';
import assert from 'node:assert/strict';
import { AppendOnlyAuditLog } from './audit.mjs';
import { createPgFeatureFlagsStore, FeatureFlags } from './feature-flags.mjs';

test('AT-MF-168 operator enables flag, unqualified user stays denied, missing config fails closed', () => {
  const audit = new AppendOnlyAuditLog();
  const flags = new FeatureFlags({ config: { testFeature: false }, environment: 'local', auditLog: audit });

  assert.throws(() => flags.setFlag({ actorId: 'u1', isOperator: false, flag: 'testFeature', enabled: true }), /DENIED/);
  flags.setFlag({ actorId: 'op1', isOperator: true, flag: 'testFeature', enabled: true, reason: 'local test' });

  assert.equal(flags.canAccess({ flag: 'testFeature', isAuthorized: true }), true);
  assert.equal(flags.canAccess({ flag: 'testFeature', isAuthorized: false }), false);
  assert.equal(audit.verifyIntegrity().count, 1);

  const missing = new FeatureFlags({ config: null, environment: 'local', auditLog: audit });
  assert.equal(missing.canAccess({ flag: 'testFeature', isAuthorized: true }), false);

  const unknownEnv = new FeatureFlags({ config: { testFeature: true }, environment: 'mystery', auditLog: audit });
  assert.equal(unknownEnv.canAccess({ flag: 'testFeature', isAuthorized: true }), false);
});

test('FeatureFlags.setFlag syncs existing rules[flag].enabled across disable and re-enable', () => {
  const flags = new FeatureFlags({ config: {}, environment: 'staging' });
  flags.setFlag({
    actorId: 'op1',
    isOperator: true,
    flag: 'beta_editor',
    enabled: true,
    rolloutPercent: 0,
    targetActors: ['alice'],
    targetGroups: ['pilot-testers'],
  });
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: true, actorId: 'alice' }), true);
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: true, actorId: 'bob' }), false);

  // Disable without passing rule args
  flags.setFlag({ actorId: 'op1', isOperator: true, flag: 'beta_editor', enabled: false });
  assert.equal(flags.rules.beta_editor.enabled, false);
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: true, actorId: 'alice' }), false);

  // Re-enable without passing rule args must sync rules[flag].enabled = true while preserving targeting
  flags.setFlag({ actorId: 'op1', isOperator: true, flag: 'beta_editor', enabled: true });
  assert.equal(flags.rules.beta_editor.enabled, true);
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: true, actorId: 'alice' }), true);
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: true, actorId: 'bob', groups: ['pilot-testers'] }), true);
  assert.equal(flags.canAccess({ flag: 'beta_editor', isAuthorized: true, actorId: 'bob', groups: [] }), false);
});

test('createPgFeatureFlagsStore invalidate() prevents stale inflight refresh from poisoning cache', async () => {
  let resolveFirst;
  let queryCount = 0;
  const store = createPgFeatureFlagsStore({
    environment: 'staging',
    ttlMs: 30_000,
    pool: {
      query: () => {
        queryCount += 1;
        if (queryCount === 1) {
          return new Promise(resolve => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve({
          rows: [{ flag_key: 'beta_editor', enabled: true, rollout_percent: 100, target_actors: [], target_groups: [] }],
        });
      },
    },
  });

  // Start inflight query #1 (will resolve with enabled: false)
  const firstPending = store.getEvaluator();
  // Invalidate before query #1 settles
  store.invalidate();

  // Subsequent request while #1 is still inflight must issue query #2 and cache enabled: true
  const freshEval = await store.getEvaluator();
  assert.equal(queryCount, 2);
  assert.equal(freshEval.canAccess({ flag: 'beta_editor', isAuthorized: true }), true);

  // Now resolve stale query #1 with enabled: false — must NOT overwrite cache
  resolveFirst({
    rows: [{ flag_key: 'beta_editor', enabled: false, rollout_percent: 0, target_actors: [], target_groups: [] }],
  });
  await firstPending;

  assert.equal(await store.canAccess({ flag: 'beta_editor', isAuthorized: true }), true);
  assert.equal(queryCount, 2);

  // Also verify invalidate() followed by stale settlement before next read triggers a fresh query
  let resolveThird;
  let phase2Count = 0;
  const store2 = createPgFeatureFlagsStore({
    environment: 'staging',
    ttlMs: 30_000,
    pool: {
      query: () => {
        phase2Count += 1;
        if (phase2Count === 1) {
          return new Promise(resolve => {
            resolveThird = resolve;
          });
        }
        return Promise.resolve({
          rows: [{ flag_key: 'beta_editor', enabled: true, rollout_percent: 100, target_actors: [], target_groups: [] }],
        });
      },
    },
  });

  const p1 = store2.getEvaluator();
  store2.invalidate();
  resolveThird({
    rows: [{ flag_key: 'beta_editor', enabled: false, rollout_percent: 0, target_actors: [], target_groups: [] }],
  });
  await p1;
  assert.equal(await store2.canAccess({ flag: 'beta_editor', isAuthorized: true }), true);
  assert.equal(phase2Count, 2);
});
