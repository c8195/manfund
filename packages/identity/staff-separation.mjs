/**
 * Separation of duties between platform owner, moderator, and evidence officers (MF-034).
 * Grants require explicit case assignment, recorded purpose, and bounded expiry.
 */
export function createStaffAccessPolicy() {
  const principals = new Map();
  const grants = new Map();

  function key(caseId, officerId) {
    return `${caseId}\0${officerId}`;
  }

  return {
    registerPrincipal({ id, role }) {
      if (!id || !['PLATFORM_OWNER', 'MODERATOR', 'EVIDENCE_OFFICER'].includes(role)) {
        throw new Error('INVALID_PRINCIPAL');
      }
      if (principals.has(id) && principals.get(id).role !== role) {
        for (const [k, grant] of grants) if (grant.officerId === id) grants.delete(k);
      }
      principals.set(id, { id, role });
    },

    grantCaseAccess({ caseId, officerId, purpose, grantedAt = Date.now(), expiresAt }) {
      const principal = principals.get(officerId);
      if (!principal || principal.role !== 'EVIDENCE_OFFICER') throw new Error('STAFF_ROLE_DENIED');
      if (typeof caseId !== 'string' || !caseId || caseId.includes('\0') ||
          typeof purpose !== 'string' || !purpose.trim() || !Number.isFinite(grantedAt) || !Number.isFinite(expiresAt) || expiresAt <= grantedAt) {
        throw new Error('INVALID_GRANT');
      }
      grants.set(key(caseId, officerId), { caseId, officerId, purpose: String(purpose), grantedAt, expiresAt });
    },

    revokeCaseAccess({ caseId, officerId }) {
      grants.delete(key(caseId, officerId));
    },

    isPlatformOwner(id) {
      return principals.get(id)?.role === 'PLATFORM_OWNER';
    },

    canViewCaseEvidence({ principalId, caseId, now = Date.now() }) {
      const principal = principals.get(principalId);
      if (!principal || principal.role !== 'EVIDENCE_OFFICER') {
        throw new Error('STAFF_ROLE_DENIED');
      }
      const grant = grants.get(key(caseId, principalId));
      if (!grant || grant.caseId !== caseId || grant.officerId !== principalId) throw new Error('CASE_NOT_ASSIGNED');
      if (!Number.isFinite(now) || now < grant.grantedAt) throw new Error('GRANT_NOT_ACTIVE');
      if (now >= grant.expiresAt) throw new Error('GRANT_EXPIRED');
      return { ok: true, caseId, officerId: principalId, purpose: grant.purpose };
    },
  };
}
