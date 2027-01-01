import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { checkOpenApiContracts } from '../../tools/check-openapi-contracts.mjs';

const REPO_ROOT = resolve('.');

function readSpec(name) {
  return JSON.parse(readFileSync(resolve(REPO_ROOT, 'openapi', name), 'utf8'));
}

test('J26: OpenAPI contract check passes with ratcheted baseline (no stale entries)', () => {
  const res = checkOpenApiContracts(REPO_ROOT);
  assert.equal(res.ok, true, res.errors.join('; '));
  assert.equal(res.pathCount, 534);
  assert.equal(res.operationCount, 569);
  assert.equal(res.sandboxPathCount, 22);
  assert.equal(res.deliberateExceptionCount, 1);
  assert.equal(res.unexpectedEmptyResponseCount, 0);
  assert.deepEqual(res.staleBaselineEmptyResponses, []);
  assert.ok(res.emptyResponseCount <= 114, `Expected emptyResponseCount <= 114, got ${res.emptyResponseCount}`);
  assert.ok(res.missingOperationIdCount <= 375, `Expected missingOperationIdCount <= 375, got ${res.missingOperationIdCount}`);
});

test('J26: maxMissingOperationIds ratchet fails closed if debt regresses', () => {
  const baseline = JSON.parse(readFileSync(resolve(REPO_ROOT, 'tools/openapi-contract-baseline.json'), 'utf8'));
  const regressed = checkOpenApiContracts(REPO_ROOT, {
    checkParity: false,
    checkGeneratedClient: false,
    baseline: {
      ...baseline,
      maxMissingOperationIds: Math.max(0, baseline.maxMissingOperationIds - 1),
    },
  });
  assert.equal(regressed.ok, false);
  assert.ok(regressed.errors.some((e) => e.startsWith('MISSING_OPERATION_ID_RATCHET_EXCEEDED:')));
});

test('J26: priority domains expose stable operationIds, schemas, and decode old-client fixtures', async () => {
  const auth = readSpec('auth.json');
  const profile = readSpec('profile.json');
  const hiring = readSpec('hiring.json');
  const engagements = readSpec('engagements.json');
  const realtime = readSpec('realtime.json');
  const governance = readSpec('governance.json');

  // Session, revocation, error contracts
  assert.ok(auth.paths['/api/v1/auth/me'].get.operationId);
  assert.ok(auth.paths['/api/v1/auth/session/revoke'].post.operationId);
  assert.ok(auth.paths['/api/v1/auth/session/revoke-all'].post.operationId);
  assert.ok(auth.components.schemas.ProblemDetails);
  assert.ok(auth.components.schemas.SessionAccountResponse);
  assert.ok(auth.components.schemas.RevokeResponse);

  // Resume contract
  assert.ok(profile.paths['/api/v1/profile/onboarding/resume'].get.operationId);
  assert.ok(profile.components.schemas.OnboardingResumeResponse);

  // Messaging contract
  assert.ok(hiring.paths['/api/v1/hiring/messages'].get.operationId);
  assert.ok(hiring.paths['/api/v1/hiring/messages/send'].post.operationId);
  assert.ok(hiring.components.schemas.InquiryMessage);
  assert.ok(hiring.paths['/api/v1/hiring/messages/send'].post.responses['409']);

  // Offers & Vault revocation contracts
  assert.ok(engagements.paths['/offers/detail'].get.operationId);
  assert.ok(engagements.paths['/offers/draft'].post.operationId);
  assert.ok(engagements.paths['/offers/accept'].post.operationId);
  assert.ok(engagements.paths['/members/revoke'].post.operationId);
  assert.ok(engagements.paths['/vault/sessions/revoke'].post.operationId);
  assert.ok(engagements.components.schemas.OfferDetailResponse);
  assert.ok(engagements.paths['/offers/accept'].post.responses['412']);

  // Realtime & Governance contracts
  assert.ok(realtime.paths['/api/v1/realtime/ticket'].post.operationId);
  assert.ok(realtime.paths['/api/v1/realtime/ticket'].post.responses['200']);
  assert.ok(governance.paths['/privacy/requests'].post.operationId);
  assert.ok(governance.paths['/privacy/requests'].post.responses['200']);

  // Old-client fixture compatibility check (matches actual backend handler payloads)
  const { createOnboardingWizard } = await import('../profile/onboarding.mjs');
  const wizard = createOnboardingWizard();
  wizard.saveStep({ accountId: 'acc-1', step: 'craft', data: { craftId: 'cinematographer' } });
  const liveResume = { ...wizard.resume({ accountId: 'acc-1' }), credit: null, reservedHandle: 'demo_user' };

  const fixtures = {
    sessionMe: {
      accountId: '00000000-0000-4000-8000-000000000001',
      status: 'READY',
      stage: 'READY',
      currentSessionId: 'sess-1',
      sessions: [
        { sessionId: 'sess-1', deviceId: 'dev-1', createdAt: 1735689600000, expiresAt: 1735693200000, isCurrent: true },
      ],
    },
    onboardingResume: liveResume,
    inquiryMessage: {
      id: '11111111-1111-4111-8111-111111111111',
      applicationId: '22222222-2222-4222-8222-222222222222',
      senderId: '33333333-3333-4333-8333-333333333333',
      body: 'Hello from legacy client',
      createdAt: 1735689600000,
    },
    offerDetail: { offer: { id: '44444444-4444-4444-8444-444444444444', status: 'ISSUED', version: 2 } },
    problem: {
      type: 'https://manfund.invalid/errors/conflict',
      title: 'Conflict',
      status: 409,
      code: 'MESSAGE_REQUEST_CONFLICT',
      traceId: 'trace-123',
    },
    revoke: { revoked: true },
  };

  function validateRequired(schema, payload, label) {
    for (const key of schema.required || []) {
      assert.ok(key in payload, `${label} missing required field: ${key}`);
    }
  }
  validateRequired(auth.components.schemas.SessionAccountResponse, fixtures.sessionMe, 'sessionMe');
  validateRequired(auth.components.schemas.SessionAccountResponse.properties.sessions.items, fixtures.sessionMe.sessions[0], 'sessionMe.sessions[0]');
  validateRequired(profile.components.schemas.OnboardingResumeResponse, fixtures.onboardingResume, 'onboardingResume');
  validateRequired(hiring.components.schemas.InquiryMessage, fixtures.inquiryMessage, 'inquiryMessage');
  validateRequired(engagements.components.schemas.OfferDetailResponse, fixtures.offerDetail, 'offerDetail');
  validateRequired(engagements.components.schemas.OfferDetailResponse.properties.offer, fixtures.offerDetail.offer, 'offerDetail.offer');
  validateRequired(auth.components.schemas.ProblemDetails, fixtures.problem, 'problem');
  validateRequired(auth.components.schemas.RevokeResponse, fixtures.revoke, 'revoke');
  // Verify /offers/detail documents the real ?id= query param (not ?offerId=)
  const detailParams = engagements.paths['/offers/detail'].get.parameters || [];
  assert.ok(detailParams.some((p) => p.name === 'id' && p.in === 'query' && p.required === true));
});

