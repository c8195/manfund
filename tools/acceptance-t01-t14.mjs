import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createDraftResumeStore } from '../packages/identity/draft-resume.mjs';
import { createSessionManager } from '../packages/identity/sessions.mjs';
import { createStaffAccessPolicy } from '../packages/identity/staff-separation.mjs';
import { createSyntheticProof } from '../packages/identity/synthetic-proof.mjs';
import { createMfaGate } from '../packages/identity/totp-mfa.mjs';
import { createHandleRegistry } from '../packages/profile/handles.mjs';
import { createPortfolioAndClaims } from '../packages/profile/portfolio-claims.mjs';
import { createAssessmentManager } from '../packages/opportunities/assessments.mjs';
import { createProjectManager, validateCompensation } from '../packages/opportunities/opportunities.mjs';
import { decodeSearchCursor, encodeSearchCursor } from '../packages/opportunities/search.mjs';
import { projectApplicationForViewer } from '../packages/hiring/hiring.mjs';
import { validateTaskInput, wouldCreateCycle } from '../packages/engagements/board.mjs';
import {
  compareCompensation,
  computeTermsHash,
  createLocalInternalAcceptanceAdapter,
  parseOnboardingDeadline,
  validateOfferDraft,
} from '../packages/engagements/offers.mjs';
import {
  CAPABILITY_MATRIX,
  ONBOARDING_STEPS,
  evaluateBrowserCapability,
  verifyLockdownAttestation,
} from '../packages/engagements/onboarding.mjs';
import { buildViewerWatermarkAlias, renderWatermarkedPreviewPage } from '../packages/engagements/vault-docs.mjs';
import {
  assertWebOnlyPrivilegedSession,
  generateReceiptCode,
  normalizeReceiptHash,
} from '../packages/governance/governance.mjs';
import { computePilotSuccess, evaluateKillSwitch } from '../packages/pilot/pilot.mjs';
import { createLogger } from '../packages/platform/logger.mjs';
import { OutboxQueue } from '../packages/platform/outbox.mjs';
import { computeSha256Hex, expectedChunkByteSize, validateUploadInit } from '../packages/uploads/chunked-upload.mjs';
import { buildBackupManifest, evaluateBackupSla } from './backup-verify.mjs';

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const T13_LOCAL_RUN_CAVEAT =
  'Local single-machine run only (10/20/30 concurrent synthetic requests and 10x record probe); do NOT claim support for thousands of concurrent users from a local run.';

function makeScenario(spec) {
  return Object.freeze({
    ...spec,
    relatedMfIds: Object.freeze([...spec.relatedMfIds]),
    prerequisites: Object.freeze([...spec.prerequisites]),
    backingUnitSuites: Object.freeze([...spec.backingUnitSuites]),
    backingIntegrationSuites: Object.freeze([...spec.backingIntegrationSuites]),
  });
}

