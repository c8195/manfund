import { createHash, createHmac, randomBytes } from 'node:crypto';
import { requestDigest } from '../platform/idempotency.mjs';
import { compareCompensation, parseOnboardingDeadline, validateOfferDraft } from './offers.mjs';
import {
  CAPABILITY_MATRIX,
  evaluateBrowserCapability,
  ONBOARDING_STEPS,
  verifyLockdownAttestation,
} from './onboarding.mjs';
import {
  buildViewerWatermarkAlias,
  createPreviewToken,
  renderWatermarkedPreviewPage,
  sha256Bytes,
  sha256Hex,
} from './vault-docs.mjs';
import {
  buildSebConfig,
  buildSebLaunchUri,
  createSebHandoffToken,
  detectLockdownDeviceSupport,
  signSebConfigLaunchToken,
  verifySebConfigLaunchToken,
} from './seb-lockdown.mjs';
import {
  buildWatermarkedPdf,
  parseByteRangeHeader,
} from './media-watermark.mjs';
import { handleVaultCompleteRoute } from './vault-complete-routes.mjs';
import { validateTaskInput } from './board.mjs';

const LOCAL_SEB_LAUNCH_SECRET = randomBytes(32).toString('hex');

function resolveSebLaunchSecret(mode, env = process.env) {
  const dedicated = String(env?.MANFUND_SEB_LAUNCH_SECRET || '').trim();
  if (dedicated.length >= 16) return dedicated;
  const bridge = String(env?.OIDC_BRIDGE_SECRET || '').trim();
  if (bridge.length >= 16) {
    // Derive a domain-separated key instead of reusing the identity bridge secret directly.
    return createHmac('sha256', bridge).update('manfund-seb-config-launch-v1', 'utf8').digest('hex');
  }
  if (mode === 'live' || mode === 'staging') return '';
  return LOCAL_SEB_LAUNCH_SECRET;
}

function resolveSebOrigin(mode, requestUrl = '', env = process.env) {
  const configured = String(env?.MANFUND_PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (mode === 'live' || mode === 'staging') return '';
  if (requestUrl) {
    try {
      const parsed = new URL(requestUrl);
      const host = parsed.hostname.toLowerCase();
      // Only adopt the loopback origin from a validated Next.js proxy request URL (never an internal API port).
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        (host === '127.0.0.1' || host === 'localhost') &&
        parsed.pathname.startsWith('/api/proxy/')
      ) {
        return parsed.origin;
      }
    } catch {
      // Fall back to default local loopback origin
    }
  }
  return 'http://127.0.0.1:3000';
}

function resolveSebAllowedOrigins(origin, env = process.env) {
  const origins = [origin];
  const oidcIssuer = String(env?.OIDC_ISSUER ?? '').trim();
  if (oidcIssuer) {
    try {
      const parsed = new URL(oidcIssuer);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !origins.includes(parsed.origin)) {
        origins.push(parsed.origin);
      }
    } catch {
      // Ignore malformed optional OIDC_ISSUER
    }
  }
  return origins;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

