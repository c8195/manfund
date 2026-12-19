import test from 'node:test';
import assert from 'node:assert/strict';
import { AppendOnlyAuditLog } from './audit.mjs';

test('AT-MF-164 appends decisions, denies edits/deletes, links corrections, and logs viewer access', () => {
  const log = new AppendOnlyAuditLog();
  const original = log.append({
    actorId: 'staff_1', scope: 'case:c1', action: 'review.decision',
    result: 'HOLD', reason: 'missing proof fixture',
  });
  assert.throws(() => log.edit(), /AUDIT_LOG_APPEND_ONLY/);
  assert.throws(() => log.delete(), /AUDIT_LOG_APPEND_ONLY/);
  assert.throws(() => { original.result = 'ALLOW'; }, TypeError);

  const correction = log.append({
    actorId: 'staff_2', scope: 'case:c1', action: 'review.correction',
    result: 'ALLOW', reason: 'verified substitute fixture', correctsEventId: original.id,
  });
  assert.equal(correction.correctsEventId, original.id);

  const viewed = log.readAll({ viewerId: 'auditor_1' });
  assert.equal(viewed.length, 3);
  assert.equal(viewed[2].action, 'audit.viewer.read');
  assert.equal(viewed[2].actorId, 'auditor_1');
  assert.equal(log.verifyIntegrity().ok, true);
});