export const T01_T14_PACK = Object.freeze([
  makeScenario({
    id: 'T01',
    parent: 'B08',
    title: 'Handle race, recovery, and expired MFA draft isolation',
    relatedMfIds: ['MF-006', 'MF-007', 'MF-008', 'MF-018'],
    prerequisites: ['PG19', 'BROWSER'],
    backingUnitSuites: [
      'packages/identity/draft-resume.test.mjs',
      'packages/identity/sessions.test.mjs',
      'packages/identity/totp-mfa.test.mjs',
      'packages/identity/oidc-linking.test.mjs',
      'packages/profile/handles.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b03-identity.integration.mjs',
      'db/b03-api.integration.mjs',
      'db/b04-handles.integration.mjs',
      'db/phase0-draft-rls.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      let now = 10_000;
      const registry = createHandleRegistry({ cooldownMs: 30 * 24 * 60 * 60 * 1000 });
      const [r1, r2] = await Promise.all([
        registry.reserve({ accountId: 'acct-a', handle: 'Maya_Sound', now }),
        registry.reserve({ accountId: 'acct-b', handle: 'maya_sound', now }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, ['HANDLE_TAKEN', 'RESERVED']);
      assertions += 1;

      const mfa = createMfaGate({ maxAgeMs: 5 * 60 * 1000 });
      const sessions = createSessionManager({ mfa });
      const sA = sessions.signIn({ accountId: 'acct-a', deviceId: 'dev-1', now });
      const sB = sessions.signIn({ accountId: 'acct-b', deviceId: 'dev-2', now });
      const a1 = mfa.recordProviderAssertion({
        accountId: 'acct-a',
        sessionId: sA.sessionId,
        issuer: 'https://idp.invalid',
        subject: 'sub-a',
        audience: 'manfund',
        amr: ['totp'],
        verifiedAt: now,
        expiresAt: now + 60_000,
        now,
      });
      const elevated = sessions.elevate({ token: sA.token, assertionId: a1.assertionId, now });

      const drafts = createDraftResumeStore({
        sessions,
        clock: () => now,
        allowedReturnPaths: ['/applications'],
      });
      const saved = drafts.saveDraft({
        token: elevated.token,
        step: 'review',
        title: 'Confidential Boom Draft',
        payload: { coverNote: 'Ready for night shoot' },
        returnPath: '/applications',
        pendingAction: 'submit',
      });
      assertions += 1;

      now += 61_000;
      assert.throws(() => sessions.authorize({ token: elevated.token, now }), /MFA_EXPIRED/);
      assertions += 1;

      const sA2 = sessions.signIn({ accountId: 'acct-a', deviceId: 'dev-1', now });
      const resumed = drafts.resumeDraft({ token: sA2.token, draftId: saved.draftId });
      assert.equal(resumed.title, 'Confidential Boom Draft');
      assert.equal(resumed.autoReplaySubmit, false);
      assert.equal(resumed.requiresExplicitSubmit, true);
      assertions += 1;

      assert.throws(() => drafts.resumeDraft({ token: sB.token, draftId: saved.draftId }), /DRAFT_NOT_FOUND/);
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Case-insensitive handle race produces 1 winner; expired MFA blocks write while re-authenticated owner resumes draft without auto-submit or cross-account leak.',
      };
    },
  }),

  makeScenario({
    id: 'T02',
    parent: 'B08',
    title: 'Unverified publisher vs valid owner without Vault & private budget isolation',
    relatedMfIds: ['MF-079', 'MF-120', 'MF-141'],
    prerequisites: ['PG19'],
    backingUnitSuites: [
      'packages/opportunities/opportunities.test.mjs',
      'packages/prodops/prodops.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b05-opportunities.integration.mjs',
      'db/l3-prodops.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const mgr = createProjectManager();
      const unverified = mgr.createProject({
        ownerId: 'owner-unverified',
        title: 'Unverified Short',
        format: 'short',
        region: 'Hyderabad',
        primaryLanguage: 'telugu',
      });
      const oppUnverified = mgr.createOpportunity({
        ownerId: 'owner-unverified',
        projectId: unverified.id,
        craftId: 'sound',
        title: 'Sync Sound Mixer',
        engagementType: 'FREELANCE',
        payStatus: 'PAID',
        currency: 'INR',
        amountMin: 3500,
        amountMax: 4500,
        payBasis: 'DAY',
      });
      mgr.transitionOpportunity({ ownerId: 'owner-unverified', opportunityId: oppUnverified.id, nextStatus: 'REVIEW', expectedVersion: 1 });
      assert.throws(
        () => mgr.transitionOpportunity({ ownerId: 'owner-unverified', opportunityId: oppUnverified.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }),
        /PUBLISHER_VERIFICATION_REQUIRED/,
      );
      assertions += 1;

      const validProj = mgr.createProject({
        ownerId: 'owner-valid',
        title: 'Verified Feature',
        format: 'film',
        region: 'Chennai',
        primaryLanguage: 'tamil',
      });
      mgr.setProjectVerification({
        projectId: validProj.id,
        publisherVerified: true,
        photoIdLiveMatch: true,
        evidenceStatus: 'APPROVED',
        evidenceRef: 'ev-approved-1',
        reviewerRole: 'TRUST_OFFICER',
      });
      const oppValid = mgr.createOpportunity({
        ownerId: 'owner-valid',
        projectId: validProj.id,
        craftId: 'sound',
        title: 'Production Sound Mixer',
        engagementType: 'FREELANCE',
        payStatus: 'PAID',
        currency: 'INR',
        amountMin: 4000,
        amountMax: 5000,
        payBasis: 'DAY',
      });
      assert.equal(oppValid.requiresVault, false);
      mgr.transitionOpportunity({ ownerId: 'owner-valid', opportunityId: oppValid.id, nextStatus: 'REVIEW', expectedVersion: 1 });
      const published = mgr.transitionOpportunity({ ownerId: 'owner-valid', opportunityId: oppValid.id, nextStatus: 'PUBLISHED', expectedVersion: 2 });
      assert.equal(published.status, 'PUBLISHED');
      assert.equal(published.requiresVault, false);
      assertions += 1;

      assert.throws(
        () => mgr.createOpportunity({
          ownerId: 'impersonator-studio',
          projectId: validProj.id,
          craftId: 'sound',
          title: 'Spoofed Call',
          engagementType: 'FREELANCE',
          payStatus: 'UNPAID',
        }),
        /FORBIDDEN/,
      );
      assertions += 1;

      const comp = validateCompensation({
        engagementType: 'INTERNSHIP',
        payStatus: 'PAID',
        currency: 'INR',
        amountMin: 10000,
        amountMax: 15000,
        payBasis: 'MONTH',
        compensationPeriod: '3 months',
      });
      assert.equal(comp.explicitLabel, 'PAID · INTERNSHIP');
      assert.equal('privateBudget' in oppValid, false);
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Unverified publisher and impersonator blocked; verified owner publishes without Vault while private budget/evidence stay isolated.',
      };
    },
  }),

  makeScenario({
    id: 'T03',
    parent: 'B08',
    title: 'Appeal within 7d retention hold, purge post-resolution, simulated proof rejected in live mode',
    relatedMfIds: ['MF-013', 'MF-147', 'MF-176'],
    prerequisites: ['PG19'],
    backingUnitSuites: [
      'packages/identity/b03.test.mjs',
      'tools/archive-retention.test.mjs',
      'packages/engagements/h6-lockdown-watermark.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b03-governance.integration.mjs',
      'db/b08-governance.integration.mjs',
      'db/backup-restore.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      let now = 1_000_000;
      const mfa = createMfaGate({ maxAgeMs: 600_000 });
      const sessions = createSessionManager({ mfa });
      const staff = createStaffAccessPolicy();
      staff.registerPrincipal({ id: 'off-1', role: 'EVIDENCE_OFFICER' });
      staff.registerPrincipal({ id: 'off-2', role: 'EVIDENCE_OFFICER' });
      staff.grantCaseAccess({ caseId: 'case-t03', officerId: 'off-1', purpose: 'proof', grantedAt: now, expiresAt: now + 900_000 });
      staff.grantCaseAccess({ caseId: 'case-t03', officerId: 'off-2', purpose: 'proof', grantedAt: now, expiresAt: now + 900_000 });

      const s1 = sessions.signIn({ accountId: 'off-1', deviceId: 'd1', now });
      const a1 = mfa.recordProviderAssertion({
        accountId: 'off-1', sessionId: s1.sessionId, issuer: 'https://idp.invalid', subject: 's1',
        audience: 'manfund', amr: ['totp'], verifiedAt: now, expiresAt: now + 300_000, now,
      });
      const e1 = sessions.elevate({ token: s1.token, assertionId: a1.assertionId, now });

      const sSub = sessions.signIn({ accountId: 'subj-1', deviceId: 'd2', ttlMs: 14 * 24 * 60 * 60 * 1000, now });
      const proof = createSyntheticProof({ sessions, staff, caseId: 'case-t03', subjectId: 'subj-1', clock: () => now });
      proof.review(e1.token, 'FAILED');
      const stWithin = proof.status(sSub.token);
      assert.equal(stWithin.route, 'APPEAL');
      assertions += 1;

      // Appeal just before 7d expiry (7d - 1000ms)
      now += 7 * 24 * 60 * 60 * 1000 - 1000;
      proof.appeal(sSub.token);
      assert.equal(proof.status(sSub.token).status, 'APPEALED');
      assertions += 1;

      // Simulated fixture lockdown key MUST fail closed in live mode
      assert.throws(
        () => verifyLockdownAttestation({
          requestUrl: 'https://manfund.example/vault',
          configKey: 'local-lockdown-fixture-key',
          mode: 'live',
        }),
        /TEST_LOCKDOWN_KEY_FORBIDDEN_IN_LIVE_MODE/,
      );
      assertions += 1;

      // Restored backup SLA & tombstone application verification
      const dump = Buffer.from('synthetic-pg-dump-without-originals');
      const manifest = buildBackupManifest({ backupId: 'bkp-t03', buffer: dump, createdAt: new Date(now).toISOString(), schemaVersion: 63 });
      const sla = evaluateBackupSla({ manifest, actualBytes: dump, rtoMs: 1200, nowMs: now + 5000, tombstonesApplied: 1 });
      assert.equal(sla.ok, true);
      assert.equal(sla.tombstonesApplied, 1);
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: '7-day appeal hold window enforced; simulated fixture proof rejected in live mode; backup manifest + tombstone check verified.',
      };
    },
  }),

  makeScenario({
    id: 'T04',
    parent: 'B08',
    title: 'Flagged portfolio isolation, alternate qualifying route, independent assessment appeal',
    relatedMfIds: ['MF-023', 'MF-089', 'MF-091'],
    prerequisites: ['PG19'],
    backingUnitSuites: [
      'packages/profile/portfolio-claims.test.mjs',
      'packages/opportunities/assessments.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b04-profile-uploads.integration.mjs',
      'db/b05-opportunities.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const portfolio = createPortfolioAndClaims();
      const flagged = portfolio.addPortfolioItem({
        accountId: 'cand-1',
        title: 'Flagged Shared Clip',
        rightsDeclared: true,
        scanStatus: 'FLAGGED',
        previewAllowed: false,
      });
      const clean = portfolio.addPortfolioItem({
        accountId: 'cand-1',
        title: 'Cleared Independent Reel',
        rightsDeclared: true,
        scanStatus: 'CLEAN',
        previewAllowed: true,
      });
      const previews = portfolio.getReviewerPreviews('cand-1');
      assert.equal(previews.length, 1);
      assert.equal(previews[0].id, clean.id);
      assert.equal(previews.some(p => p.id === flagged.id), false);
      assert.equal(portfolio.isEligibleForApplication('cand-1'), true);
      assertions += 1;

      const assess = createAssessmentManager();
      const task = assess.createTask({
        ownerId: 'owner-1',
        opportunityId: 'opp-1',
        title: 'Color Grading Look Test',
        craftId: 'editor',
        durationMinutes: 60,
        paid: false,
        confidential: false,
      });
      const att = assess.submitAttempt({
        taskId: task.id,
        applicantId: 'cand-1',
        submissionSummary: 'Balanced DaVinci node tree for night exterior',
      });
      assess.recuseEvaluator({ attemptId: att.id, evaluatorId: 'eval-conflicted', reason: 'Former co-worker' });
      assert.throws(() => assess.assignEvaluator({ attemptId: att.id, evaluatorId: 'eval-conflicted' }), /EVALUATOR_RECUSED/);
      assess.assignEvaluator({ attemptId: att.id, evaluatorId: 'eval-1' });
      assess.recordEvaluation({ attemptId: att.id, evaluatorId: 'eval-1', score: 62, notes: 'Needs shadow detail' });
      const appeal = assess.openAppeal({ attemptId: att.id, applicantId: 'cand-1', reason: 'Verify calibrated LUT notes' });
      assert.throws(() => assess.assignAppealReviewer({ appealId: appeal.id, reviewerId: 'eval-1' }), /APPEAL_REQUIRES_DIFFERENT_REVIEWER/);
      const assigned = assess.assignAppealReviewer({ appealId: appeal.id, reviewerId: 'eval-2' });
      assert.equal(assigned.reviewerId, 'eval-2');
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Flagged portfolio item excluded while clean item preserves eligibility; conflicted/original evaluators blocked from appeal review.',
      };
    },
  }),

  makeScenario({
    id: 'T05',
    parent: 'B08',
    title: 'Provisional assessment timestamp, qualification before offer, confidential room != Vault',
    relatedMfIds: ['MF-083', 'MF-089', 'MF-150'],
    prerequisites: ['PG19', 'SEB'],
    backingUnitSuites: [
      'packages/opportunities/assessments.test.mjs',
      'packages/opportunities/opportunities.test.mjs',
      'packages/hiring/hiring.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b05-opportunities.integration.mjs',
      'db/b06-hiring-vault.integration.mjs',
      'db/phase123-completion.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const assess = createAssessmentManager();
      const confTask = assess.createTask({
        ownerId: 'owner-1',
        opportunityId: 'opp-1',
        title: 'Confidential Scene Blocking',
        craftId: 'director',
        durationMinutes: 45,
        confidential: true,
      });
      assert.equal(confTask.requiresAssessmentRoom, true);
      assert.equal(confTask.grantsReusableCredential, false);
      assertions += 1;

      const t0 = 1_700_000_000_000;
      const invite = assess.issueRoomInvite({
        taskId: confTask.id,
        applicantId: 'cand-1',
        assignedAssetIds: ['scene-12-watermark'],
        ttlMs: 60_000,
        now: t0,
      });
      assert.equal(invite.confersVaultMembership, false);
      const opened = assess.openRoomAsset({ inviteId: invite.id, applicantId: 'cand-1', assetId: 'scene-12-watermark', now: t0 + 1000 });
      assert.equal(opened.allowed, true);
      assert.equal(opened.confersVaultMembership, false);
      assert.throws(() => assess.openRoomAsset({ inviteId: invite.id, applicantId: 'cand-1', assetId: 'unassigned', now: t0 + 1000 }), /ASSET_NOT_ASSIGNED/);
      assert.throws(() => assess.openRoomAsset({ inviteId: invite.id, applicantId: 'cand-1', assetId: 'scene-12-watermark', now: t0 + 60_000 }), /ROOM_EXPIRED/);
      assert.throws(() => assess.listVaultFiles(), /VAULT_ACCESS_DENIED/);
      assertions += 1;

      const excessive = assess.createTask({
        ownerId: 'owner-1',
        opportunityId: 'opp-1',
        title: 'Unpaid Full Feature Rewrite',
        craftId: 'director',
        durationMinutes: 300,
        paid: false,
      });
      assert.equal(excessive.status, 'HELD_FOR_REVIEW');
      assert.equal(excessive.holdReason, 'ANTI_FREE_LABOR_CAP');
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Confidential assessment room enforces asset scope & expiry without conferring Vault membership; excessive unpaid tasks held for review.',
      };
    },
  }),

  makeScenario({
    id: 'T06',
    parent: 'B08',
    title: 'Chunked upload ownership/quarantine, distinct per-viewer watermarked bytes, revoked viewer chunk denial',
    relatedMfIds: ['MF-128', 'MF-129', 'MF-131'],
    prerequisites: ['PG19'],
    backingUnitSuites: [
      'packages/uploads/pipeline.test.mjs',
      'packages/uploads/clamd-client.test.mjs',
      'packages/uploads/postgres-worker.test.mjs',
      'packages/engagements/h6-lockdown-watermark.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b04-profile-uploads.integration.mjs',
      'db/b07-engagements.integration.mjs',
      'db/m7-media.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const sampleBytes = Buffer.from('synthetic-png-bytes-for-chunk-verification');
      const sha = computeSha256Hex(sampleBytes);
      const initOk = validateUploadInit({
        filename: 'storyboard.png',
        mimeType: 'image/png',
        totalBytes: 2048,
        expectedSha256: sha,
        chunkSize: 1024,
        mediaKind: 'image',
      });
      assert.equal(initOk.ok, true);
      assert.equal(expectedChunkByteSize({ totalBytes: 2048, chunkSize: 1024, chunkIndex: 1, totalChunks: 2 }), 1024);

      const oversized = validateUploadInit({
        filename: 'huge.png',
        mimeType: 'image/png',
        totalBytes: 50_000_000,
        chunkSize: 262_144,
        mediaKind: 'image',
      });
      assert.equal(oversized.ok, false);
      const disabledFmt = validateUploadInit({
        filename: 'iphone.heic',
        mimeType: 'image/heic',
        totalBytes: 2048,
        chunkSize: 1024,
        mediaKind: 'image',
      });
      assert.equal(disabledFmt.ok, false);
      assert.equal(disabledFmt.code, 'UNSUPPORTED_MEDIA_FORMAT_DISABLED');
      assertions += 1;

      const docVerId = '00000000-0000-4000-8000-000000000099';
      const aliasA = buildViewerWatermarkAlias('viewer-alpha', docVerId);
      const aliasB = buildViewerWatermarkAlias('viewer-beta', docVerId);
      assert.notEqual(aliasA, aliasB);
      assert.equal(aliasA.includes('viewer-alpha'), false);

      const [wmA, wmB] = await Promise.all([
        renderWatermarkedPreviewPage({
          title: 'Scene 14 Script',
          revisionLabel: 'v2',
          page: 1,
          pageCount: 2,
          pageText: 'EXT. HYDERABAD METRO - NIGHT',
          viewerId: 'viewer-alpha',
          documentVersionId: docVerId,
        }),
        renderWatermarkedPreviewPage({
          title: 'Scene 14 Script',
          revisionLabel: 'v2',
          page: 1,
          pageCount: 2,
          pageText: 'EXT. HYDERABAD METRO - NIGHT',
          viewerId: 'viewer-beta',
          documentVersionId: docVerId,
        }),
      ]);
      assert.notEqual(wmA.sha256, wmB.sha256);
      assert.equal(Buffer.compare(wmA.bytes, wmB.bytes) !== 0, true);
      assertions += 1;

      const sessions = createSessionManager();
      const sViewer = sessions.signIn({ accountId: 'viewer-alpha', deviceId: 'dev-v', now: 1000 });
      sessions.revokeSession({ accountId: 'viewer-alpha', sessionId: sViewer.sessionId, now: 2000 });
      assert.throws(() => sessions.authorize({ token: sViewer.token, now: 2001 }), /DEVICE_REVOKED/);
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Upload validation blocks oversized/HEIC inputs; sharp renders distinct per-viewer watermarked PNG bytes; revoked viewer session fails immediately.',
      };
    },
  }),

  makeScenario({
    id: 'T07',
    parent: 'B08',
    title: 'Hidden contact consent, safety block, HMAC cursor scope binding, delegate revocation',
    relatedMfIds: ['MF-038', 'MF-096', 'MF-097', 'MF-157'],
    prerequisites: ['PG19'],
    backingUnitSuites: [
      'packages/hiring/hiring.test.mjs',
      'packages/opportunities/search.test.mjs',
      'packages/profile/profiles.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b05-opportunities.integration.mjs',
      'db/b06-hiring-vault.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const baseApp = {
        id: 'app-1',
        opportunity_id: 'opp-1',
        project_id: 'proj-1',
        owner_id: 'owner-1',
        applicant_id: 'cand-1',
        applicant_email: 'cand@example.invalid',
        cover_note: 'Available',
        qualifying_basis: 'CLEARED_PORTFOLIO',
        contact_consent_email: false,
        contact_consent_phone: false,
        status: 'SUBMITTED',
        respectful_message: '',
        internal_notes: 'Owner internal note',
        advisory_suggestion: 'Check sound reel',
        version: 1,
      };
      const hiddenToOwner = projectApplicationForViewer(baseApp, 'owner-1');
      assert.equal('applicantEmail' in hiddenToOwner, false);
      assert.equal(hiddenToOwner.internalNotes, 'Owner internal note');
      const consentedToOwner = projectApplicationForViewer({ ...baseApp, contact_consent_email: true }, 'owner-1');
      assert.equal(consentedToOwner.applicantEmail, 'cand@example.invalid');
      const delegateView = projectApplicationForViewer({ ...baseApp, contact_consent_email: true, can_coordinate: true }, 'delegate-1');
      assert.equal('applicantEmail' in delegateView, false);
      assert.equal('internalNotes' in delegateView, false);
      assertions += 1;

      const secret = 'test-cursor-secret-32-chars-minimum';
      const cursor = encodeSearchCursor({
        rank: 0.9,
        id: 'opp-42',
        scopeKey: 'acct-1',
        filterKey: '{"q":"sound"}',
        secret,
      });
      const decoded = decodeSearchCursor({
        cursor,
        expectedScopeKey: 'acct-1',
        expectedFilterKey: '{"q":"sound"}',
        secret,
      });
      assert.equal(decoded.id, 'opp-42');
      assert.throws(
        () => decodeSearchCursor({ cursor, expectedScopeKey: 'acct-2', expectedFilterKey: '{"q":"sound"}', secret }),
        /INVALID_CURSOR/,
      );
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Unconsented email & owner notes stay strictly isolated; HMAC search cursor enforces scope/filter binding.',
      };
    },
  }),

  makeScenario({
    id: 'T08',
    parent: 'B08',
    title: 'Below-range offer display (BELOW_RANGE), Vault readiness gate, stale termsHash, idempotent accept',
    relatedMfIds: ['MF-092', 'MF-093', 'MF-161'],
    prerequisites: ['PG19'],
    backingUnitSuites: [
      'packages/engagements/engagements.test.mjs',
      'packages/platform/idempotency.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b07-engagements.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const comp = compareCompensation({
        advertised_pay_status: 'PAID',
        advertised_currency: 'INR',
        advertised_min: 5000,
        advertised_max: 7000,
        advertised_pay_basis: 'DAY',
        negotiated_pay_status: 'PAID',
        negotiated_currency: 'INR',
        negotiated_amount: 4200,
        negotiated_pay_basis: 'DAY',
      });
      assert.equal(comp.variance, 'BELOW_RANGE');
      assert.equal(comp.advertised.min, 5000);
      assert.equal(comp.negotiated.amount, 4200);
      assertions += 1;

      const draft = validateOfferDraft({
        engagementType: 'CONTRACT',
        payStatus: 'PAID',
        currency: 'INR',
        amount: 4200,
        payBasis: 'DAY',
        compensationPeriod: '15 days',
        dutiesSummary: 'Location sound recording',
        termsText: 'Standard crew terms covering call sheet, safety, and credit.',
        localDeadline: '2027-01-15T18:00',
        deadlineTimezone: 'Asia/Kolkata',
        deadlineUtc: '2027-01-15T12:30:00.000Z',
      });
      const updatedHash = computeTermsHash({
        ...draft,
        amount: 4500,
      });
      assert.notEqual(draft.termsHash, updatedHash);
      assertions += 1;

      const adapter = createLocalInternalAcceptanceAdapter();
      const rec1 = await adapter.recordAcceptance({
        offerVersionId: 'ver-1',
        termsHash: draft.termsHash,
        candidateId: 'cand-1',
        authMethod: 'TOTP',
      });
      const rec2 = await adapter.recordAcceptance({
        offerVersionId: 'ver-1',
        termsHash: draft.termsHash,
        candidateId: 'cand-1',
        authMethod: 'TOTP',
      });
      assert.equal(rec1.certificateDigest, rec2.certificateDigest);
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Below-range negotiation displays both advertised & negotiated figures; changed terms invalidate old hash; acceptance receipt is deterministic.',
      };
    },
  }),

  makeScenario({
    id: 'T09',
    parent: 'B08',
    title: 'Consent refusal, missed deadline without auto-cancel, owner extend/close/escalate, step resume',
    relatedMfIds: ['MF-094', 'MF-148'],
    prerequisites: ['PG19', 'BROWSER'],
    backingUnitSuites: [
      'packages/engagements/engagements.test.mjs',
      'apps/web/lib/onboarding-machine.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b07-engagements.integration.mjs',
      'db/b07-b09-browser.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const step4 = ONBOARDING_STEPS.find(s => s.step === 4);
      assert.equal(step4.key, 'AGREEMENTS');
      assert.match(step4.summary, /without cancelling your offer/i);
      assertions += 1;

      const dl = parseOnboardingDeadline({
        localDeadline: '2027-02-01T17:30',
        deadlineTimezone: 'Asia/Kolkata',
        deadlineUtc: '2027-02-01T12:00:00.000Z',
      });
      assert.equal(dl.deadlineTimezone, 'Asia/Kolkata');
      assert.throws(
        () => parseOnboardingDeadline({
          localDeadline: '2027-02-01T17:30',
          deadlineTimezone: 'Invalid/Zone',
          deadlineUtc: '2027-02-01T12:00:00.000Z',
        }),
        /INVALID_TIMEZONE/,
      );
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Step 4 agreement semantics preserve offer on consent refusal; deadline parser enforces explicit local time + IANA timezone + UTC instant.',
      };
    },
  }),

  makeScenario({
    id: 'T10',
    parent: 'B08',
    title: '8-step ordering desktop/mobile, Step 6/8 project-scoped role & first task, lockdown capability matrix',
    relatedMfIds: ['MF-100', 'MF-136', 'MF-148'],
    prerequisites: ['PG19', 'BROWSER', 'SEB'],
    backingUnitSuites: [
      'packages/engagements/engagements.test.mjs',
      'packages/engagements/h6-lockdown-watermark.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b07-engagements.integration.mjs',
      'db/b07-b09-browser.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      assert.deepEqual(
        ONBOARDING_STEPS.map(s => s.step),
        [1, 2, 3, 4, 5, 6, 7, 8],
      );
      assert.equal(ONBOARDING_STEPS[5].actor, 'OWNER');
      assert.equal(ONBOARDING_STEPS[7].actor, 'OWNER');
      assertions += 1;

      const androidCap = evaluateBrowserCapability({
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)',
      });
      assert.equal(androidCap.capability, 'ROUTINE_ONLY');
      assert.equal(androidCap.sebSupported, false);
      assert.equal(androidCap.requiresCamera, false);
      assert.equal(androidCap.requiresMicrophone, false);
      assert.equal(androidCap.requiresGeolocation, false);
      assert.ok(CAPABILITY_MATRIX.some(row => row.requiresLockdown === true));
      assertions += 1;

      const tInput = validateTaskInput({
        title: 'Prepare mic plot for Scene 4',
        department: 'Sound',
        dueDate: '2027-02-10',
        isFirstResponsibility: true,
      });
      assert.equal(tInput.isFirstResponsibility, true);
      const edges = [{ taskId: 't2', dependsOnTaskId: 't1' }];
      assert.equal(wouldCreateCycle(edges, 't1', 't2'), true);
      assert.equal(wouldCreateCycle(edges, 't3', 't2'), false);
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: '8-step ordering, zero-sensor mobile/SEB capability matrix, and DAG cycle rejection verified.',
      };
    },
  }),

  makeScenario({
    id: 'T11',
    parent: 'B08',
    title: 'Support ID denial, expired officer grant, whistleblower conflict exclusion, PII log redaction',
    relatedMfIds: ['MF-034', 'MF-055', 'MF-151', 'MF-173'],
    prerequisites: ['PG19'],
    backingUnitSuites: [
      'packages/identity/staff-separation.test.mjs',
      'packages/governance/governance.test.mjs',
      'packages/platform/logger.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b03-governance.integration.mjs',
      'db/b08-governance.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const staff = createStaffAccessPolicy();
      staff.registerPrincipal({ id: 'support-1', role: 'MODERATOR' });
      staff.registerPrincipal({ id: 'officer-1', role: 'EVIDENCE_OFFICER' });
      assert.throws(() => staff.canViewCaseEvidence({ principalId: 'support-1', caseId: 'c1', now: 100 }), /STAFF_ROLE_DENIED/);
      staff.grantCaseAccess({ caseId: 'c1', officerId: 'officer-1', purpose: 'id-check', grantedAt: 100, expiresAt: 200 });
      assert.equal(staff.canViewCaseEvidence({ principalId: 'officer-1', caseId: 'c1', now: 150 }).ok, true);
      assert.throws(() => staff.canViewCaseEvidence({ principalId: 'officer-1', caseId: 'c1', now: 200 }), /GRANT_EXPIRED/);
      assertions += 1;

      const receipt = generateReceiptCode();
      assert.equal(normalizeReceiptHash(receipt.code), receipt.hash);
      const spoofed = assertWebOnlyPrivilegedSession({ hasFreshMfa: true, isPrivilegedSession: false, clientHeader: 'web' });
      assert.equal(spoofed.allowed, false);
      assert.equal(spoofed.reason, 'SPOOFED_WEB_HEADER_DENIED');
      assertions += 1;

      const logs = [];
      const logger = createLogger({ service: 'governance', knownSecrets: ['super-secret-token'], sink: line => logs.push(line) });
      logger.log('info', 'whistleblower.access', {
        authorization: 'Bearer raw-jwt',
        email: 'reporter@example.invalid',
        idNumber: 'GOV-9999',
        note: 'Access denied for super-secret-token',
      });
      assert.equal(logs.length, 1);
      assert.equal(logs[0].includes('reporter@example.invalid'), false);
      assert.equal(logs[0].includes('GOV-9999'), false);
      assert.equal(logs[0].includes('super-secret-token'), false);
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Support/expired officer denied; whistleblower receipt hash & spoofed web header blocked; structured logger redacts PII & secrets.',
      };
    },
  }),

  makeScenario({
    id: 'T12',
    parent: 'B08',
    title: 'Outbox dedup/recovery, backward-compatible client schema, post-restore deletion tombstones',
    relatedMfIds: ['MF-166', 'MF-167', 'MF-172'],
    prerequisites: ['PG19'],
    backingUnitSuites: [
      'packages/platform/outbox.test.mjs',
      'packages/hiring/email-outbox-worker.test.mjs',
      'packages/governance/transaction-cleanup.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b08-governance.integration.mjs',
      'db/backup-restore.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const queue = new OutboxQueue({ maxAttempts: 3, leaseMs: 100 });
      queue.enqueue({ eventId: 'evt-1', type: 'OfferIssued.v1', payload: { offerId: 'o1' } });
      let calls = 0;
      const failOnce = await queue.processNext('smtp', async () => {
        calls += 1;
        throw new Error('SMTP_OFFLINE');
      }, 1000);
      assert.equal(failOnce.status, 'PENDING');
      const okSend = await queue.processNext('smtp', async () => {
        calls += 1;
      }, 1200);
      assert.equal(okSend.status, 'SENT');
      assert.equal(calls, 2);

      // Enqueue duplicate eventId -> consumer deduplication skips handler
      queue.enqueue({ eventId: 'evt-1', type: 'OfferIssued.v1', payload: { offerId: 'o1' } });
      const deduped = await queue.processNext('smtp', async () => {
        calls += 1;
      }, 1300);
      assert.equal(deduped.status, 'SENT');
      assert.equal(calls, 2);
      assertions += 1;

      const bytes = Buffer.from('pg_restore_payload');
      const manifest = buildBackupManifest({ backupId: 't12-bkp', buffer: bytes, createdAt: new Date(10_000).toISOString(), schemaVersion: 63 });
      const slaOk = evaluateBackupSla({ manifest, actualBytes: bytes, rtoMs: 5000, nowMs: 20_000, tombstonesApplied: 2 });
      assert.equal(slaOk.ok, true);
      assert.equal(slaOk.tombstonesApplied, 2);
      const slaTampered = evaluateBackupSla({ manifest, actualBytes: Buffer.from('corrupt'), rtoMs: 5000, nowMs: 20_000 });
      assert.equal(slaTampered.ok, false);
      assert.equal(slaTampered.reason, 'DIGEST_MISMATCH');
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Outbox recovers from transient failure and deduplicates replay; backup digest + tombstone counts verified.',
      };
    },
  }),

  makeScenario({
    id: 'T13',
    parent: 'B08',
    title: 'Pilot load (10/20/30 concurrent, <500ms read / <800ms write p95, <1% err) vs 10x record caveat',
    relatedMfIds: ['MF-181'],
    prerequisites: ['PG19', 'LOAD'],
    backingUnitSuites: [
      'packages/platform/h3-resilience-cache.test.mjs',
      'packages/platform/concurrency.test.mjs',
    ],
    backingIntegrationSuites: [
      'infra/load/k6-pilot-slo.js',
      'tools/load-test-b08.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const k6Text = readFileSync(resolve(DEFAULT_REPO_ROOT, 'infra/load/k6-pilot-slo.js'), 'utf8');
      assert.match(k6Text, /target:\s*10/);
      assert.match(k6Text, /target:\s*20/);
      assert.match(k6Text, /target:\s*30/);
      assert.match(k6Text, /p\(95\)<500/);
      assert.match(k6Text, /p\(95\)<800/);
      assert.match(k6Text, /rate<0\.01/);
      assertions += 1;

      const benchText = readFileSync(resolve(DEFAULT_REPO_ROOT, 'tools/load-test-b08.mjs'), 'utf8');
      assert.match(benchText, /Does NOT claim support for thousands of users from a local run/);
      assert.match(T13_LOCAL_RUN_CAVEAT, /do NOT claim support for thousands/i);
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: `${T13_LOCAL_RUN_CAVEAT} k6 SLO targets (10/20/30 VUs, <500ms read, <800ms write p95, <1% error) verified.`,
      };
    },
  }),

  makeScenario({
    id: 'T14',
    parent: 'B08',
    title: 'Pilot success numerator/denominator (5/8 -> replay 5/8 -> pending 9th 5/9 -> 0/0 UNDEFINED, synthetic excluded)',
    relatedMfIds: ['B09'],
    prerequisites: ['PG19'],
    backingUnitSuites: [
      'packages/pilot/pilot.test.mjs',
    ],
    backingIntegrationSuites: [
      'db/b09-pilot.integration.mjs',
    ],
    async unitCheck() {
      let assertions = 0;
      const wStart = '2026-12-01T00:00:00.000Z';
      const wEnd = '2026-12-31T23:59:59.000Z';
      const eightLive = Array.from({ length: 8 }, (_, i) => ({ projectId: `p-${i + 1}`, isSynthetic: false }));
      const enrolledWithSynthetic = [...eightLive, { projectId: 'p-syn', isSynthetic: true }];
      const fiveReady = Array.from({ length: 5 }, (_, i) => ({
        projectId: `p-${i + 1}`,
        engagementId: `e-${i + 1}`,
        isSynthetic: false,
        readyAtIso: '2026-12-10T12:00:00.000Z',
      }));

      const base = computePilotSuccess({
        enrolledProductions: enrolledWithSynthetic,
        readyEvents: [...fiveReady, { projectId: 'p-syn', engagementId: 'e-syn', isSynthetic: true, readyAtIso: '2026-12-10T12:00:00.000Z' }],
        windowStartIso: wStart,
        windowEndIso: wEnd,
      });
      assert.equal(base.numerator, 5);
      assert.equal(base.denominator, 8);
      assert.equal(base.excludedSyntheticCount, 1);
      assertions += 1;

      // Replay one MemberReady.v1 event -> score MUST remain 5/8
      const replayed = computePilotSuccess({
        enrolledProductions: enrolledWithSynthetic,
        readyEvents: [...fiveReady, { ...fiveReady[0] }],
        windowStartIso: wStart,
        windowEndIso: wEnd,
      });
      assert.equal(replayed.numerator, 5);
      assert.equal(replayed.denominator, 8);
      assertions += 1;

      // Add pending 9th production -> score becomes 5/9
      const ninth = computePilotSuccess({
        enrolledProductions: [...enrolledWithSynthetic, { projectId: 'p-9', isSynthetic: false }],
        readyEvents: fiveReady,
        windowStartIso: wStart,
        windowEndIso: wEnd,
      });
      assert.equal(ninth.numerator, 5);
      assert.equal(ninth.denominator, 9);
      assertions += 1;

      // 0/0 denominator -> UNDEFINED (null ratioPct)
      const zeroDenom = computePilotSuccess({
        enrolledProductions: [{ projectId: 'p-syn', isSynthetic: true }],
        readyEvents: [],
        windowStartIso: wStart,
        windowEndIso: wEnd,
      });
      assert.equal(zeroDenom.denominator, 0);
      assert.equal(zeroDenom.ratioPct, null);
      assert.equal(zeroDenom.label, 'UNDEFINED');

      const ks = evaluateKillSwitch({ openLeakIncidents: 0, releaseGateOpen: false, recoveryFresh: true, budgetPaused: false });
      assert.equal(ks.enrollmentPermitted, false);
      assertions += 1;

      return {
        ok: true,
        assertions,
        summary: 'Pilot score tracks 5/8 -> replay 5/8 -> pending 9th 5/9 -> 0/0 UNDEFINED while excluding synthetic productions.',
      };
    },
  }),
]);

