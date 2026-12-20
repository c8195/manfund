import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { getCraftById } from '../profile/craft-schemas.mjs';

const UNPAID_MAX_MINUTES = 120;

function escapeXml(str) {
  return String(str ?? '').replace(/[<>&"']/g, ch => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
  }[ch]));
}

/**
 * Real per-evaluator PNG watermark compositing via sharp@0.35.6 (R18, Apache-2.0, MF-090).
 * Produces distinct bytes and SHA-256 hash for every evaluator; never exposes originalUrl.
 */
export async function watermarkWorkSample(basePngBuffer, {
  evaluatorAlias,
  projectLabel = 'MAN-FUND SAMPLE',
  timestampUtc = new Date().toISOString(),
} = {}) {
  if (!Buffer.isBuffer(basePngBuffer) || !basePngBuffer.length) {
    throw new Error('INVALID_IMAGE');
  }
  const alias = String(evaluatorAlias ?? '').trim();
  if (!alias || alias.length > 64) {
    throw new Error('EVALUATOR_ALIAS_REQUIRED');
  }

  sharp.cache(false);
  sharp.concurrency(1);
  const input = sharp(basePngBuffer, { limitInputPixels: 12_000_000, failOn: 'warning' });
  const meta = await input.metadata();
  if (meta.format !== 'png') throw new Error('INVALID_IMAGE');
  const width = Math.max(meta.width || 320, 64);
  const height = Math.max(meta.height || 180, 64);
  const fontSize = Math.max(12, Math.floor(width * 0.055));
  const smallSize = Math.max(10, Math.floor(fontSize * 0.65));

  const svg = `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <text x="50%" y="44%" text-anchor="middle" dominant-baseline="middle"
            transform="rotate(-22, ${width / 2}, ${height / 2})"
            fill="rgba(255,255,255,0.48)" font-family="sans-serif" font-weight="700" font-size="${fontSize}px">
        ${escapeXml(alias)}
      </text>
      <text x="50%" y="66%" text-anchor="middle" dominant-baseline="middle"
            transform="rotate(-22, ${width / 2}, ${height / 2})"
            fill="rgba(255,255,255,0.34)" font-family="sans-serif" font-size="${smallSize}px">
        ${escapeXml(projectLabel)} · ${escapeXml(timestampUtc)}
      </text>
    </svg>`;

  const bytes = await input
    .composite([{ input: Buffer.from(svg), top: 0, left: 0, blend: 'over' }])
    .png()
    .toBuffer();

  return {
    contentType: 'image/png',
    bytes,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    evaluatorAlias: alias,
    originalUrl: null,
  };
}

/**
 * In-memory B05 assessment fairness, human evaluation/appeal, and separate
 * confidential assessment-room contract (MF-089, MF-091, MF-150).
 */
