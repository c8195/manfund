import assert from 'node:assert/strict';
import test from 'node:test';
import { computePilotSuccess, evaluateKillSwitch } from './pilot.mjs';

test('T14 computes 5/8, replay stays 5/8, pending 9th becomes 5/9, excludes synthetic, zero denominator = UNDEFINED', () => {
  const zero = computePilotSuccess({ enrolledProductions: [], readyEvents: [] });
  assert.equal(zero.ratioPct, null);
  assert.equal(zero.label, 'UNDEFINED');

  const eight = Array.from({ length: 8 }, (_, i) => ({ projectId: `p${i + 1}`, isSynthetic: false }));
  const enrolled = [...eight, { projectId: 'mock1', isSynthetic: true }];
  const ready = [1, 2, 3, 4, 5].map(i => ({ projectId: `p${i}`, engagementId: `e${i}`, readyAtIso: '2026-12-25T10:00:00Z', isSynthetic: false }));
  ready.push({ projectId: 'mock1', engagementId: 'em1', readyAtIso: '2026-12-25T10:00:00Z', isSynthetic: true });

  const s1 = computePilotSuccess({
    enrolledProductions: enrolled,
    readyEvents: ready,
    windowStartIso: '2026-12-01T00:00:00Z',
    windowEndIso: '2027-02-01T00:00:00Z',
  });
  assert.equal(s1.numerator, 5);
  assert.equal(s1.denominator, 8);
  assert.equal(s1.passed60Pct, true);
  assert.equal(s1.excludedSyntheticCount, 1);

  // Replay p1 duplicate MemberReady.v1 -> still 5/8!
  const replay = computePilotSuccess({
    enrolledProductions: enrolled,
    readyEvents: [...ready, { projectId: 'p1', engagementId: 'e1-dup', readyAtIso: '2026-12-26T10:00:00Z', isSynthetic: false }],
    windowStartIso: '2026-12-01T00:00:00Z',
    windowEndIso: '2027-02-01T00:00:00Z',
  });
  assert.equal(replay.numerator, 5);
  assert.equal(replay.denominator, 8);

  // Add pending 9th production -> 5/9 (55.56% < 60%!)
  const nine = computePilotSuccess({
    enrolledProductions: [...enrolled, { projectId: 'p9', isSynthetic: false }],
    readyEvents: ready,
    windowStartIso: '2026-12-01T00:00:00Z',
    windowEndIso: '2027-02-01T00:00:00Z',
  });
  assert.equal(nine.numerator, 5);
  assert.equal(nine.denominator, 9);
  assert.equal(nine.passed60Pct, false);
});

test('B09 kill-switch stops enrollment on leakage, broken proof, stale recovery, or budget watermark', () => {
  const closed = evaluateKillSwitch({ openLeakIncidents: 0, releaseGateOpen: false, recoveryFresh: false, budgetPaused: false });
  assert.equal(closed.enrollmentPermitted, false);
  assert.deepEqual(closed.stopReasons, ['BROKEN_OR_MISSING_RELEASE_PROOF', 'RECOVERY_CHECK_STALE_OR_MISSING']);

  const leak = evaluateKillSwitch({ openLeakIncidents: 1, releaseGateOpen: true, recoveryFresh: true, budgetPaused: false });
  assert.equal(leak.enrollmentPermitted, false);
  assert.deepEqual(leak.stopReasons, ['OPEN_LEAK_INCIDENT']);

  const ok = evaluateKillSwitch({ openLeakIncidents: 0, releaseGateOpen: true, recoveryFresh: true, budgetPaused: false });
  assert.equal(ok.enrollmentPermitted, true);
});
