import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  createAssessmentManager,
  watermarkWorkSample,
} from './assessments.mjs';

test('AT-MF-089 practice runs in browser, confidential requires assessment room, excessive unpaid work held', () => {
  const mgr = createAssessmentManager();
  const practice = mgr.createTask({
    ownerId: 'dir-1',
    opportunityId: 'opp-1',
    title: '60-second lighting breakdown',
    craftId: 'cinematographer',
    durationMinutes: 60,
    paid: false,
    confidential: false,
    productionUseDisallowed: true,
    permittedMaterials: 'Sample still provided',
  });
  assert.equal(practice.status, 'OPEN');
  assert.equal(practice.requiresAssessmentRoom, false);
  assert.equal(practice.grantsReusableCredential, false);

  const conf = mgr.createTask({
    ownerId: 'dir-1',
    opportunityId: 'opp-1',
    title: 'Confidential audition scene',
    craftId: 'actor',
    durationMinutes: 45,
    paid: false,
    confidential: true,
    productionUseDisallowed: true,
  });
  assert.equal(conf.requiresAssessmentRoom, true);
  assert.equal(conf.status, 'OPEN');

  const excessive = mgr.createTask({
    ownerId: 'dir-1',
    opportunityId: 'opp-1',
    title: 'Edit full 2-hour rough cut',
    craftId: 'editor',
    durationMinutes: 600,
    paid: false,
    confidential: false,
    productionUseDisallowed: false,
  });
  assert.equal(excessive.status, 'HELD_FOR_REVIEW');
  assert.match(excessive.holdReason, /ANTI_FREE_LABOR_CAP/);
});

test('AT-MF-090 renders distinct real PNG watermarked bytes per evaluator without exposing original', async () => {
  const basePng = await sharp({
    create: { width: 240, height: 120, channels: 4, background: { r: 22, g: 52, b: 49, alpha: 1 } },
  }).png().toBuffer();

  const ev1 = await watermarkWorkSample(basePng, { evaluatorAlias: 'EV-ALPHA-01', projectLabel: 'MANFUND-EVAL' });
  const ev2 = await watermarkWorkSample(basePng, { evaluatorAlias: 'EV-BETA-02', projectLabel: 'MANFUND-EVAL' });

  assert.equal(ev1.contentType, 'image/png');
  assert.equal(ev2.contentType, 'image/png');
  assert.notEqual(ev1.sha256, ev2.sha256, 'Each evaluator must get a distinct marked derivative');
  assert.ok(!ev1.bytes.equals(ev2.bytes));
  assert.equal(ev1.originalUrl, null);
});

test('AT-MF-091 conflicted evaluator recuses; replacement scores; appeal routes to different reviewer', () => {
  const mgr = createAssessmentManager();
  const task = mgr.createTask({
    ownerId: 'dir-1', opportunityId: 'opp-1', title: 'Color grade test',
    craftId: 'colorist', durationMinutes: 60, paid: false, confidential: false, productionUseDisallowed: true,
  });
  const attempt = mgr.submitAttempt({ taskId: task.id, applicantId: 'cand-1', submissionSummary: 'Grade v1' });

  mgr.assignEvaluator({ attemptId: attempt.id, evaluatorId: 'ev-1' });
  const recused = mgr.recuseEvaluator({ attemptId: attempt.id, evaluatorId: 'ev-1', reason: 'Prior coworker' });
  assert.equal(recused.status, 'RECUSED');

  assert.throws(
    () => mgr.recordEvaluation({ attemptId: attempt.id, evaluatorId: 'ev-1', score: 80, notes: 'Too late' }),
    /EVALUATOR_RECUSED/,
  );

  mgr.assignEvaluator({ attemptId: attempt.id, evaluatorId: 'ev-2' });
  const review = mgr.recordEvaluation({
    attemptId: attempt.id,
    evaluatorId: 'ev-2',
    score: 74,
    notes: 'Strong contrast control.',
    automatedSuggestion: 'AI-draft: 88 (advisory only)',
    conflictDeclared: false,
  });
  assert.equal(review.signedHumanOutcome.score, 74);
  assert.equal(review.automatedSuggestionSeparated, true);

  // Appeal cannot go to original evaluator ev-2 or recused ev-1
  const appeal = mgr.openAppeal({ attemptId: attempt.id, applicantId: 'cand-1', reason: 'Missed night reel rubric item.' });
  assert.throws(
    () => mgr.assignAppealReviewer({ appealId: appeal.id, reviewerId: 'ev-2' }),
    /APPEAL_REQUIRES_DIFFERENT_REVIEWER/,
  );
  const assigned = mgr.assignAppealReviewer({ appealId: appeal.id, reviewerId: 'ev-3' });
  assert.equal(assigned.reviewerId, 'ev-3');
});

test('AT-MF-150 confidential assessment room restricts to assigned assets, denies Vault listing, expires cleanly', () => {
  const mgr = createAssessmentManager();
  let now = 1_700_000_000_000;
  const invite = mgr.issueRoomInvite({
    taskId: 'task-conf-1',
    applicantId: 'cand-1',
    assignedAssetIds: ['dummy-scene-1'],
    ttlMs: 60_000,
    now,
  });

  const open = mgr.openRoomAsset({ inviteId: invite.id, applicantId: 'cand-1', assetId: 'dummy-scene-1', now });
  assert.equal(open.allowed, true);
  assert.equal(open.confersVaultMembership, false);

  assert.throws(
    () => mgr.openRoomAsset({ inviteId: invite.id, applicantId: 'cand-1', assetId: 'other-asset', now }),
    /ASSET_NOT_ASSIGNED/,
  );
  assert.throws(
    () => mgr.listVaultFiles({ inviteId: invite.id, applicantId: 'cand-1', now }),
    /VAULT_ACCESS_DENIED/,
  );

  // After expiry -> denied immediately
  now += 61_000;
  assert.throws(
    () => mgr.openRoomAsset({ inviteId: invite.id, applicantId: 'cand-1', assetId: 'dummy-scene-1', now }),
    /ROOM_EXPIRED/,
  );
});
