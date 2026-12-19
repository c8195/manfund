import { createStaffAccessPolicy } from './staff-separation.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCaseManager } from './case-management.mjs';

const T0 = Date.parse('2026-12-19T04:40:00Z');

test('AT-MF-163 lets only one concurrent officer claim a case, restricts evidence to assignee, and closes former grant on reassignment', async () => {
  const staff = createStaffAccessPolicy();
  for (const id of ['officer_A', 'officer_B']) {
    staff.registerPrincipal({ id, role: 'EVIDENCE_OFFICER' });
    staff.grantCaseAccess({ caseId: 'case_1', officerId: id, purpose: 'high_review', grantedAt: T0, expiresAt: T0 + 5000 });
  }
  const mgr = createCaseManager({ staff, clock: () => T0 });
  mgr.createCase({ caseId: 'case_1', sensitivity: 'HIGH', subjectId: 'user_9', traceId: 'tr_case_1' });

  // Concurrent claims -> exactly one wins
  const [c1, c2] = await Promise.all([
    mgr.claimCase({ caseId: 'case_1', officerId: 'officer_A', now: T0 }),
    mgr.claimCase({ caseId: 'case_1', officerId: 'officer_B', now: T0 }),
  ]);
  const winners = [c1, c2].filter(r => r.status === 'CLAIMED');
  const losers = [c1, c2].filter(r => r.status === 'ALREADY_CLAIMED');
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);

  const firstOwner = winners[0].officerId;
  const other = firstOwner === 'officer_A' ? 'officer_B' : 'officer_A';

  assert.doesNotThrow(() => mgr.assertEvidenceAccess({ caseId: 'case_1', officerId: firstOwner }));
  assert.throws(() => mgr.assertEvidenceAccess({ caseId: 'case_1', officerId: other }), /CASE_NOT_OWNED/);

  // Reassignment closes former officer's grant immediately
  mgr.reassignCase({ caseId: 'case_1', fromOfficerId: firstOwner, toOfficerId: other, reason: 'conflict_of_interest', now: T0 + 1000 });
  assert.throws(() => mgr.assertEvidenceAccess({ caseId: 'case_1', officerId: firstOwner }), /CASE_NOT_OWNED/);
  assert.doesNotThrow(() => mgr.assertEvidenceAccess({ caseId: 'case_1', officerId: other }));

  // Separate adjudication, escalation, and closure events recorded with traceId and schemaVersion
  mgr.recordEvent({ caseId: 'case_1', officerId: other, type: 'ADJUDICATED', reason: 'verified_synthetic', now: T0 + 2000 });
  mgr.recordEvent({ caseId: 'case_1', officerId: other, type: 'ESCALATED', reason: 'second_review', now: T0 + 3000 });
  mgr.recordEvent({ caseId: 'case_1', officerId: other, type: 'CLOSED', reason: 'resolved', now: T0 + 4000 });
  const events = mgr.getEvents('case_1');
  assert.ok(events.every(e => e.traceId === 'tr_case_1' && e.schemaVersion === 1));
  assert.deepEqual(
    events.map(e => e.type),
    ['CLAIMED', 'REASSIGNED', 'ADJUDICATED', 'ESCALATED', 'CLOSED'],
  );
});