function mapPgError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.startsWith('PREVIEW_DENIED:')) return [403, { error: msg.slice('PREVIEW_DENIED:'.length), code: 'PREVIEW_DENIED' }];
  if (msg.includes('TEST_LOCKDOWN_KEY_FORBIDDEN_IN_LIVE_MODE')) {
    return [403, { error: 'TEST_LOCKDOWN_KEY_FORBIDDEN_IN_LIVE_MODE' }];
  }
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
    msg.includes('APPLICATION_OFFER_ACCEPTED') ||
    msg.includes('VACANCY_FILLED') ||
    msg.includes('PROVISIONAL_CANDIDATE_UNRESOLVED') ||
    msg.includes('CANDIDATE_ELIGIBILITY_REVOKED') ||
    msg.includes('CANDIDATE_ID_NOT_VERIFIED') ||
    msg.includes('CANDIDATE_ID_REVOKED_OR_EXPIRED') ||
    msg.includes('PROJECT_VERIFICATION_REVOKED') ||
    msg.includes('OFFER_DEADLINE_EXPIRED') ||
    msg.includes('VAULT_NOT_READY') ||
    msg.includes('TERMS_HASH_MISMATCH') ||
    msg.includes('ENGAGEMENT_STATE_CONFLICT') ||
    msg.includes('DEADLINE_EXPIRED_OWNER_REVIEW') ||
    msg.includes('LOCKDOWN_PROOF_REQUIRED') ||
    msg.includes('PROJECT_SHELL_MISMATCH') ||
    msg.includes('OUT_OF_ORDER_STEP') ||
    msg.includes('STEP5_REQUIRED_BEFORE_ROLE_GRANT') ||
    msg.includes('MEMBER_ROLE_GRANT_REQUIRED') ||
    msg.includes('FIRST_TASK_REQUIRED') ||
    msg.includes('HEADCOUNT_BELOW_FILLED') ||
    msg.includes('TASK_DEPENDENCY_CYCLE') ||
    msg.includes('HANDOFF_REPLAYED') ||
    msg.includes('APPEAL_ALREADY_DECIDED')
  ) {
    return [409, { error: msg.split('\n')[0].trim() }];
  }
  if (msg.includes('ASSIGNEE_NOT_IN_PROJECT') || msg.includes('CROSS_PROJECT_TASK_DEPENDENCY')) {
    return [422, { error: msg.split('\n')[0].trim() }];
  }
  if (msg.includes('NOT_FOUND')) return [404, { error: msg.split('\n')[0].trim() }];
  if (code === '22023' || msg.startsWith('INVALID_') || msg.includes('REQUIRED') || msg.includes('DST_NONEXISTENT_LOCAL_TIME')) {
    return [400, { error: msg.split('\n')[0].trim() }];
  }
  if (code === '42501') return [403, { error: 'FORBIDDEN' }];
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (code === '23P01') return [409, { error: 'STATE_CONFLICT' }];
  return [500, { error: 'ENGAGEMENTS_ERROR' }];
}

const PG_INT4_MAX = 2_147_483_647;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

