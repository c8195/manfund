// One in-memory synthetic check. The trusted caller supplies the case binding
// and clock. No documents, identity attributes or provider responses are kept.
export function createSyntheticProof({ sessions, staff, caseId, subjectId, clock = Date.now }) {
  if (!caseId || !subjectId) throw new Error('INVALID_CASE');
  let status = 'PENDING';
  let reviewer;
  let appealUntil;
  const sevenDays = 7 * 24 * 60 * 60 * 1000;

  return {
    review(token, result) {
      const now = clock();
      const { accountId, elevated } = sessions.authorize({ token, now });
      const grant = staff.canViewCaseEvidence({ principalId: accountId, caseId, now });
      if (!elevated || grant.purpose !== 'proof' || accountId === subjectId) throw new Error('FORBIDDEN');
      if (status !== 'PENDING' && status !== 'APPEALED') throw new Error('DECISION_FINAL');
      if (accountId === reviewer) throw new Error('INDEPENDENT_REVIEW_REQUIRED');
      if (!['FAILED', 'VERIFIED'].includes(result)) throw new Error('INVALID_RESULT');
      appealUntil = status === 'PENDING' && result === 'FAILED' ? now + sevenDays : undefined;
      reviewer = accountId;
      status = result;
    },

    status(token) {
      const now = clock();
      const { accountId } = sessions.authorize({ token, now });
      if (staff.isPlatformOwner(accountId)) return { status };
      if (accountId !== subjectId) throw new Error('FORBIDDEN');
      if (status !== 'FAILED') return { status };
      const failure = { status, reason: 'SYNTHETIC_MISMATCH' };
      return now < appealUntil ? { ...failure, appealUntil, route: 'APPEAL' } : failure;
    },

    appeal(token) {
      const now = clock();
      const { accountId } = sessions.authorize({ token, now });
      if (accountId !== subjectId) throw new Error('FORBIDDEN');
      if (status !== 'FAILED' || appealUntil === undefined || now >= appealUntil) throw new Error('APPEAL_CLOSED');
      status = 'APPEALED';
      appealUntil = undefined;
    },
  };
}