test('R07: runtime contract shapes cover verification, consent, messages, offers, and documents (prodops autosave)', () => {
  const auth = readSpec('auth.json');
  const hiring = readSpec('hiring.json');
  const engagements = readSpec('engagements.json');
  const prodops = readSpec('prodops.json');

  // Verification & consent endpoints exist with responses
  for (const p of ['/api/v1/auth/email/change', '/api/v1/auth/email/verify', '/api/v1/auth/otp/issue', '/api/v1/auth/otp/verify', '/api/v1/auth/consent']) {
    const op = auth.paths[p]?.post;
    assert.ok(op && op.responses && Object.keys(op.responses).length > 0, `missing auth verification/consent contract: ${p}`);
  }
  // Messages endpoints
  assert.ok(hiring.paths['/api/v1/hiring/messages']?.get?.responses?.['200']);
  assert.ok(hiring.paths['/api/v1/hiring/messages/send']?.post?.responses?.['409']);
  // Offers endpoints
  assert.ok(engagements.paths['/offers/detail']?.get?.responses?.['200']);
  assert.ok(engagements.paths['/offers/draft']?.post?.responses?.['201'] || engagements.paths['/offers/draft']?.post?.responses?.['200']);
  // Documents & versioned autosave contract (R05/R07)
  assert.ok(prodops.paths['/api/v1/prodops/autosave']?.get?.operationId === 'prodopsGetAutosave');
  assert.ok(prodops.paths['/api/v1/prodops/autosave']?.post?.operationId === 'prodopsSaveAutosave');
  assert.ok(prodops.paths['/api/v1/prodops/autosave']?.post?.responses?.['409']);
  assert.ok(prodops.components.schemas.AutosaveDraft);
  assert.ok(prodops.components.schemas.AutosaveConflict);
  assert.ok(prodops.paths['/api/v1/prodops/doc-approvals']?.get?.operationId === 'prodopsListDocApprovals');
  assert.ok(prodops.paths['/api/v1/prodops/doc-approvals/decide']?.post?.operationId === 'prodopsDecideDocApproval');
});
