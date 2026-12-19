import assert from 'node:assert/strict';
import test from 'node:test';
import { createStaffAccessPolicy } from './staff-separation.mjs';

const T0 = Date.parse('2026-12-19T04:40:00Z');
const ONE_HOUR = 60 * 60 * 1000;

test('AT-MF-034 denies platform owner case evidence access, allows only assigned officer within window, and denies after expiry', () => {
  const policy = createStaffAccessPolicy();
  policy.registerPrincipal({ id: 'owner_1', role: 'PLATFORM_OWNER' });
  policy.registerPrincipal({ id: 'mod_1', role: 'MODERATOR' });
  policy.registerPrincipal({ id: 'officer_1', role: 'EVIDENCE_OFFICER' });
  policy.registerPrincipal({ id: 'officer_2', role: 'EVIDENCE_OFFICER' });

  policy.grantCaseAccess({
    caseId: 'case_synthetic_1',
    officerId: 'officer_1',
    purpose: 'identity_verification_review',
    grantedAt: T0,
    expiresAt: T0 + ONE_HOUR,
  });

  // Platform owner & moderator cannot implicitly view evidence even with global admin role
  assert.throws(
    () => policy.canViewCaseEvidence({ principalId: 'owner_1', caseId: 'case_synthetic_1', now: T0 + 1000 }),
    /STAFF_ROLE_DENIED/,
  );
  assert.throws(
    () => policy.canViewCaseEvidence({ principalId: 'mod_1', caseId: 'case_synthetic_1', now: T0 + 1000 }),
    /STAFF_ROLE_DENIED/,
  );

  // Unassigned officer denied
  assert.throws(
    () => policy.canViewCaseEvidence({ principalId: 'officer_2', caseId: 'case_synthetic_1', now: T0 + 1000 }),
    /CASE_NOT_ASSIGNED/,
  );

  // Assigned officer allowed during approved window
  const allowed = policy.canViewCaseEvidence({ principalId: 'officer_1', caseId: 'case_synthetic_1', now: T0 + 1000 });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.purpose, 'identity_verification_review');

  // Same officer denied immediately after window expiry
  assert.throws(
    () => policy.canViewCaseEvidence({ principalId: 'officer_1', caseId: 'case_synthetic_1', now: T0 + ONE_HOUR + 1 }),
    /GRANT_EXPIRED/,
  );
});
