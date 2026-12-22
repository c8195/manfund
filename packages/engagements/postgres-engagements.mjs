import { createHash } from 'node:crypto';
import { requestDigest } from '../platform/idempotency.mjs';
import { compareCompensation, validateOfferDraft } from './offers.mjs';
import {
  CAPABILITY_MATRIX,
  evaluateBrowserCapability,
  ONBOARDING_STEPS,
  verifyLockdownAttestation,
} from './onboarding.mjs';
import {
  createPreviewToken,
  renderWatermarkedPreviewPage,
  sha256Bytes,
  sha256Hex,
} from './vault-docs.mjs';
import { validateTaskInput } from './board.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

function mapPgError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.startsWith('PREVIEW_DENIED:')) return [403, { error: msg.slice('PREVIEW_DENIED:'.length), code: 'PREVIEW_DENIED' }];
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('MFA_STEP_UP_REQUIRED')) return [403, { error: 'MFA_STEP_UP_REQUIRED' }];
  if (msg.includes('FORBIDDEN') || msg.includes('OWNER_AUTHORIZATION_REQUIRED') || msg.includes('CANDIDATE_ACTION_REQUIRED') || msg.includes('OWNER_APPROVAL_REQUIRED_FOR_READY')) {
    return [403, { error: msg.split('\n')[0].trim() }];
  }
  if (msg.includes('STALE_VERSION')) return [412, { error: 'STALE_VERSION' }];
  if (
    msg.includes('IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY') ||
    msg.includes('OFFER_STATE_CONFLICT') ||
    msg.includes('OFFER_ALREADY_EXISTS') ||
    msg.includes('APPLICATION_NOT_SELECTED') ||
    msg.includes('VACANCY_FILLED') ||
    msg.includes('PROVISIONAL_CANDIDATE_UNRESOLVED') ||
    msg.includes('CANDIDATE_ID_NOT_VERIFIED') ||
    msg.includes('CANDIDATE_ID_REVOKED_OR_EXPIRED') ||
    msg.includes('VAULT_NOT_READY') ||
    msg.includes('TERMS_HASH_MISMATCH') ||
    msg.includes('ENGAGEMENT_STATE_CONFLICT') ||
    msg.includes('DEADLINE_EXPIRED_OWNER_REVIEW') ||
    msg.includes('OUT_OF_ORDER_STEP') ||
    msg.includes('STEP5_REQUIRED_BEFORE_ROLE_GRANT') ||
    msg.includes('HEADCOUNT_BELOW_FILLED') ||
    msg.includes('TASK_DEPENDENCY_CYCLE')
  ) {
    return [409, { error: msg.split('\n')[0].trim() }];
  }
  if (msg.includes('ASSIGNEE_NOT_IN_PROJECT') || msg.includes('CROSS_PROJECT_TASK_DEPENDENCY')) {
    return [422, { error: msg.split('\n')[0].trim() }];
  }
  if (msg.includes('NOT_FOUND')) return [404, { error: msg.split('\n')[0].trim() }];
  if (code === '22023' || msg.startsWith('INVALID_') || msg.includes('REQUIRED')) {
    return [400, { error: msg.split('\n')[0].trim() }];
  }
  if (code === '42501') return [403, { error: 'FORBIDDEN' }];
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (code === '23P01') return [409, { error: 'STATE_CONFLICT' }];
  return [500, { error: 'ENGAGEMENTS_ERROR' }];
}