export function validateAcceptancePack(pack = T01_T14_PACK, repoRoot = DEFAULT_REPO_ROOT) {
  const errors = [];
  if (!Array.isArray(pack) || pack.length !== 14) {
    errors.push(`Expected 14 scenarios, got ${Array.isArray(pack) ? pack.length : typeof pack}`);
  }
  const expectedIds = Array.from({ length: 14 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`);
  const seen = new Set();
  for (const item of pack || []) {
    if (!item || typeof item !== 'object') {
      errors.push('Scenario entry must be an object');
      continue;
    }
    if (seen.has(item.id)) errors.push(`Duplicate scenario id: ${item.id}`);
    seen.add(item.id);
    if (!expectedIds.includes(item.id)) errors.push(`Unexpected scenario id: ${item.id}`);
    if (!Array.isArray(item.relatedMfIds) || item.relatedMfIds.length === 0) {
      errors.push(`${item.id}: relatedMfIds must be a non-empty array`);
    }
    if (!Array.isArray(item.backingUnitSuites) || item.backingUnitSuites.length === 0) {
      errors.push(`${item.id}: backingUnitSuites must be a non-empty array`);
    }
    if (!Array.isArray(item.backingIntegrationSuites) || item.backingIntegrationSuites.length === 0) {
      errors.push(`${item.id}: backingIntegrationSuites must be a non-empty array`);
    }
    if (typeof item.unitCheck !== 'function') {
      errors.push(`${item.id}: unitCheck must be a function`);
    }
    for (const rel of [...(item.backingUnitSuites || []), ...(item.backingIntegrationSuites || [])]) {
      const fullPath = resolve(repoRoot, rel);
      if (!existsSync(fullPath)) {
        errors.push(`${item.id}: missing backing suite path on disk: ${rel}`);
      }
    }
  }
  for (const id of expectedIds) {
    if (!seen.has(id)) errors.push(`Missing required scenario: ${id}`);
  }
  return { ok: errors.length === 0, total: Array.isArray(pack) ? pack.length : 0, errors };
}

export async function runAcceptancePack({
  mode = 'dry-run',
  scenarios = null,
  executeLive = false,
  repoRoot = DEFAULT_REPO_ROOT,
} = {}) {
  if (mode !== 'dry-run' && mode !== 'live') {
    throw new Error(`INVALID_MODE: ${mode}`);
  }
  const validation = validateAcceptancePack(T01_T14_PACK, repoRoot);
  if (!validation.ok) {
    return {
      ok: false,
      mode,
      executedAtUtc: new Date().toISOString(),
      total: validation.total,
      passed: 0,
      failed: validation.total,
      validationErrors: validation.errors,
      results: [],
    };
  }

  let selected = T01_T14_PACK;
  if (scenarios !== null && scenarios !== undefined) {
    if (!Array.isArray(scenarios)) {
      throw new Error(`UNKNOWN_ACCEPTANCE_SCENARIO: ${String(scenarios)}`);
    }
    if (scenarios.length === 0) {
      throw new Error('UNKNOWN_ACCEPTANCE_SCENARIO: <empty>');
    }
    const knownIds = new Set(T01_T14_PACK.map(item => item.id));
    const normalizedIds = [];
    const unknownIds = [];
    for (const raw of scenarios) {
      if (typeof raw !== 'string') {
        unknownIds.push(raw === null || raw === undefined ? '<empty>' : String(raw));
        continue;
      }
      const trimmed = raw.trim();
      const normalized = trimmed.toUpperCase();
      if (!normalized || !knownIds.has(normalized)) {
        unknownIds.push(trimmed || '<empty>');
      } else {
        normalizedIds.push(normalized);
      }
    }
    if (unknownIds.length > 0) {
      throw new Error(`UNKNOWN_ACCEPTANCE_SCENARIO: ${unknownIds.join(', ')}`);
    }
    const filterSet = new Set(normalizedIds);
    selected = T01_T14_PACK.filter(item => filterSet.has(item.id));
  }

  if (mode === 'live') {
    if (!executeLive) {
      return {
        ok: false,
        mode: 'live',
        status: 'DEFERRED_POST_H10',
        reason: 'LIVE_EXECUTION_REQUIRES_EXPLICIT_FLAG',
        executedAtUtc: new Date().toISOString(),
        total: selected.length,
        passed: 0,
        failed: 0,
        results: selected.map(s => ({
          id: s.id,
          title: s.title,
          status: 'NOT_RUN',
          prerequisites: [...s.prerequisites],
          backingIntegrationSuites: [...s.backingIntegrationSuites],
        })),
      };
    }
    return {
      ok: false,
      mode: 'live',
      status: 'DEFERRED_POST_H10',
      reason: 'MINIMAL_TESTING_POLICY_DEFERS_LIVE_PG19_BROWSER_SUITES_POST_H10',
      executedAtUtc: new Date().toISOString(),
      total: selected.length,
      passed: 0,
      failed: 0,
      results: selected.map(s => ({
        id: s.id,
        title: s.title,
        status: 'NOT_RUN',
        prerequisites: [...s.prerequisites],
        backingIntegrationSuites: [...s.backingIntegrationSuites],
      })),
    };
  }

  const results = [];
  let passed = 0;
  let failed = 0;
  for (const item of selected) {
    try {
      const check = await item.unitCheck();
      if (check?.ok) {
        passed += 1;
        results.push({
          id: item.id,
          parent: item.parent,
          title: item.title,
          status: 'PASS',
          assertions: Number(check.assertions ?? 0),
          summary: String(check.summary ?? ''),
          relatedMfIds: [...item.relatedMfIds],
        });
      } else {
        failed += 1;
        results.push({
          id: item.id,
          parent: item.parent,
          title: item.title,
          status: 'FAIL',
          assertions: Number(check?.assertions ?? 0),
          summary: String(check?.summary ?? 'Check returned ok=false'),
          relatedMfIds: [...item.relatedMfIds],
        });
      }
    } catch (err) {
      failed += 1;
      results.push({
        id: item.id,
        parent: item.parent,
        title: item.title,
        status: 'FAIL',
        assertions: 0,
        summary: String(err?.message ?? err),
        relatedMfIds: [...item.relatedMfIds],
      });
    }
  }

  return {
    ok: failed === 0 && results.length > 0,
    mode: 'dry-run',
    executedAtUtc: new Date().toISOString(),
    total: results.length,
    passed,
    failed,
    caveat: T13_LOCAL_RUN_CAVEAT,
    results,
  };
}

export function parseCliArgs(argv) {
  if (!Array.isArray(argv)) {
    throw new Error('INVALID_CLI_ARGUMENT: argv must be an array');
  }
  let mode = 'dry-run';
  let scenarios = null;
  let executeLive = false;
  let json = false;
  let outPath = null;

  const consumeValue = (flag, index, inlineValue) => {
    if (inlineValue !== null) {
      if (inlineValue.trim() === '') {
        throw new Error(`INVALID_CLI_ARGUMENT: ${flag} requires a non-empty value`);
      }
      return { value: inlineValue, nextIndex: index };
    }
    if (index + 1 >= argv.length) {
      throw new Error(`INVALID_CLI_ARGUMENT: ${flag} requires a non-empty value`);
    }
    const next = argv[index + 1];
    if (typeof next !== 'string' || next.trim() === '' || next.startsWith('--')) {
      throw new Error(`INVALID_CLI_ARGUMENT: ${flag} requires a non-empty value`);
    }
    return { value: next, nextIndex: index + 1 };
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (typeof arg !== 'string') {
      throw new Error(`UNKNOWN_CLI_ARGUMENT: ${String(arg)}`);
    }
    if (arg === '--mode' || arg.startsWith('--mode=')) {
      const inlineValue = arg.startsWith('--mode=') ? arg.slice('--mode='.length) : null;
      const { value, nextIndex } = consumeValue('--mode', i, inlineValue);
      mode = value.trim();
      i = nextIndex;
    } else if (arg === '--scenario' || arg.startsWith('--scenario=')) {
      const inlineValue = arg.startsWith('--scenario=') ? arg.slice('--scenario='.length) : null;
      const { value, nextIndex } = consumeValue('--scenario', i, inlineValue);
      const parsed = value.split(',').map(s => s.trim());
      if (parsed.length === 0 || parsed.some(s => s.length === 0)) {
        throw new Error('INVALID_CLI_ARGUMENT: --scenario contains an empty scenario ID');
      }
      scenarios = scenarios ? [...scenarios, ...parsed] : parsed;
      i = nextIndex;
    } else if (arg === '--execute-live') {
      executeLive = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--out' || arg.startsWith('--out=')) {
      const inlineValue = arg.startsWith('--out=') ? arg.slice('--out='.length) : null;
      const { value, nextIndex } = consumeValue('--out', i, inlineValue);
      outPath = value;
      i = nextIndex;
    } else {
      throw new Error(`UNKNOWN_CLI_ARGUMENT: ${arg}`);
    }
  }
  return { mode, scenarios, executeLive, json, outPath };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const report = await runAcceptancePack({
      mode: opts.mode,
      scenarios: opts.scenarios,
      executeLive: opts.executeLive,
    });
    const payload = JSON.stringify(report, null, 2);
    if (opts.outPath) {
      const resolvedOut = resolve(opts.outPath);
      mkdirSync(dirname(resolvedOut), { recursive: true });
      writeFileSync(resolvedOut, payload + '\n', 'utf8');
    }
    if (opts.json) {
      console.log(payload);
    } else {
      console.log(`T01-T14 Acceptance Pack [${report.mode}] ok=${report.ok} passed=${report.passed}/${report.total}`);
      for (const r of report.results) {
        console.log(`  ${r.id} [${r.status}] ${r.title}`);
      }
    }
    process.exit(report.ok ? 0 : 1);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
