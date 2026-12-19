import test from 'node:test';
import assert from 'node:assert/strict';
import { AppendOnlyAuditLog } from './audit.mjs';
import { FeatureFlags } from './feature-flags.mjs';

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
