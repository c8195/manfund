/**
 * Concurrent case-claim, reassignment, and separated event log (MF-163).
 * Only the currently assigned officer can access case evidence; reassignment closes the former grant.
 */
export function createCaseManager({ staff, clock = Date.now } = {}) {
  const cases = new Map();
  const locks = new Map();

  async function withLock(caseId, fn) {
    const prev = locks.get(caseId) ?? Promise.resolve();
    let release;
    const gate = new Promise(resolve => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    locks.set(caseId, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(caseId) === tail) locks.delete(caseId);
    }
  }

  function requireCase(caseId) {
    const c = cases.get(caseId);
    if (!c) throw new Error('CASE_NOT_FOUND');
    return c;
  }

  function eligible(c, officerId) {
    if (c.closed) throw new Error('CASE_CLOSED');
    if (c.subjectId === officerId) throw new Error('CASE_CONFLICT');
    if (!staff) throw new Error('STAFF_ROLE_DENIED');
    const grant = staff.canViewCaseEvidence({ principalId: officerId, caseId: c.caseId, now: clock() });
    if (grant.purpose !== (c.sensitivity === 'HIGH' ? 'high_review' : 'review')) throw new Error('INVALID_PURPOSE');
  }

  return {
    createCase({ caseId, sensitivity = 'NORMAL', subjectId, traceId }) {
      if (cases.has(caseId) || !['NORMAL', 'HIGH'].includes(sensitivity) || !caseId || !subjectId || !traceId) throw new Error('INVALID_CASE');
      cases.set(caseId, {
        caseId,
        sensitivity,
        subjectId,
        traceId,
        assignedOfficerId: null,
        events: [],
      });
    },

    async claimCase({ caseId, officerId, now = Date.now() }) {
      if (!officerId) throw new Error('OFFICER_REQUIRED');
      return withLock(caseId, async () => {
        await Promise.resolve();
        const c = requireCase(caseId);
        eligible(c, officerId);
        if (c.assignedOfficerId !== null) {
          return { status: 'ALREADY_CLAIMED', caseId };
        }
        c.assignedOfficerId = officerId;
        c.events.push({ type: 'CLAIMED', officerId, traceId: c.traceId, schemaVersion: 1, at: now });
        return { status: 'CLAIMED', caseId, officerId };
      });
    },

    reassignCase({ caseId, fromOfficerId, toOfficerId, reason, now = Date.now() }) {
      const c = requireCase(caseId);
      if (!c.assignedOfficerId || c.assignedOfficerId !== fromOfficerId) throw new Error('CASE_NOT_OWNED');
      if (!toOfficerId || fromOfficerId === toOfficerId) throw new Error('INVALID_REASSIGNMENT');
      eligible(c, toOfficerId);
      staff.revokeCaseAccess({ caseId, officerId: fromOfficerId });
      c.assignedOfficerId = toOfficerId;
      c.events.push({
        type: 'REASSIGNED',
        fromOfficerId,
        toOfficerId,
        reason: String(reason ?? 'reassigned'),
        traceId: c.traceId,
        schemaVersion: 1,
        at: now,
      });
    },

    assertEvidenceAccess({ caseId, officerId }) {
      const c = requireCase(caseId);
      if (!c.assignedOfficerId || c.assignedOfficerId !== officerId) throw new Error('CASE_NOT_OWNED');
      eligible(c, officerId);
      return true;
    },

    recordEvent({ caseId, officerId, type, reason, now = Date.now() }) {
      const c = requireCase(caseId);
      if (!c.assignedOfficerId || c.assignedOfficerId !== officerId) throw new Error('CASE_NOT_OWNED');
      eligible(c, officerId);
      if (!['ADJUDICATED', 'ESCALATED', 'CLOSED'].includes(type)) throw new Error('INVALID_CASE_EVENT');
      if (type === 'CLOSED') {
        c.closed = true;
        staff.revokeCaseAccess({ caseId, officerId });
      }
      c.events.push({ type, officerId, reason: String(reason ?? ''), traceId: c.traceId, schemaVersion: 1, at: now });
    },

    getEvents(caseId) {
      return requireCase(caseId).events.map(e => ({ ...e }));
    },
  };
}
