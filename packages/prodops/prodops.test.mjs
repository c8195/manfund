import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertConsentNoBiometric,
  buildEpkExport,
  classifyExpenseAnomaly,
  validateDocApprovalDecision,
  validateDocChangeApprovalInput,
} from './prodops.mjs';
import { postgresProdops } from './postgres-prodops.mjs';

test('classifyExpenseAnomaly flags >20% variance as review, never fraud verdict', () => {
  assert.equal(classifyExpenseAnomaly(1000, 1000), 'NONE');
  assert.equal(classifyExpenseAnomaly(1300, 1000), 'REVIEW_REQUIRED_NOT_FRAUD_VERDICT');
  assert.throws(() => classifyExpenseAnomaly(-5, 100), /INVALID_AMOUNT/);
});

test('assertConsentNoBiometric enforces ADR-019', () => {
  assert.throws(() => assertConsentNoBiometric({ consentOptIn: false }), /ATTENDANCE_CONSENT_REQUIRED/);
  assert.throws(() => assertConsentNoBiometric({ consentOptIn: true, biometricRequested: true }), /BIOMETRICS_FORBIDDEN_ADR019/);
  assert.doesNotThrow(() => assertConsentNoBiometric({ consentOptIn: true, biometricRequested: false }));
});

test('buildEpkExport marks pack as evidence only, not legal clearance', () => {
  const epk = buildEpkExport({ projectTitle: 'Monsoon', baselines: [{}], lookbook: [], verifiedCredits: [{}] });
  assert.equal(epk.legalClearanceCertificate, false);
});

test('doc-approvals helpers validate UUIDs, summary bounds, and APPROVED/REJECTED decisions', () => {
  const pid = '11111111-1111-4111-8111-111111111111';
  const did = '22222222-2222-4222-8222-222222222222';
  const aid = '33333333-3333-4333-8333-333333333333';

  const validReq = validateDocChangeApprovalInput({
    projectId: pid,
    documentId: did,
    changeSummary: '  Updated night shoot call times  ',
  });
  assert.equal(validReq.projectId, pid);
  assert.equal(validReq.documentId, did);
  assert.equal(validReq.changeSummary, 'Updated night shoot call times');

  assert.throws(() => validateDocChangeApprovalInput({ projectId: 'bad', documentId: did, changeSummary: 'Valid summary' }), /INVALID_ID/);
  assert.throws(() => validateDocChangeApprovalInput({ projectId: pid, documentId: did, changeSummary: 'abc' }), /INVALID_CHANGE_SUMMARY/);

  const validDec = validateDocApprovalDecision({ approvalId: aid, decision: 'approved' });
  assert.equal(validDec.approvalId, aid);
  assert.equal(validDec.decision, 'APPROVED');

  assert.throws(() => validateDocApprovalDecision({ approvalId: 'bad', decision: 'APPROVED' }), /INVALID_ID/);
  assert.throws(() => validateDocApprovalDecision({ approvalId: aid, decision: 'PENDING' }), /INVALID_DECISION/);
});

test('postgresProdops enforces cross-project negative authz (403 FORBIDDEN) and self-approval rejection', async () => {
  const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherProjId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const docId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const approvalId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  const makePool = (handler) => ({
    async connect() {
      return {
        async query(sql, params = []) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.startsWith('SET LOCAL') || sql.includes('set_config')) {
            return { rows: [] };
          }
          if (sql.includes('require_active_actor')) {
            return { rows: [{ account_id: actorId }] };
          }
          return handler(sql, params);
        },
        release() {},
      };
    },
  });

  // 1. Outsider cannot GET or POST doc-approvals on another project (403 FORBIDDEN)
  const outsiderPool = makePool(async (sql) => {
    if (sql.includes('is_project_participant')) return { rows: [{ allowed: false }] };
    return { rows: [] };
  });

  const [getStatus, getBody] = await postgresProdops(outsiderPool, {
    route: 'doc-approvals',
    method: 'GET',
    token: 'tok-outsider',
    params: new URLSearchParams({ projectId: otherProjId }),
  });
  assert.equal(getStatus, 403);
  assert.equal(getBody.error, 'FORBIDDEN');

  const [postOutsiderStatus, postOutsiderBody] = await postgresProdops(outsiderPool, {
    route: 'doc-approvals',
    method: 'POST',
    token: 'tok-outsider',
    body: { projectId: otherProjId, documentId: docId, changeSummary: 'Unauthorized edit request' },
  });
  assert.equal(postOutsiderStatus, 403);
  assert.equal(postOutsiderBody.error, 'FORBIDDEN');

  // 2. Participant submitting document from another project is rejected (403 FORBIDDEN)
  const crossDocPool = makePool(async (sql) => {
    if (sql.includes('is_project_participant')) return { rows: [{ allowed: true }] };
    if (sql.includes('document_belongs_to_project')) return { rows: [{ ok: false }] };
    return { rows: [] };
  });
  const [crossDocStatus, crossDocBody] = await postgresProdops(crossDocPool, {
    route: 'doc-approvals',
    method: 'POST',
    token: 'tok-participant',
    body: { projectId: otherProjId, documentId: docId, changeSummary: 'Cross-project doc link attempt' },
  });
  assert.equal(crossDocStatus, 403);
  assert.equal(crossDocBody.error, 'FORBIDDEN');

  // 3. Self-approval rejection on doc-approvals/decide maps SELF_APPROVAL_DENIED -> 403
  const selfApprovePool = makePool(async (sql) => {
    if (sql.includes('decide_doc_change_approval')) {
      const err = new Error('SELF_APPROVAL_DENIED');
      err.code = '42501';
      throw err;
    }
    return { rows: [] };
  });
  const [selfStatus, selfBody] = await postgresProdops(selfApprovePool, {
    route: 'doc-approvals/decide',
    method: 'POST',
    token: 'tok-requester',
    body: { approvalId, decision: 'APPROVED' },
  });
  assert.equal(selfStatus, 403);
  assert.equal(selfBody.error, 'SELF_APPROVAL_DENIED');
});