function parseIfMatch(headerValue, bodyVersion) {
  if (typeof headerValue === 'string') {
    const trimmed = headerValue.trim();
    if (!trimmed) return null;
    const match = /^(?:W\/)?"(\d+)"$|^(\d+)$/.exec(trimmed);
    if (!match) return null;
    const parsed = Number(match[1] ?? match[2]);
    return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= PG_INT4_MAX ? parsed : null;
  }
  if (headerValue !== undefined && headerValue !== null) {
    return null;
  }
  if (bodyVersion != null && typeof bodyVersion !== 'boolean') {
    if (typeof bodyVersion === 'string' && !/^\d+$/.test(bodyVersion.trim())) return null;
    const parsed = Number(bodyVersion);
    if (Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= PG_INT4_MAX) {
      return parsed;
    }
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

  // Cookie-free Safe Exam Browser native launcher `.seb` config fetch via short-lived HMAC token.
  // Contains zero secrets, session cookies, or PII (only startURL + URLFilterRules + lockdown flags).
  if (route === 'seb/config' && method === 'GET' && !token && params.get('launchToken')) {
    const projectId = params.get('projectId') || '';
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const mode = process.env.MANFUND_ENV || process.env.MANFUND_MODE || 'local-synthetic';
    const launchSecret = resolveSebLaunchSecret(mode);
    const verified = verifySebConfigLaunchToken(params.get('launchToken'), { projectId, secret: launchSecret });
    if (!verified.valid) return [403, { error: 'INVALID_SEB_LAUNCH_TOKEN', reason: verified.reason }];
    const origin = resolveSebOrigin(mode, requestUrl);
    if (!origin) return [503, { error: 'PUBLIC_ORIGIN_REQUIRED' }];
    const startUrl = `${origin.replace(/\/+$/, '')}/vault?project=${projectId}&seb=1`;
    const seb = buildSebConfig({
      startUrl,
      allowedOrigins: resolveSebAllowedOrigins(origin),
      browserExamKeySeed: process.env.MANFUND_LOCKDOWN_BROWSER_EXAM_KEY || '',
    });
    return [200, seb.xml, {
      'content-type': 'application/xml; charset=utf-8',
      'content-disposition': `attachment; filename="manfund-vault-${projectId.slice(0, 8)}.seb"`,
      'x-mf-seb-config-key': seb.configKey,
    }];
  }

  if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return [401, { error: 'UNAUTHORIZED' }];
  }
  const bearerHash = digest(token);
  const rawUserAgent = String(headers['user-agent'] ?? '');
  const lockdownProofPresent = Boolean(
    headers['x-safeexambrowser-configkeyhash'] ||
    headers['x-safeexambrowser-browserexamkey'] ||
    headers['x-safeexambrowser-requesthash'] ||
    headers['x-mf-lockdown-hash'],
  );
  let lockdownVerified = false;
  let lockdownResult = {
    verified: false,
    capability: 'ROUTINE_ONLY',
    reason: 'NO_LOCKDOWN_PROOF',
    device: detectLockdownDeviceSupport(rawUserAgent),
  };

  let rawClient;
  let txOpen = false;
  let discard = false;
  const settleTx = async (verb) => {
    if (!rawClient || !txOpen) return;
    txOpen = false;
    await rawClient.query(verb);
  };
  let client;
  try {
    if (lockdownProofPresent) {
      lockdownResult = verifyLockdownAttestation({
        requestUrl,
        headers,
        userAgent: rawUserAgent,
      });
      lockdownVerified = lockdownResult.verified;
    }
    rawClient = await pool.connect();
    // P1-10: Track transaction lifecycle so COMMIT/ROLLBACK never fire twice and early returns always roll back once.
    client = {
      async query(sql, queryParams) {
        const verb = String(sql).trimStart().slice(0, 12).toUpperCase();
        if (verb === 'BEGIN' || verb.startsWith('BEGIN;')) {
          const res = await rawClient.query(sql, queryParams);
          txOpen = true;
          return res;
        }
        if (verb === 'COMMIT' || verb.startsWith('COMMIT;')) {
          const res = await rawClient.query(sql, queryParams);
          txOpen = false;
          return res;
        }
        if (verb === 'ROLLBACK' || verb.startsWith('ROLLBACK;')) {
          if (!txOpen) return { rows: [], rowCount: 0 };
          const res = await rawClient.query(sql, queryParams);
          txOpen = false;
          return res;
        }
        return rawClient.query(sql, queryParams);
      },
    };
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
        SELECT o.*, mf_engagements.get_project_title_for_party(o.project_id) AS project_title,
               (SELECT status FROM mf_vault.studio_vault sv WHERE sv.project_id = o.project_id) AS vault_status,
               (SELECT count(*)::int FROM mf_engagements.vacancy_capacity vc WHERE vc.opportunity_id = o.opportunity_id AND vc.filled_count >= vc.total_headcount) AS vacancy_full,
               e.id AS engagement_id, e.state AS engagement_state, e.current_step
        FROM mf_engagements.offer o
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
      let deadline;
      try {
        deadline = parseOnboardingDeadline({
          localDeadline: body.localDeadline,
          deadlineTimezone: body.deadlineTimezone,
          deadlineUtc: body.deadlineUtc,
        });
      } catch (err) {
        return [400, { error: String(err?.message || 'ONBOARDING_DEADLINE_REQUIRED') }];
      }
      if (!deadline.deadlineUtc || !deadline.localDeadline || !deadline.deadlineTimezone) {
        return [400, { error: 'ONBOARDING_DEADLINE_REQUIRED' }];
      }
      const { rows } = await client.query(
        'SELECT mf_engagements.issue_offer($1, $2::uuid, $3::int, $4, $5, $6::timestamptz) AS data',
        [bearerHash, body.offerId, expectedVersion, deadline.localDeadline, deadline.deadlineTimezone, deadline.deadlineUtc]
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    // 6. Accept offer with If-Match + Idempotency-Key + termsHash (MF-093 / MF-015 / MASTER.md:94)
    if (route === 'offers/accept' && method === 'POST') {
      if (!UUID_RE.test(body.offerId || '')) return [400, { error: 'INVALID_OFFER_ID' }];
      const normalizedOfferId = String(body.offerId).toLowerCase();
      const expectedVersion = parseIfMatch(headers['if-match'], body.expectedVersion);
      const headerIdemKey = String(headers['idempotency-key'] ?? '').trim();
      const bodyIdemKey = String(body.idempotencyKey ?? '').trim();
      if (headerIdemKey && bodyIdemKey && headerIdemKey !== bodyIdemKey) {
        return [400, { error: 'INVALID_IDEMPOTENCY_KEY' }];
      }
      const idemKey = headerIdemKey || bodyIdemKey;
      if (!idemKey) return [400, { error: 'IDEMPOTENCY_KEY_REQUIRED' }];
      if (idemKey.length > 128 || CONTROL_CHAR_RE.test(idemKey)) {
        return [400, { error: 'INVALID_IDEMPOTENCY_KEY' }];
      }
      const termsHash = String(body.termsHash || '').trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(termsHash)) return [400, { error: 'INVALID_TERMS_HASH' }];
      const reqDig = requestDigest({ offerId: normalizedOfferId, termsHash, expectedVersion });
      // Do not trust client-supplied body.authMethod; record server-verified session auth method.
      const { rows } = await client.query(
        'SELECT mf_engagements.accept_offer($1, $2::uuid, $3::int, $4, $5, $6, $7) AS data',
        [bearerHash, normalizedOfferId, expectedVersion, termsHash, idemKey, reqDig, 'SESSION']
      );
      await client.query('COMMIT');
      return [rows[0].data?.replayed ? 200 : 201, rows[0].data];
    }

    // 7. List my engagements (owner + candidate)
    if (route === 'engagements' && method === 'GET') {
      const { rows } = await client.query(`
        SELECT e.*, mf_engagements.get_project_title_for_party(e.project_id) AS project_title,
               (SELECT status FROM mf_engagements.project_member_role m WHERE m.engagement_id = e.id) AS role_status,
               (SELECT id FROM mf_engagements.project_member_role m WHERE m.engagement_id = e.id) AS member_role_id
        FROM mf_engagements.engagement e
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
        SELECT e.*, mf_engagements.get_project_title_for_party(e.project_id) AS project_title
        FROM mf_engagements.engagement e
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
          allowedDecisions: rows[0].state === 'DEADLINE_REVIEW' || rows[0].state === 'PENDING_ONBOARDING'
            ? ['EXTEND_DEADLINE', 'CLOSE_ONBOARDING', 'ESCALATE']
            : [],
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
          userAgent: rawUserAgent,
          lockdownProof: lockdownResult,
        });
        detail = { ...detail, ...cap };
      }
      let outcome = 'COMPLETED';
      if (body.outcome !== undefined && body.outcome !== null && String(body.outcome).trim() !== '') {
        const normalizedOutcome = String(body.outcome).trim().toUpperCase();
        if (normalizedOutcome !== 'COMPLETED' && normalizedOutcome !== 'DECLINED_PENDING' && normalizedOutcome !== 'GAP_RECORDED') {
          return [400, { error: 'INVALID_OUTCOME' }];
        }
        outcome = normalizedOutcome;
      }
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
      const decision = String(body.decision || '').trim().toUpperCase();
      let newDeadlineLocal = null;
      let newDeadlineTimezone = null;
      let newDeadlineUtc = null;
      if (decision === 'EXTEND_DEADLINE') {
        try {
          const parsed = parseOnboardingDeadline({
            localDeadline: body.newDeadlineLocal,
            deadlineTimezone: body.newDeadlineTimezone,
            deadlineUtc: body.newDeadlineUtc,
          });
          if (!parsed.localDeadline || !parsed.deadlineTimezone || !parsed.deadlineUtc) {
            return [400, { error: 'ONBOARDING_DEADLINE_REQUIRED' }];
          }
          newDeadlineLocal = parsed.localDeadline;
          newDeadlineTimezone = parsed.deadlineTimezone;
          newDeadlineUtc = parsed.deadlineUtc;
        } catch (err) {
          return [400, { error: String(err?.message || 'INVALID_DEADLINE') }];
        }
      }
      const { rows } = await client.query(
        'SELECT mf_engagements.decide_deadline($1, $2::uuid, $3, $4, $5, $6::timestamptz, $7, $8::int) AS data',
        [
          bearerHash,
          body.engagementId,
          decision,
          newDeadlineLocal,
          newDeadlineTimezone,
          newDeadlineUtc,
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
      if (body.scopes !== undefined && (!Array.isArray(body.scopes) || body.scopes.length === 0)) {
        return [400, { error: 'INVALID_ROLE_SCOPE' }];
      }
      const scopes = body.scopes === undefined ? ['READ_METADATA'] : body.scopes.map(String);
      if (scopes.some((s) => !s.trim())) {
        return [400, { error: 'INVALID_ROLE_SCOPE' }];
      }
      let tier = 'ROUTINE';
      if (body.accessTier !== undefined && body.accessTier !== null) {
        const normalizedTier = String(body.accessTier).trim();
        if (normalizedTier !== 'ROUTINE' && normalizedTier !== 'CONFIDENTIAL') {
          return [400, { error: 'INVALID_ROLE_SCOPE' }];
        }
        tier = normalizedTier;
      }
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
      const handleRow = await client.query(
        'SELECT mf_engagements.get_safe_viewer_handle($1::uuid) AS handle',
        [actorId],
      );
      const viewerHandle = String(handleRow.rows[0]?.handle || '');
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
        viewerHandle,
        documentVersionId: meta.documentVersionId,
      });
      await client.query('BEGIN');
      await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
      await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);
      const verMeta = await client.query(
        'SELECT project_id, sha256_digest FROM mf_engagements.document_version WHERE id = $1::uuid',
        [meta.documentVersionId],
      );
      if (verMeta.rows[0]?.project_id) {
        await client.query(
          'SELECT mf_engagements.record_watermark_trace($1, $2, $3::uuid, $4::uuid, $5, $6, $7, $8::int, $9::bool)',
          [
            bearerHash,
            rendered.alias,
            verMeta.rows[0].project_id,
            meta.documentVersionId,
            rendered.contentType,
            rendered.sha256,
            verMeta.rows[0].sha256_digest ?? null,
            meta.page,
            lockdownVerified,
          ],
        );
      }
      await client.query('COMMIT');
      return [200, {
        title: meta.title,
        revisionLabel: meta.revisionLabel,
        page: meta.page,
        pageCount: meta.pageCount,
        viewerAlias: rendered.alias,
        sha256: rendered.sha256,
        contentType: rendered.contentType,
        lockdownVerified,
        imageDataUrl: `data:image/png;base64,${rendered.bytes.toString('base64')}`,
      }];
    }

    // 13b. H6: Live-rechecked watermarked PDF stream w/ HTTP Range support (MF-125..MF-133)
    if (route === 'docs/watermark-pdf' && method === 'POST') {
      const rawTok = String(body.previewToken || '');
      if (!rawTok) return [400, { error: 'PREVIEW_TOKEN_REQUIRED' }];
      const { rows } = await client.query(
        'SELECT mf_engagements.verify_preview_page($1, $2, 1, $3::bool) AS data',
        [bearerHash, sha256Bytes(rawTok), lockdownVerified],
      );
      const meta = rows[0].data;
      if (meta?.denied) {
        await client.query('COMMIT');
        return [403, { error: meta.reason || 'PREVIEW_DENIED', code: 'PREVIEW_DENIED' }];
      }
      const verRow = await client.query(
        'SELECT synthetic_pages, project_id, sha256_digest FROM mf_engagements.document_version WHERE id = $1::uuid',
        [meta.documentVersionId],
      );
      const traceProjectId = verRow.rows[0]?.project_id ?? meta.projectId ?? null;
      if (!traceProjectId) {
        await client.query('ROLLBACK');
        return [500, { error: 'DOCUMENT_PROJECT_MISSING' }];
      }
      const pages = Array.isArray(verRow.rows[0]?.synthetic_pages) && verRow.rows[0].synthetic_pages.length
        ? verRow.rows[0].synthetic_pages.map(String)
        : [String(meta.pageText || '')];
      const handleRow = await client.query(
        'SELECT mf_engagements.get_safe_viewer_handle($1::uuid) AS handle',
        [actorId],
      );
      const viewerHandle = String(handleRow.rows[0]?.handle || '');
      const alias = buildViewerWatermarkAlias(actorId, meta.documentVersionId);
      const pdf = buildWatermarkedPdf({
        title: meta.title,
        revisionLabel: meta.revisionLabel,
        pages,
        viewerAlias: alias,
        viewerHandle,
      });
      await client.query(
        'SELECT mf_engagements.record_watermark_trace($1, $2, $3::uuid, $4::uuid, $5, $6, $7, 1, $8::bool)',
        [
          bearerHash,
          alias,
          traceProjectId,
          meta.documentVersionId,
          'application/pdf',
          pdf.sha256,
          verRow.rows[0]?.sha256_digest ?? null,
          lockdownVerified,
        ],
      );
      await client.query('COMMIT');

      const rangeInfo = parseByteRangeHeader(String(headers.range || ''), pdf.bytes.byteLength);
      if (rangeInfo.hasRange && !rangeInfo.satisfiable) {
        return [416, Buffer.alloc(0), {
          'content-type': 'application/pdf',
          'content-range': `bytes */${pdf.bytes.byteLength}`,
          'accept-ranges': 'bytes',
        }];
      }
      if (rangeInfo.hasRange && rangeInfo.satisfiable) {
        const slice = pdf.bytes.subarray(rangeInfo.start, rangeInfo.end + 1);
        return [206, slice, {
          'content-type': 'application/pdf',
          'content-range': `bytes ${rangeInfo.start}-${rangeInfo.end}/${pdf.bytes.byteLength}`,
          'content-length': String(slice.byteLength),
          'accept-ranges': 'bytes',
          'x-mf-watermark-alias': alias,
          'x-mf-derivative-sha256': pdf.sha256,
        }];
      }
      return [200, pdf.bytes, {
        'content-type': 'application/pdf',
        'content-length': String(pdf.bytes.byteLength),
        'accept-ranges': 'bytes',
        'x-mf-watermark-alias': alias,
        'x-mf-derivative-sha256': pdf.sha256,
      }];
    }

    // 13c. H6: Leak-response drill — owner-only fresh-MFA trace attribution reveal
    if (route === 'docs/reveal-trace' && method === 'POST') {
      if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
      const traceAlias = String(body.traceAlias || '').trim();
      if (traceAlias.length < 6 || traceAlias.length > 64) return [400, { error: 'INVALID_TRACE_ALIAS' }];
      const { rows } = await client.query(
        'SELECT mf_engagements.reveal_watermark_trace($1, $2::uuid, $3) AS data',
        [bearerHash, body.projectId, traceAlias],
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    // 13d. H6: Safe Exam Browser .seb plist config & single-use handoff (R33)
    if (route === 'seb/config' && method === 'GET') {
      const projectId = params.get('projectId') || '';
      if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
      const mode = process.env.MANFUND_ENV || process.env.MANFUND_MODE || 'local-synthetic';
      const origin = resolveSebOrigin(mode, requestUrl);
      if (!origin) {
        await client.query('ROLLBACK');
        return [503, { error: 'PUBLIC_ORIGIN_REQUIRED' }];
      }
      const allowedRes = await client.query(
        `SELECT (
           EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = $1::uuid AND p.owner_id = $2::uuid)
           OR EXISTS (SELECT 1 FROM mf_engagements.project_member_role r WHERE r.project_id = $1::uuid AND r.member_id = $2::uuid AND r.status = 'ACTIVE')
           OR EXISTS (
             SELECT 1 FROM mf_assessments.room_invite ri
             JOIN mf_assessments.assessment_task t ON t.id = ri.task_id
             JOIN mf_opportunities.opportunity o ON o.id = t.opportunity_id
             WHERE o.project_id = $1::uuid AND (ri.applicant_id = $2::uuid OR ri.owner_id = $2::uuid)
               AND ri.expires_at > pg_catalog.clock_timestamp()
           )
         ) AS allowed`,
        [projectId, actorId],
      );
      if (!allowedRes.rows[0]?.allowed) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const startUrl = `${origin.replace(/\/+$/, '')}/vault?project=${projectId}&seb=1`;
      const seb = buildSebConfig({
        startUrl,
        allowedOrigins: resolveSebAllowedOrigins(origin),
        browserExamKeySeed: process.env.MANFUND_LOCKDOWN_BROWSER_EXAM_KEY || '',
      });
      await client.query('COMMIT');
      return [200, seb.xml, {
        'content-type': 'application/xml; charset=utf-8',
        'content-disposition': `attachment; filename="manfund-vault-${projectId.slice(0, 8)}.seb"`,
        'x-mf-seb-config-key': seb.configKey,
      }];
    }

    if (route === 'seb/handoff' && method === 'POST') {
      if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
      const purpose = String(body.purpose || 'VAULT_PREVIEW').toUpperCase();
      const mode = process.env.MANFUND_ENV || process.env.MANFUND_MODE || 'local-synthetic';
      const origin = resolveSebOrigin(mode, requestUrl);
      if (!origin) {
        await client.query('ROLLBACK');
        return [503, { error: 'PUBLIC_ORIGIN_REQUIRED' }];
      }
      const startUrl = `${origin.replace(/\/+$/, '')}/vault?project=${body.projectId}&seb=1`;
      const seb = buildSebConfig({
        startUrl,
        allowedOrigins: resolveSebAllowedOrigins(origin),
        browserExamKeySeed: process.env.MANFUND_LOCKDOWN_BROWSER_EXAM_KEY || '',
      });
      const handoff = createSebHandoffToken({ ttlSeconds: Number(body.ttlSeconds || 180) });
      const { rows } = await client.query(
        'SELECT mf_engagements.issue_seb_handoff_token($1, $2::uuid, $3, $4, $5, $6, $7::int) AS data',
        [bearerHash, body.projectId, handoff.tokenHash, seb.configKey, handoff.nonce, purpose, handoff.ttlSeconds],
      );
      await client.query('COMMIT');
      const launchSecret = resolveSebLaunchSecret(mode);
      const signedLaunch = launchSecret
        ? signSebConfigLaunchToken({ projectId: body.projectId, actorId, ttlSeconds: handoff.ttlSeconds, secret: launchSecret })
        : null;
      const configDownloadPath = signedLaunch
        ? `/api/proxy/engagements/seb/config?projectId=${body.projectId}&launchToken=${encodeURIComponent(signedLaunch.token)}`
        : `/api/proxy/engagements/seb/config?projectId=${body.projectId}`;
      let launchUri = null;
      try {
        launchUri = buildSebLaunchUri(`${origin.replace(/\/+$/, '')}${configDownloadPath}`);
      } catch {
        launchUri = null;
      }
      return [201, {
        ...rows[0].data,
        handoffToken: handoff.rawToken,
        nonce: handoff.nonce,
        configKey: seb.configKey,
        configDownloadPath,
        launchUri,
        device: detectLockdownDeviceSupport(rawUserAgent),
      }];
    }

    if (route === 'seb/handoff/consume' && method === 'POST') {
      if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
      const rawTok = String(body.handoffToken || '').trim();
      const configKeyHash = String(body.configKeyHash || '').trim().toLowerCase();
      if (!rawTok || !/^[a-f0-9]{64}$/.test(configKeyHash)) {
        return [400, { error: 'INVALID_HANDOFF_PAYLOAD' }];
      }
      const { rows } = await client.query(
        'SELECT mf_engagements.consume_seb_handoff_token($1, $2, $3::uuid, $4) AS data',
        [bearerHash, sha256Bytes(rawTok), body.projectId, configKeyHash],
      );
      await client.query('COMMIT');
      const result = rows[0].data;
      return [result?.valid ? 200 : 403, result];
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

    // 16. Complete Studio Vault routes (policy/consent, sessions, encrypted assets, NSFW gate, board, workflows, search, analytics, digest, MF-098)
    if (route.startsWith('vault/')) {
      const handled = await handleVaultCompleteRoute({
        client,
        route,
        method,
        body,
        params,
        bearerHash,
        actorId,
        lockdownVerified,
        lockdownResult,
        rawUserAgent,
      });
      if (handled) return handled;
    }

    await client.query('ROLLBACK');
    return [404, { error: 'ROUTE_NOT_FOUND' }];
  } catch (err) {
    try { await settleTx('ROLLBACK'); } catch { discard = true; }
    return mapPgError(err);
  } finally {
    // Only roll back if a transaction is still open (zero wasted round trips after COMMIT/ROLLBACK).
    if (txOpen) {
      try { await settleTx('ROLLBACK'); } catch { discard = true; }
    }
    rawClient?.release(discard);
  }
}