function parseIfMatch(headerValue, bodyVersion) {
  if (headerValue && typeof headerValue === 'string') {
    const cleaned = headerValue.replace(/^W\//, '').replace(/"/g, '').trim();
    if (/^\d+$/.test(cleaned)) return Number(cleaned);
  }
  if (bodyVersion != null && Number.isInteger(Number(bodyVersion)) && Number(bodyVersion) >= 1) {
    return Number(bodyVersion);
  }
  return null;
}

/**
 * PostgreSQL RLS-backed adapter for B07:
 * Offers, Legal Acceptance, 8-Step Studio Vault Onboarding, Deadline Decisions,
 * Folder/Document Revisions, Live-Revocation Watermarked Previews, Crew Roster,
 * Project Board + DAG Dependencies, Role-Scoped Dashboard, and Audit Trail.
 */
export async function postgresEngagements(pool, {
  route,
  method,
  body = {},
  token,
  params = new URLSearchParams(),
  headers = {},
  requestUrl = '',
}) {
  if (!pool) return [503, { error: 'ENGAGEMENTS_UNAVAILABLE' }];

  // Public capability matrix metadata (no sensitive data, MF-148).
  if (route === 'capability-matrix' && method === 'GET') {
    return [200, { steps: ONBOARDING_STEPS, matrix: CAPABILITY_MATRIX }];
  }

  if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return [401, { error: 'UNAUTHORIZED' }];
  }
  const bearerHash = digest(token);
  const lockdownHeader = headers['x-safeexambrowser-requesthash'] ?? headers['x-mf-lockdown-hash'] ?? '';
  let lockdownVerified = false;
  let lockdownResult = { verified: false, capability: 'ROUTINE_ONLY', reason: 'NO_LOCKDOWN_PROOF' };
  if (lockdownHeader) {
    lockdownResult = verifyLockdownAttestation({ requestUrl, requestHashHeader: String(lockdownHeader) });
    lockdownVerified = lockdownResult.verified;
  }

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_engagements, mf_vault, mf_hiring, mf_opportunities, mf_profile, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const sessRes = await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash]);
    const actorId = sessRes.rows[0].account_id;
    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

    // 1. Set / read vacancy headcount (MF-092)
    if (route === 'vacancies/headcount' && method === 'POST') {
      if (!UUID_RE.test(body.opportunityId || '')) return [400, { error: 'INVALID_OPPORTUNITY_ID' }];
      const { rows } = await client.query(
        'SELECT mf_engagements.set_vacancy_headcount($1, $2::uuid, $3::int) AS data',
        [bearerHash, body.opportunityId, Number(body.totalHeadcount)]
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'vacancies/detail' && method === 'GET') {
      const oppId = params.get('opportunityId') || '';
      if (!UUID_RE.test(oppId)) return [400, { error: 'INVALID_OPPORTUNITY_ID' }];
      const { rows } = await client.query('SELECT mf_engagements.get_vacancy_capacity($1, $2::uuid) AS data', [bearerHash, oppId]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    // 2. List my offers (owner + candidate)
    if (route === 'offers' && method === 'GET') {
      const { rows } = await client.query(`
        SELECT o.*,
               v.id AS ver_id, v.version_number, v.engagement_type,
               v.negotiated_pay_status, v.negotiated_currency, v.negotiated_amount, v.negotiated_pay_basis,
               v.compensation_period, v.duties_summary, v.terms_text, v.terms_hash,
               v.local_deadline, v.deadline_timezone, v.deadline_utc,
               e.id AS engagement_id, e.state AS engagement_state, e.current_step
        FROM mf_engagements.offer o
        LEFT JOIN mf_engagements.offer_version v ON v.id = o.active_version_id
        LEFT JOIN mf_engagements.engagement e ON e.offer_id = o.id
        ORDER BY o.updated_at DESC
      `);
      const offers = rows.map(r => ({
        id: r.id,
        applicationId: r.application_id,
        opportunityId: r.opportunity_id,
        projectId: r.project_id,
        ownerId: r.owner_id,
        candidateId: r.candidate_id,
        isOwner: r.owner_id === actorId,
        department: r.department,
        roleTitle: r.role_title,
        status: r.status,
        version: r.version,
        termsHash: r.terms_hash,
        engagementType: r.engagement_type,
        dutiesSummary: r.duties_summary,
        termsText: r.terms_text,
        compensationPeriod: r.compensation_period,
        localDeadline: r.local_deadline,
        deadlineTimezone: r.deadline_timezone,
        deadlineUtc: r.deadline_utc,
        engagementId: r.engagement_id,
        engagementState: r.engagement_state,
        currentStep: r.current_step,
        comparison: compareCompensation(r),
      }));
      await client.query('COMMIT');
      return [200, { offers }];
    }

    // 3. Get single offer + revision history
    if (route === 'offers/detail' && method === 'GET') {
      const offerId = params.get('id') || '';
      if (!UUID_RE.test(offerId)) return [400, { error: 'INVALID_OFFER_ID' }];
      const { rows } = await client.query(`
        SELECT o.*, p.title AS project_title,
               (SELECT status FROM mf_vault.studio_vault sv WHERE sv.project_id = o.project_id) AS vault_status,
               (SELECT count(*)::int FROM mf_engagements.vacancy_capacity vc WHERE vc.opportunity_id = o.opportunity_id AND vc.filled_count >= vc.total_headcount) AS vacancy_full,
               e.id AS engagement_id, e.state AS engagement_state, e.current_step
        FROM mf_engagements.offer o
        JOIN mf_opportunities.project p ON p.id = o.project_id
        LEFT JOIN mf_engagements.engagement e ON e.offer_id = o.id
        WHERE o.id = $1::uuid
      `, [offerId]);
      if (rows.length === 0) {
        await client.query('COMMIT');
        return [404, { error: 'OFFER_NOT_FOUND' }];
      }
      const o = rows[0];
      const vers = await client.query(
        'SELECT * FROM mf_engagements.offer_version WHERE offer_id = $1::uuid ORDER BY version_number DESC',
        [offerId]
      );
      const activeVer = vers.rows.find(v => v.id === o.active_version_id) ?? vers.rows[0] ?? null;
      await client.query('COMMIT');
      return [200, {
        offer: {
          id: o.id,
          applicationId: o.application_id,
          opportunityId: o.opportunity_id,
          projectId: o.project_id,
          projectTitle: o.project_title,
          ownerId: o.owner_id,
          candidateId: o.candidate_id,
          isOwner: o.owner_id === actorId,
          department: o.department,
          roleTitle: o.role_title,
          status: o.status,
          version: o.version,
          vaultStatus: o.vault_status,
          vacancyFull: o.vacancy_full > 0,
          engagementId: o.engagement_id,
          engagementState: o.engagement_state,
          currentStep: o.current_step,
          comparison: compareCompensation({ ...o, ...(activeVer || {}) }),
        },
        activeVersion: activeVer,
        versions: vers.rows,
      }];
    }

    // 4. Draft or revise offer (MF-092)
    if (route === 'offers/draft' && method === 'POST') {
      if (!UUID_RE.test(body.applicationId || '')) return [400, { error: 'INVALID_APPLICATION_ID' }];
      if (body.offerId && !UUID_RE.test(body.offerId)) return [400, { error: 'INVALID_OFFER_ID' }];
      const validated = validateOfferDraft(body);
      const expectedVersion = parseIfMatch(headers['if-match'], body.expectedVersion);
      const { rows } = await client.query(
        `SELECT mf_engagements.upsert_offer_draft(
          $1, $2::uuid, $3::uuid, $4::int, $5, $6, $7, $8::numeric, $9, $10, $11, $12, $13, $14, $15, $16::timestamptz
        ) AS data`,
        [
          bearerHash,
          body.applicationId,
          body.offerId || null,
          expectedVersion,
          validated.engagementType,
          validated.payStatus,
          validated.currency,
          validated.amount,
          validated.payBasis,
          validated.compensationPeriod,
          validated.dutiesSummary,
          validated.termsText,
          validated.termsHash,
          validated.localDeadline,
          validated.deadlineTimezone,
          validated.deadlineUtc,
        ]
      );
      await client.query('COMMIT');
      return [body.offerId ? 200 : 201, rows[0].data];
    }

    // 5. Issue offer (MF-092)
    if (route === 'offers/issue' && method === 'POST') {
      if (!UUID_RE.test(body.offerId || '')) return [400, { error: 'INVALID_OFFER_ID' }];
      const expectedVersion = parseIfMatch(headers['if-match'], body.expectedVersion);
      if (!body.deadlineUtc || !body.localDeadline || !body.deadlineTimezone) {
        return [400, { error: 'ONBOARDING_DEADLINE_REQUIRED' }];
      }
      const { rows } = await client.query(
        'SELECT mf_engagements.issue_offer($1, $2::uuid, $3::int, $4, $5, $6::timestamptz) AS data',
        [bearerHash, body.offerId, expectedVersion, body.localDeadline, body.deadlineTimezone, body.deadlineUtc]
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    // 6. Accept offer with If-Match + Idempotency-Key + termsHash (MF-093 / MF-015 / MASTER.md:94)
    if (route === 'offers/accept' && method === 'POST') {
      if (!UUID_RE.test(body.offerId || '')) return [400, { error: 'INVALID_OFFER_ID' }];
      const expectedVersion = parseIfMatch(headers['if-match'], body.expectedVersion);
      const idemKey = String(headers['idempotency-key'] || body.idempotencyKey || '').trim();
      const termsHash = String(body.termsHash || '').trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(termsHash)) return [400, { error: 'INVALID_TERMS_HASH' }];
      const reqDig = requestDigest({ offerId: body.offerId, termsHash, expectedVersion });
      const { rows } = await client.query(
        'SELECT mf_engagements.accept_offer($1, $2::uuid, $3::int, $4, $5, $6, $7) AS data',
        [bearerHash, body.offerId, expectedVersion, termsHash, idemKey, reqDig, String(body.authMethod || 'SESSION')]
      );
      await client.query('COMMIT');
      return [rows[0].data?.replayed ? 200 : 201, rows[0].data];
    }

    // 7. List my engagements (owner + candidate)
    if (route === 'engagements' && method === 'GET') {
      const { rows } = await client.query(`
        SELECT e.*, p.title AS project_title,
               (SELECT status FROM mf_engagements.project_member_role m WHERE m.engagement_id = e.id) AS role_status,
               (SELECT id FROM mf_engagements.project_member_role m WHERE m.engagement_id = e.id) AS member_role_id
        FROM mf_engagements.engagement e
        JOIN mf_opportunities.project p ON p.id = e.project_id
        ORDER BY e.updated_at DESC
      `);
      await client.query('COMMIT');
      return [200, {
        engagements: rows.map(r => ({
          ...r,
          isOwner: r.owner_id === actorId,
          nextStep: r.state === 'PENDING_ONBOARDING' && r.current_step < 8 ? r.current_step + 1 : null,
        })),
        steps: ONBOARDING_STEPS,
      }];
    }

    // 8. Engagement detail (receipts, events, deadline decisions, role grant)
    if (route === 'engagements/detail' && method === 'GET') {
      const engId = params.get('id') || '';
      if (!UUID_RE.test(engId)) return [400, { error: 'INVALID_ENGAGEMENT_ID' }];
      const { rows } = await client.query(`
        SELECT e.*, p.title AS project_title
        FROM mf_engagements.engagement e
        JOIN mf_opportunities.project p ON p.id = e.project_id
        WHERE e.id = $1::uuid
      `, [engId]);
      if (rows.length === 0) {
        await client.query('COMMIT');
        return [404, { error: 'ENGAGEMENT_NOT_FOUND' }];
      }
      const receipts = await client.query('SELECT * FROM mf_engagements.onboarding_step_receipt WHERE engagement_id = $1::uuid ORDER BY step', [engId]);
      const events = await client.query('SELECT * FROM mf_engagements.onboarding_step_event WHERE engagement_id = $1::uuid ORDER BY created_at DESC LIMIT 30', [engId]);
      const decisions = await client.query('SELECT * FROM mf_engagements.deadline_decision WHERE engagement_id = $1::uuid ORDER BY created_at DESC', [engId]);
      const roleRes = await client.query('SELECT * FROM mf_engagements.project_member_role WHERE engagement_id = $1::uuid', [engId]);
      await client.query('COMMIT');
      return [200, {
        engagement: {
          ...rows[0],
          isOwner: rows[0].owner_id === actorId,
          nextStep: rows[0].state === 'PENDING_ONBOARDING' && rows[0].current_step < 8 ? rows[0].current_step + 1 : null,
        },
        steps: ONBOARDING_STEPS,
        receipts: receipts.rows,
        events: events.rows,
        deadlineDecisions: decisions.rows,
        memberRole: roleRes.rows[0] ?? null,
        capabilityMatrix: CAPABILITY_MATRIX,
      }];
    }

    // 9. Advance onboarding step (1..8, MF-094 / MF-147 / MF-148)
    if (route === 'engagements/steps' && method === 'POST') {
      if (!UUID_RE.test(body.engagementId || '')) return [400, { error: 'INVALID_ENGAGEMENT_ID' }];
      const step = Number(body.step);
      const expectedVersion = parseIfMatch(headers['if-match'], body.expectedVersion);
      let detail = body.detail && typeof body.detail === 'object' ? { ...body.detail } : {};
      if (step === 5) {
        const cap = evaluateBrowserCapability({
          isMobile: Boolean(body.isMobile),
          lockdownProof: lockdownResult,
        });
        detail = { ...detail, ...cap };
      }
      const outcome = body.outcome === 'DECLINED_PENDING' ? 'DECLINED_PENDING'
        : body.outcome === 'GAP_RECORDED' ? 'GAP_RECORDED' : 'COMPLETED';
      const evDigest = detail.digest && /^[a-f0-9]{64}$/.test(detail.digest) ? detail.digest : sha256Hex(JSON.stringify({ eng: body.engagementId, step, outcome, detail }));
      const { rows } = await client.query(
        'SELECT mf_engagements.advance_onboarding_step($1, $2::uuid, $3::int, $4, $5::int, $6::jsonb, $7) AS data',
        [bearerHash, body.engagementId, step, outcome, expectedVersion, JSON.stringify(detail), evDigest]
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    // 10. Owner deadline decision (EXTEND_DEADLINE / CLOSE_ONBOARDING / ESCALATE)
    if (route === 'engagements/deadline' && method === 'POST') {
      if (!UUID_RE.test(body.engagementId || '')) return [400, { error: 'INVALID_ENGAGEMENT_ID' }];
      const expectedVersion = parseIfMatch(headers['if-match'], body.expectedVersion);
      const { rows } = await client.query(
        'SELECT mf_engagements.decide_deadline($1, $2::uuid, $3, $4, $5, $6::timestamptz, $7, $8::int) AS data',
        [
          bearerHash,
          body.engagementId,
          String(body.decision || '').toUpperCase(),
          body.newDeadlineLocal || null,
          body.newDeadlineTimezone || null,
          body.newDeadlineUtc || null,
          String(body.reason || ''),
          expectedVersion,
        ]
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    // 11. Authorize or revoke project member role (MF-100 / MF-129)
    if (route === 'members/authorize' && method === 'POST') {
      if (!UUID_RE.test(body.engagementId || '')) return [400, { error: 'INVALID_ENGAGEMENT_ID' }];
      const scopes = Array.isArray(body.scopes) && body.scopes.length ? body.scopes.map(String) : ['READ_METADATA'];
      const tier = body.accessTier === 'CONFIDENTIAL' ? 'CONFIDENTIAL' : 'ROUTINE';
      const { rows } = await client.query(
        'SELECT mf_engagements.authorize_member_role($1, $2::uuid, $3, $4::text[]) AS data',
        [bearerHash, body.engagementId, tier, scopes]
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'members/revoke' && method === 'POST') {
      if (!UUID_RE.test(body.roleId || '')) return [400, { error: 'INVALID_ROLE_ID' }];
      const { rows } = await client.query(
        'SELECT mf_engagements.revoke_member_role($1, $2::uuid, $3) AS data',
        [bearerHash, body.roleId, String(body.reason || 'Revoked by project owner')]
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'members' && method === 'GET') {
      const projectId = params.get('projectId') || '';
      if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
      const { rows } = await client.query('SELECT mf_engagements.list_project_members($1, $2::uuid) AS data', [bearerHash, projectId]);
      await client.query('COMMIT');
      return [200, { members: rows[0].data }];
    }

    // 12. Folders & immutable documents (MF-125)
    if (route === 'docs' && method === 'GET') {
      const projectId = params.get('projectId') || '';
      if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
      const folders = await client.query('SELECT * FROM mf_engagements.vault_folder WHERE project_id = $1::uuid ORDER BY created_at', [projectId]);
      const docs = await client.query(`
        SELECT d.*, v.revision_label, v.version_number, v.page_count, v.sha256_digest
        FROM mf_engagements.vault_document d
        LEFT JOIN mf_engagements.document_version v ON v.id = d.current_version_id
        WHERE d.project_id = $1::uuid
        ORDER BY d.updated_at DESC
      `, [projectId]);
      await client.query('COMMIT');
      return [200, { folders: folders.rows, documents: docs.rows }];
    }

    if (route === 'docs/folder' && method === 'POST') {
      if (!UUID_RE.test(body.vaultId || '')) return [400, { error: 'INVALID_VAULT_ID' }];
      const { rows } = await client.query(
        'SELECT mf_engagements.create_folder($1, $2::uuid, $3, $4, $5, $6::bool, $7::uuid) AS data',
        [
          bearerHash, body.vaultId, String(body.name || ''),
          String(body.visibility || 'ALL_ACTIVE_MEMBERS').toUpperCase(),
          body.department || null, Boolean(body.requiresLockdown), body.parentFolderId || null,
        ]
      );
      await client.query('COMMIT');
      return [201, rows[0].data];
    }

    if (route === 'docs/create' && method === 'POST') {
      if (!UUID_RE.test(body.folderId || '')) return [400, { error: 'INVALID_FOLDER_ID' }];
      const pages = Array.isArray(body.pages) && body.pages.length
        ? body.pages.map(p => String(p).slice(0, 800))
        : [`${body.title || 'Script'} — Page 1 (synthetic preview fixture)`];
      const docSha = sha256Hex(JSON.stringify(pages));
      const { rows } = await client.query(
        'SELECT mf_engagements.create_document_with_version($1, $2::uuid, $3, $4, $5, $6, $7::jsonb) AS data',
        [
          bearerHash, body.folderId, String(body.title || ''),
          String(body.docKind || 'OTHER').toUpperCase(),
          String(body.revisionLabel || 'Rev 1'), docSha, JSON.stringify(pages),
        ]
      );
      await client.query('COMMIT');
      return [201, rows[0].data];
    }

    if (route === 'docs/move' && method === 'POST') {
      if (!UUID_RE.test(body.documentId || '') || !UUID_RE.test(body.targetFolderId || '')) {
        return [400, { error: 'INVALID_ID' }];
      }
      const { rows } = await client.query(
        'SELECT mf_engagements.move_document($1, $2::uuid, $3::uuid) AS data',
        [bearerHash, body.documentId, body.targetFolderId]
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'docs/version' && method === 'POST') {
      if (!UUID_RE.test(body.documentId || '')) return [400, { error: 'INVALID_DOCUMENT_ID' }];
      const pages = Array.isArray(body.pages) && body.pages.length
        ? body.pages.map(p => String(p).slice(0, 800))
        : [`${body.revisionLabel || 'Rev'} — Page 1`];
      const docSha = sha256Hex(JSON.stringify(pages));
      const { rows } = await client.query(
        'SELECT mf_engagements.add_document_version($1, $2::uuid, $3, $4, $5::jsonb) AS data',
        [bearerHash, body.documentId, String(body.revisionLabel || 'Rev Next'), docSha, JSON.stringify(pages)]
      );
      await client.query('COMMIT');
      return [201, rows[0].data];
    }

    if (route === 'docs/versions' && method === 'GET') {
      const documentId = params.get('documentId') || '';
      if (!UUID_RE.test(documentId)) return [400, { error: 'INVALID_DOCUMENT_ID' }];
      const { rows } = await client.query('SELECT mf_engagements.list_document_versions($1, $2::uuid) AS data', [bearerHash, documentId]);
      await client.query('COMMIT');
      return [200, { versions: rows[0].data }];
    }

    // 13. Short-lived signed preview token & live-rechecked watermarked page PNG (MF-128 / MF-129 / MF-133)
    if (route === 'docs/preview-token' && method === 'POST') {
      if (!UUID_RE.test(body.documentVersionId || '')) return [400, { error: 'INVALID_VERSION_ID' }];
      const tok = createPreviewToken();
      const ttl = Number(body.ttlSeconds || 120);
      const { rows } = await client.query(
        'SELECT mf_engagements.issue_preview_token($1, $2::uuid, $3, $4::int, $5::bool) AS data',
        [bearerHash, body.documentVersionId, tok.hash, ttl, lockdownVerified]
      );
      await client.query('COMMIT');
      if (rows[0].data?.denied) {
        return [403, { error: rows[0].data.reason || 'PREVIEW_DENIED', code: 'PREVIEW_DENIED' }];
      }
      return [201, { previewToken: tok.raw, ...rows[0].data }];
    }

    if (route === 'docs/preview-page' && method === 'POST') {
      const rawTok = String(body.previewToken || '');
      if (!rawTok) return [400, { error: 'PREVIEW_TOKEN_REQUIRED' }];
      const page = Number(body.page || 1);
      const { rows } = await client.query(
        'SELECT mf_engagements.verify_preview_page($1, $2, $3::int, $4::bool) AS data',
        [bearerHash, sha256Bytes(rawTok), page, lockdownVerified]
      );
      const meta = rows[0].data;
      await client.query('COMMIT');
      if (meta?.denied) {
        return [403, { error: meta.reason || 'PREVIEW_DENIED', code: 'PREVIEW_DENIED' }];
      }
      const rendered = await renderWatermarkedPreviewPage({
        title: meta.title,
        revisionLabel: meta.revisionLabel,
        page: meta.page,
        pageCount: meta.pageCount,
        pageText: meta.pageText,
        viewerId: actorId,
        documentVersionId: meta.documentVersionId,
      });
      return [200, {
        title: meta.title,
        revisionLabel: meta.revisionLabel,
        page: meta.page,
        pageCount: meta.pageCount,
        viewerAlias: rendered.alias,
        sha256: rendered.sha256,
        contentType: rendered.contentType,
        imageDataUrl: `data:image/png;base64,${rendered.bytes.toString('base64')}`,
      }];
    }

    // 14. Project tasks & DAG dependencies (MF-136)
    if (route === 'tasks' && method === 'POST') {
      if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
      const task = validateTaskInput(body);
      const { rows } = await client.query(
        'SELECT mf_engagements.create_task($1, $2::uuid, $3::uuid, $4, $5, $6, $7::bool, $8::date) AS data',
        [bearerHash, body.projectId, body.assigneeMemberId || null, task.department, task.title, task.description, task.isFirstResponsibility, task.dueDate]
      );
      await client.query('COMMIT');
      return [201, rows[0].data];
    }

    if (route === 'tasks/dependency' && method === 'POST') {
      if (!UUID_RE.test(body.taskId || '') || !UUID_RE.test(body.dependsOnTaskId || '')) {
        return [400, { error: 'INVALID_TASK_ID' }];
      }
      const { rows } = await client.query(
        'SELECT mf_engagements.add_task_dependency($1, $2::uuid, $3::uuid) AS data',
        [bearerHash, body.taskId, body.dependsOnTaskId]
      );
      await client.query('COMMIT');
      return [201, rows[0].data];
    }

    if (route === 'tasks/list' && method === 'GET') {
      const projectId = params.get('projectId') || '';
      if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
      const { rows } = await client.query('SELECT mf_engagements.list_project_tasks_with_deps($1, $2::uuid) AS data', [bearerHash, projectId]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'tasks/status' && method === 'POST') {
      if (!UUID_RE.test(body.taskId || '')) return [400, { error: 'INVALID_TASK_ID' }];
      const { rows } = await client.query('SELECT mf_engagements.update_task_status($1, $2::uuid, $3) AS data', [bearerHash, body.taskId, String(body.status || '').toUpperCase()]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    // 15. Minimal crew roster (MF-137), role-scoped dashboard (MF-155), project audit log (MF-133)
    if (route === 'roster' && method === 'GET') {
      const projectId = params.get('projectId') || '';
      if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
      const { rows } = await client.query('SELECT mf_engagements.get_roster($1, $2::uuid) AS data', [bearerHash, projectId]);
      await client.query('COMMIT');
      return [200, { roster: rows[0].data }];
    }

    if (route === 'dashboard' && method === 'GET') {
      const projectId = params.get('projectId') || '';
      if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
      const { rows } = await client.query('SELECT mf_engagements.get_role_dashboard($1, $2::uuid) AS data', [bearerHash, projectId]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'audit' && method === 'GET') {
      const projectId = params.get('projectId') || '';
      if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
      const { rows } = await client.query('SELECT mf_engagements.list_project_audit($1, $2::uuid) AS data', [bearerHash, projectId]);
      await client.query('COMMIT');
      return [200, { events: rows[0].data }];
    }

    await client.query('ROLLBACK');
    return [404, { error: 'ROUTE_NOT_FOUND' }];
  } catch (err) {
    try { await client?.query('ROLLBACK'); } catch { discard = true; }
    return mapPgError(err);
  } finally {
    // Validation returns also pass here; never return an open transaction to pg.
    try { await client?.query('ROLLBACK'); } catch { discard = true; }
    client?.release(discard);
  }
}