export function createAssessmentManager() {
  const tasks = new Map();
  const attempts = new Map();
  const assignments = new Map();
  const reviews = new Map();
  const appeals = new Map();
  const roomInvites = new Map();

  return {
    createTask({
      ownerId, opportunityId, title, craftId, durationMinutes,
      paid = false, confidential = false, productionUseDisallowed = true, permittedMaterials = '',
    }) {
      if (!ownerId || !opportunityId) throw new Error('TASK_OWNER_REQUIRED');
      if (!getCraftById(craftId)) throw new Error('INVALID_CRAFT_ID');
      const mins = Number(durationMinutes);
      if (!Number.isFinite(mins) || mins < 5) throw new Error('INVALID_DURATION');

      const excessiveUnpaid = !paid && (mins > UNPAID_MAX_MINUTES || !productionUseDisallowed);
      const task = {
        id: randomUUID(),
        ownerId,
        opportunityId,
        title: String(title ?? '').trim(),
        craftId,
        durationMinutes: mins,
        paid: Boolean(paid),
        confidential: Boolean(confidential),
        requiresAssessmentRoom: Boolean(confidential),
        productionUseDisallowed: Boolean(productionUseDisallowed),
        permittedMaterials: String(permittedMaterials ?? '').trim(),
        grantsReusableCredential: false,
        status: excessiveUnpaid ? 'HELD_FOR_REVIEW' : 'OPEN',
        holdReason: excessiveUnpaid ? 'ANTI_FREE_LABOR_CAP' : null,
      };
      if (!task.title) throw new Error('TASK_TITLE_REQUIRED');
      tasks.set(task.id, task);
      return { ...task };
    },

    submitAttempt({ taskId, applicantId, submissionSummary }) {
      const t = tasks.get(taskId);
      if (!t || t.status !== 'OPEN') throw new Error('TASK_NOT_OPEN');
      const attempt = {
        id: randomUUID(),
        taskId,
        applicantId,
        submissionSummary: String(submissionSummary ?? '').trim(),
        recusedEvaluators: new Set(),
        originalEvaluatorId: null,
        status: 'SUBMITTED',
      };
      attempts.set(attempt.id, attempt);
      return { id: attempt.id, taskId, applicantId, status: attempt.status };
    },

    assignEvaluator({ attemptId, evaluatorId }) {
      const a = attempts.get(attemptId);
      if (!a) throw new Error('ATTEMPT_NOT_FOUND');
      if (a.recusedEvaluators.has(evaluatorId)) throw new Error('EVALUATOR_RECUSED');
      const key = `${attemptId}\0${evaluatorId}`;
      assignments.set(key, { attemptId, evaluatorId, status: 'ASSIGNED' });
      return { attemptId, evaluatorId, status: 'ASSIGNED' };
    },

    recuseEvaluator({ attemptId, evaluatorId, reason }) {
      const a = attempts.get(attemptId);
      if (!a) throw new Error('ATTEMPT_NOT_FOUND');
      a.recusedEvaluators.add(evaluatorId);
      const key = `${attemptId}\0${evaluatorId}`;
      const record = { attemptId, evaluatorId, status: 'RECUSED', reason: String(reason ?? '') };
      assignments.set(key, record);
      return record;
    },

    recordEvaluation({ attemptId, evaluatorId, score, notes = '', automatedSuggestion = null, conflictDeclared = false }) {
      const a = attempts.get(attemptId);
      if (!a) throw new Error('ATTEMPT_NOT_FOUND');
      if (a.recusedEvaluators.has(evaluatorId)) throw new Error('EVALUATOR_RECUSED');
      if (conflictDeclared) throw new Error('CONFLICT_MUST_RECUSE');
      const key = `${attemptId}\0${evaluatorId}`;
      if (assignments.get(key)?.status !== 'ASSIGNED') throw new Error('EVALUATOR_NOT_ASSIGNED');
      const numScore = Number(score);
      if (!Number.isFinite(numScore) || numScore < 0 || numScore > 100) throw new Error('INVALID_SCORE');

      a.originalEvaluatorId = evaluatorId;
      a.status = 'EVALUATED';
      const review = {
        id: randomUUID(),
        attemptId,
        evaluatorId,
        signedHumanOutcome: { score: numScore, notes: String(notes ?? '').trim(), signedAt: Date.now() },
        automatedSuggestion: automatedSuggestion ? String(automatedSuggestion) : null,
        automatedSuggestionSeparated: true,
      };
      reviews.set(review.id, review);
      return review;
    },

    openAppeal({ attemptId, applicantId, reason }) {
      const a = attempts.get(attemptId);
      if (!a || a.applicantId !== applicantId) throw new Error('FORBIDDEN');
      const appeal = {
        id: randomUUID(),
        attemptId,
        applicantId,
        reason: String(reason ?? '').trim(),
        reviewerId: null,
        status: 'OPEN',
      };
      appeals.set(appeal.id, appeal);
      return { ...appeal };
    },

    assignAppealReviewer({ appealId, reviewerId }) {
      const ap = appeals.get(appealId);
      if (!ap) throw new Error('APPEAL_NOT_FOUND');
      const a = attempts.get(ap.attemptId);
      if (reviewerId === a.originalEvaluatorId || a.recusedEvaluators.has(reviewerId)) {
        throw new Error('APPEAL_REQUIRES_DIFFERENT_REVIEWER');
      }
      ap.reviewerId = reviewerId;
      ap.status = 'IN_REVIEW';
      return { ...ap };
    },

    issueRoomInvite({ taskId, applicantId, assignedAssetIds = [], ttlMs = 3_600_000, now = Date.now() }) {
      if (!taskId || !applicantId || !Array.isArray(assignedAssetIds) || assignedAssetIds.length === 0) {
        throw new Error('INVALID_ROOM_INVITE');
      }
      const invite = {
        id: randomUUID(),
        taskId,
        applicantId,
        assignedAssetIds: [...new Set(assignedAssetIds.map(String))],
        expiresAt: now + Math.min(Math.max(Number(ttlMs), 1000), 7 * 24 * 3_600_000),
        confersVaultMembership: false,
      };
      roomInvites.set(invite.id, invite);
      return { ...invite };
    },

    openRoomAsset({ inviteId, applicantId, assetId, now = Date.now() }) {
      const inv = roomInvites.get(inviteId);
      if (!inv || inv.applicantId !== applicantId) throw new Error('FORBIDDEN');
      if (now >= inv.expiresAt) throw new Error('ROOM_EXPIRED');
      if (!inv.assignedAssetIds.includes(String(assetId))) throw new Error('ASSET_NOT_ASSIGNED');
      return { allowed: true, assetId: String(assetId), confersVaultMembership: false };
    },

    listVaultFiles() {
      // Assessment rooms are strictly isolated from Vault membership (MF-150 / ADR-011)
      throw new Error('VAULT_ACCESS_DENIED');
    },
  };
}
