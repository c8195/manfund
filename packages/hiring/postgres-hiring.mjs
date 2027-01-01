import { createHash, randomUUID } from 'node:crypto';
import { databaseIdentityGuardSql, isReleaseProfile } from '../platform/runtime-config.mjs';
import { probeVaultStorage } from '../uploads/object-storage.mjs';
import { completionRoutes, snapshotOpeningPlan } from './completion-routes.mjs';
import {
  assertOwnerDecision,
  encodeKeysetCursor,
  isWithinAvailabilityWindows,
  MANDATORY_NOTIFICATION_EVENTS,
  NOTIFICATION_EVENT_TYPES,
  parseKeysetCursor,
  projectApplicationForViewer,
  validateAvailabilityWindow,
  validateDataSharingConsent,
  validateMeetingUrl,
  validateNotificationPreference,
  validateTimezone,
} from './hiring.mjs';

const digest = value => createHash('sha256').update(value).digest();
const unavailable = [503, { error: 'HIRING_UNAVAILABLE' }];

// Explicit safe columns excluding internal_notes & advisory_suggestion (REC-13 column-level grant tightening).
const APP_SAFE_COLS = [
  'id', 'opportunity_id', 'project_id', 'owner_id', 'applicant_id', 'cover_note',
  'qualifying_basis', 'evidence_id', 'opportunity_version',
  'contact_consent_email', 'contact_consent_phone', 'consent_updated_at',
  'status', 'respectful_message', 'decision_reason', 'human_actor_id', 'version',
  'submitted_at', 'decided_at', 'created_at', 'updated_at',
].join(', ');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONNECTION_LOST_CODES = new Set(['08000', '08001', '08003', '08004', '08006', '08007', '08P01', '57P01', '57P02', '57P03']);
const PROVISIONING_CHECKS_BATCH_SQL = `
  SELECT
    ranked.id,
    ranked.vault_id AS "vaultId",
    ranked.attempt_id AS "attemptId",
    ranked.check_kind AS "checkKind",
    ranked.status,
    ranked.evidence_detail AS "evidenceDetail",
    pg_catalog.to_jsonb(ranked.probed_at) #>> '{}' AS "probedAt"
  FROM (
    SELECT
      c.id,
      c.vault_id,
      c.attempt_id,
      c.check_kind,
      c.status,
      c.evidence_detail,
      c.probed_at,
      row_number() OVER (
        PARTITION BY c.vault_id
        ORDER BY c.probed_at DESC, c.check_kind ASC
      ) AS rn
    FROM mf_vault.vault_provisioning_check c
    JOIN mf_vault.studio_vault sv ON sv.id = c.vault_id
    WHERE c.vault_id = ANY($1::uuid[])
      AND sv.owner_id = $2::uuid
  ) ranked
  WHERE ranked.rn <= 20
  ORDER BY ranked.vault_id ASC, ranked.probed_at DESC, ranked.check_kind ASC
`;

class Denied extends Error {
  constructor(code, status = 400, extra = null) {
    super(code);
    this.status = status;
    this.extra = extra;
  }
}

/**
 * PostgreSQL RLS-backed adapter for B06 applications, delegated coordinators & inbox responders,
 * availability windows, interviews, keyset inquiries with delivery/read states, notification
 * preferences/inbox, transactional email outbox, owner-only Studio Vault creation, and step-up MFA.
 */
export async function postgresHiring(pool, request) {
  if (!pool) return unavailable;
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_hiring, mf_vault, mf_opportunities, mf_profile, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");
    const guard = await client.query(`SELECT ${databaseIdentityGuardSql()}
      AND current_user='mf_auth'
      AND row_security_active('mf_hiring.application'::regclass)
      AND row_security_active('mf_hiring.interview_round'::regclass)
      AND row_security_active('mf_hiring.inquiry_message'::regclass)
      AND row_security_active('mf_hiring.notification_preference'::regclass)
      AND row_security_active('mf_hiring.notification_inbox'::regclass)
      AND row_security_active('mf_hiring.project_delegate'::regclass)
      AND row_security_active('mf_hiring.interviewer_availability'::regclass)
      AND row_security_active('mf_vault.studio_vault'::regclass)
      AND row_security_active('mf_vault.vault_grant'::regclass)
      AS ok`);
    if (!guard.rows[0]?.ok) throw new Denied('HIRING_UNAVAILABLE', 503);
    const result = await dispatch(client, request);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
    }
    if (error instanceof Denied) return [error.status, { error: error.message, ...(error.extra || {}) }];
    if (error?.code === '42501') return [403, { error: /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'FORBIDDEN' }];
    if (error?.code === '22023') return [400, { error: /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'INVALID_REQUEST' }];
    if (error?.code === '23P01') {
      const code = /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'CONFLICT';
      if (code === 'VERSION_CONFLICT' && request?.route === 'applications/decide' && UUID_RE.test(String(request?.body?.applicationId ?? '')) && client && !discard) {
        try {
          await client.query('BEGIN');
          await client.query('SET LOCAL search_path = pg_catalog, mf_hiring, mf_vault, mf_opportunities, mf_profile, mf_identity');
          await resolveSession(client, request.token);
          const sumRes = await client.query('SELECT mf_hiring.get_application_decision_summary($1::uuid) AS summary', [String(request.body.applicationId).trim()]);
          await client.query('COMMIT');
          const summary = sumRes.rows[0]?.summary ?? null;
          return [409, { error: code, ...(summary ? { currentDecision: summary } : {}) }];
        } catch {
          try { await client.query('ROLLBACK'); } catch { discard = true; }
        }
      }
      return [409, { error: code }];
    }
    if (error?.code === '23505') {
      if (error?.constraint === 'uq_interview_coordinator_slot') return [409, { error: 'INTERVIEW_SLOT_CONFLICT' }];
      if (error?.constraint === 'uq_active_project_delegate') return [409, { error: 'DELEGATE_ALREADY_ACTIVE' }];
      if (error?.constraint === 'uq_active_application') return [409, { error: 'ACTIVE_APPLICATION_EXISTS' }];
      if (error?.constraint === 'uq_active_data_sharing_consent') return [409, { error: 'CONSENT_ALREADY_ACTIVE' }];
      return [409, { error: 'DUPLICATE_RECORD' }];
    }
    if (error?.code === '22P02') return [400, { error: 'INVALID_IDENTIFIER' }];
    return unavailable;
  } finally {
    client?.release(discard);
  }
}

async function resolveSession(client, token) {
  if (!token) throw new Denied('SESSION_REQUIRED', 401);
  await client.query("SELECT set_config('manfund.bearer_hash',$1,true)", [digest(token).toString('hex')]);
  const sess = (await client.query('SELECT account_id FROM mf_identity.session WHERE token_sha256=$1', [digest(token)])).rows[0];
  if (!sess) throw new Denied('SESSION_REQUIRED', 401);
  const id = sess.account_id;
  await client.query("SELECT set_config('manfund.account_id',$1,true)", [id]);
  const account = (await client.query('SELECT * FROM mf_identity.account WHERE id=$1', [id])).rows[0];
  const binding = (await client.query(`SELECT s.id FROM mf_identity.session s
    JOIN mf_identity.external_identity e USING (account_id,issuer,subject,audience)
    WHERE s.account_id=$1 AND s.token_sha256=$2 AND s.revoked_at IS NULL AND s.epoch=$3
      AND s.expires_at>clock_timestamp() AND e.subject_expires_at>clock_timestamp()`,
  [id, digest(token), account?.revocation_epoch])).rows[0];
  if (!binding || account?.lifecycle_status !== 'ACTIVE') throw new Denied('SESSION_REQUIRED', 401);
  return { id, account };
}

async function enqueueNotification(client, { recipientId, eventType, title, summary, resourceRef, idempotencyKey }) {
  const res = await client.query(
    'SELECT mf_hiring.enqueue_notification($1::uuid, $2, $3, $4, $5, $6) AS enqueued',
    [recipientId, eventType, title.slice(0, 160), summary.slice(0, 400), resourceRef, idempotencyKey],
  );
  // Queue durable transactional email inside the SAME DB transaction (Mailpit outage never rolls back business state!).
  await client.query(
    'SELECT mf_hiring.enqueue_email_outbox($1, $2::uuid, $3, $4, $5, $6)',
    [`email:${idempotencyKey}`, recipientId, eventType, title.slice(0, 160), summary.slice(0, 400), resourceRef],
  );
  return Boolean(res.rows[0]?.enqueued);
}

async function recordInterviewPlanRevision(client, { applicationId, roundId, version, coordinatorId, snapshot }) {
  await client.query(
    'SELECT mf_hiring.record_interview_plan_revision($1::uuid,$2::uuid,$3::integer,$4::uuid,$5::jsonb)',
    [applicationId, roundId, version, coordinatorId, JSON.stringify(snapshot)],
  );
}

async function canCoordinateApp(client, appId, actorId) {
  const res = await client.query('SELECT mf_hiring.can_coordinate_application($1::uuid, $2::uuid) AS ok', [appId, actorId]);
  return Boolean(res.rows[0]?.ok);
}

async function canMessageApp(client, appId, actorId) {
  const res = await client.query('SELECT mf_hiring.can_message_application($1::uuid, $2::uuid) AS ok', [appId, actorId]);
  return Boolean(res.rows[0]?.ok);
}

async function hasUsableContactConsent(client, appId, recipientId, projectId, category) {
  const res = await client.query(
    `SELECT (
       mf_hiring.has_active_data_consent($1::uuid, $2::uuid, $3::uuid, 'HIRING_REVIEW', $4)
       OR mf_hiring.has_active_data_consent($1::uuid, $2::uuid, $3::uuid, 'INTERVIEW_COORDINATION', $4)
       OR (
         mf_hiring.has_active_data_consent($1::uuid, $2::uuid, $3::uuid, 'OFFER_PREPARATION', $4)
         AND EXISTS (
           SELECT FROM mf_engagements.offer ofr
           WHERE ofr.application_id = $1::uuid
             AND ofr.status IN ('DRAFT', 'ISSUED', 'ACCEPTED')
         )
       )
     ) AS ok`,
    [appId, recipientId, projectId, category],
  );
  return Boolean(res.rows[0]?.ok);
}

async function dispatch(client, { route, method = 'GET', token, body = {}, params, objectStorage = null }) {
  const query = (sql, ...args) => client.query(sql, args);
  const one = async (sql, ...args) => (await query(sql, ...args)).rows[0];
  const run = async (sql, ...args) => (await query(sql, ...args)).rows;
  const { id, account } = await resolveSession(client, token);
  const completion = await completionRoutes(client, { route, method, body, params, id }, (code, status) => { throw new Denied(code, status); });
  if (completion) return completion;

  // REC-08 / REC-09: Project-scoped delegation management (owner-only).
  if (route === 'delegates' && method === 'GET') {
    const projectId = String(params.get('projectId') ?? '').trim();
    const rows = projectId
      ? await run(
        'SELECT id, project_id, owner_id, delegate_id, scope, starts_at, expires_at, revoked_at, created_at FROM mf_hiring.project_delegate WHERE project_id=$1 ORDER BY created_at DESC LIMIT 100',
        projectId,
      )
      : await run(
        'SELECT id, project_id, owner_id, delegate_id, scope, starts_at, expires_at, revoked_at, created_at FROM mf_hiring.project_delegate ORDER BY created_at DESC LIMIT 100',
      );
    return [200, {
      delegates: rows.map(d => ({
        id: d.id,
        projectId: d.project_id,
        ownerId: d.owner_id,
        delegateId: d.delegate_id,
        scope: d.scope,
        startsAt: d.starts_at.getTime(),
        expiresAt: d.expires_at.getTime(),
        revokedAt: d.revoked_at ? d.revoked_at.getTime() : null,
      })),
    }];
  }

  if (route === 'delegates/grant' && method === 'POST') {
    const projectId = String(body.projectId ?? '').trim();
    const delegateId = String(body.delegateId ?? '').trim();
    const scope = String(body.scope ?? '').trim().toUpperCase();
    const ttlMinutes = Number(body.ttlMinutes ?? 480);
    if (!UUID_RE.test(projectId) || !UUID_RE.test(delegateId)) throw new Denied('INVALID_IDENTIFIER', 400);
    if (!['COORDINATOR', 'INBOX_RESPONDER', 'DECISION_REVIEWER'].includes(scope)) throw new Denied('INVALID_SCOPE', 400);
    if (!Number.isInteger(ttlMinutes) || ttlMinutes < 5 || ttlMinutes > 43200) throw new Denied('INVALID_TTL', 400);
    if (delegateId === id) throw new Denied('SELF_DELEGATION_DENIED', 400);
    const owns = await one('SELECT mf_hiring.is_project_owner($1::uuid, $2::uuid) AS ok', projectId, id);
    if (!owns?.ok) throw new Denied('FORBIDDEN', 403);
    const grantId = randomUUID();
    const created = await one(
      `INSERT INTO mf_hiring.project_delegate(id, project_id, owner_id, delegate_id, scope, starts_at, expires_at)
       VALUES ($1,$2,$3,$4,$5,clock_timestamp(),clock_timestamp() + make_interval(mins => $6))
       RETURNING id, project_id, delegate_id, scope, starts_at, expires_at`,
      grantId, projectId, id, delegateId, scope, ttlMinutes,
    );
    const scopeLabel = scope === 'COORDINATOR'
      ? 'interview coordinator'
      : scope === 'DECISION_REVIEWER'
        ? 'decision reviewer'
        : 'inbox responder';
    await enqueueNotification(client, {
      recipientId: delegateId,
      eventType: 'APPLICATION_STATUS',
      title: `Assigned as ${scopeLabel}`,
      summary: `Temporary project-scoped access granted until ${created.expires_at.toISOString()}.`,
      resourceRef: projectId,
      idempotencyKey: `delegate-grant:${grantId}`,
    });
    return [201, {
      id: created.id,
      projectId: created.project_id,
      delegateId: created.delegate_id,
      scope: created.scope,
      startsAt: created.starts_at.getTime(),
      expiresAt: created.expires_at.getTime(),
    }];
  }

  if (route === 'delegates/revoke' && method === 'POST') {
    const delegateGrantId = String(body.delegateGrantId ?? '').trim();
    if (!UUID_RE.test(delegateGrantId)) throw new Denied('INVALID_IDENTIFIER', 400);
    const row = await one('SELECT id, owner_id, revoked_at FROM mf_hiring.project_delegate WHERE id=$1 FOR UPDATE', delegateGrantId);
    if (!row) throw new Denied('NOT_FOUND', 404);
    if (row.owner_id !== id) throw new Denied('FORBIDDEN', 403);
    await query('UPDATE mf_hiring.project_delegate SET revoked_at=clock_timestamp() WHERE id=$1 AND revoked_at IS NULL', delegateGrantId);
    return [200, { id: delegateGrantId, revoked: true }];
  }

  // REC-08 (Cal.com pattern): Declared weekly availability windows (read-side free-busy separate from DB overlap barrier).
  if (route === 'availability' && method === 'GET') {
    const accountId = String(params.get('accountId') ?? id).trim();
    const projectId = String(params.get('projectId') ?? '').trim();
    if (!UUID_RE.test(accountId)) throw new Denied('INVALID_IDENTIFIER', 400);
    const effectiveProjectId = UUID_RE.test(projectId) ? projectId : null;
    const res = await one('SELECT mf_hiring.list_availability_windows($1::uuid, $2::uuid) AS windows', accountId, effectiveProjectId);
    return [200, { accountId, windows: Array.isArray(res?.windows) ? res.windows : [] }];
  }

  if (route === 'availability' && method === 'POST') {
    let win;
    try {
      win = validateAvailabilityWindow(body);
    } catch (e) {
      throw new Denied(e.message, 400);
    }
    const winId = randomUUID();
    const created = await one(
      `INSERT INTO mf_hiring.interviewer_availability(id, account_id, day_of_week, start_minute, end_minute, timezone, active)
       VALUES ($1,$2,$3,$4,$5,$6,true)
       RETURNING id, account_id, day_of_week, start_minute, end_minute, timezone, active`,
      winId, id, win.dayOfWeek, win.startMinute, win.endMinute, win.timezone,
    );
    return [201, {
      id: created.id,
      accountId: created.account_id,
      dayOfWeek: created.day_of_week,
      startMinute: created.start_minute,
      endMinute: created.end_minute,
      timezone: created.timezone,
      active: created.active,
    }];
  }

  // MF-083 / MF-084: List caller's applications (owner, applicant, or active delegate) via SECURITY DEFINER projection.
  if (route === 'applications' && method === 'GET') {
    const res = await one('SELECT mf_hiring.list_my_applications($1) AS apps', digest(token));
    const rows = Array.isArray(res?.apps) ? res.apps : [];
    return [200, { applications: rows.map(r => projectApplicationForViewer(r, id)) }];
  }

  // MF-083 / MF-096: Submit application (permits PROVISIONAL_PENDING_REVIEW when expert review pending!)
  if (route === 'applications/submit' && method === 'POST') {
    if (!account.age_eligible || !account.email_verified_at || !account.phone_verified_at) {
      throw new Denied('REGISTRATION_INCOMPLETE', 403);
    }
    const opportunityId = String(body.opportunityId ?? '').trim();
    const coverNote = String(body.coverNote ?? '').trim();
    const requestedBasis = String(body.qualifyingBasis ?? 'PROVISIONAL_PENDING_REVIEW').toUpperCase();
    if (!opportunityId) throw new Denied('OPPORTUNITY_REQUIRED', 400);
    if (!['CLEARED_PORTFOLIO', 'ASSESSMENT_PASS', 'PROVISIONAL_PENDING_REVIEW'].includes(requestedBasis)) {
      throw new Denied('INVALID_QUALIFYING_BASIS', 400);
    }
    const open = await one('SELECT id, project_id, project_title, title, version, craft_id FROM mf_opportunities.published_role_calls WHERE id=$1', opportunityId);
    if (!open) throw new Denied('OPPORTUNITY_NOT_OPEN', 409);
    const ownerRow = await one('SELECT mf_opportunities.published_opportunity_owner($1::uuid) AS owner_id', opportunityId);
    if (!ownerRow?.owner_id) throw new Denied('OPPORTUNITY_NOT_OPEN', 409);
    const ownerId = ownerRow.owner_id;
    if (ownerId === id) throw new Denied('SELF_APPLICATION_DENIED', 403);

    const identity = await one(`SELECT 1 WHERE EXISTS (
      SELECT FROM mf_profile.badge WHERE account_id=$1 AND tier='PERSONAL_IDENTITY'
        AND revoked_at IS NULL AND expires_at>clock_timestamp() AND nullif(btrim(verification_source),'') IS NOT NULL
    ) OR EXISTS (
      SELECT FROM mf_profile.credential WHERE account_id=$1 AND tier='VERIFIED'
        AND establishes_identity AND nullif(btrim(verified_by),'') IS NOT NULL
    ) OR EXISTS (SELECT FROM mf_hiring.qualification WHERE account_id=$1 AND kind='IDENTITY' AND status='VERIFIED' AND valid_until>clock_timestamp())`, id);
    if (!identity) throw new Denied('APPLICATION_IDENTITY_REQUIRED', 403);

    let evidence;
    if (requestedBasis === 'ASSESSMENT_PASS') {
      evidence = await one("SELECT id FROM mf_hiring.qualification WHERE account_id=$1 AND kind='ASSESSMENT' AND craft_id=$2 AND status='VERIFIED' AND valid_until>clock_timestamp() ORDER BY id LIMIT 1", id, open.craft_id);
    }
    if (requestedBasis === 'PROVISIONAL_PENDING_REVIEW') {
      evidence = await one(`SELECT a.id FROM mf_assessments.attempt a
        JOIN mf_assessments.assessment_task t ON t.id=a.task_id
        WHERE a.applicant_id=$1 AND t.opportunity_id=$2 AND t.status='OPEN'
          AND t.owner_id=$3 AND a.status='SUBMITTED' AND btrim(a.submission_summary)<>''
        ORDER BY a.id LIMIT 1`, id, open.id, ownerId);
    } else if (requestedBasis === 'CLEARED_PORTFOLIO') {
      evidence = await one(`SELECT id FROM mf_profile.portfolio_item
        WHERE account_id=$1 AND rights_declared AND preview_allowed AND scan_status<>'FLAGGED'
          AND ((reel_url IS NULL AND scan_status='CLEAN') OR (reel_url IS NOT NULL AND reference_status='APPROVED'))
        ORDER BY id LIMIT 1`, id);
    }
    if (!evidence) throw new Denied('APPLICATION_EVIDENCE_REQUIRED', 403);

    const consentEmail = body.contactConsentEmail === true;
    await query('SELECT pg_advisory_xact_lock(hashtextextended($1,87030))', open.id);
    const openingPlan = await one('SELECT rounds,closing_at FROM mf_hiring.opening_plan WHERE opportunity_id=$1 ORDER BY version DESC LIMIT 1', open.id);
    if (openingPlan?.closing_at && openingPlan.closing_at.getTime()<=Date.now()) throw new Denied('OPPORTUNITY_CLOSED',409);
    for (const round of openingPlan?.rounds ?? []) {
      if (round.requiredTaskId && !await one("SELECT id FROM mf_assessments.attempt WHERE task_id=$1 AND applicant_id=$2 AND status IN('SUBMITTED','EVALUATED','APPEALED') AND btrim(submission_summary)<>''", round.requiredTaskId, id)) throw new Denied('REQUIRED_TEST_INCOMPLETE', 409);
    }
    const consentPhone = body.contactConsentPhone === true;
    const appId = randomUUID();
    const created = await one(
      `INSERT INTO mf_hiring.application(
        id, opportunity_id, project_id, owner_id, applicant_id, cover_note, qualifying_basis, evidence_id, opportunity_version,
        contact_consent_email, contact_consent_phone, consent_updated_at, status, submitted_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$10,$11,$8,$9,clock_timestamp(),'SUBMITTED',clock_timestamp())
      RETURNING ${APP_SAFE_COLS}`,
      appId, open.id, open.project_id, ownerId, id, coverNote, requestedBasis, consentEmail, consentPhone, evidence.id, open.version,
    );
    await snapshotOpeningPlan(client, appId);
    const defaultExpiry = new Date(Date.now() + 30 * 24 * 60 * 60_000);
    if (consentEmail) {
      await query(
        `INSERT INTO mf_hiring.data_sharing_consent(id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at)
         VALUES ($1,$2,$3,$4,$5,'INTERVIEW_COORDINATION','EMAIL',clock_timestamp(),$6)
         ON CONFLICT DO NOTHING`,
        randomUUID(), appId, id, ownerId, open.project_id, defaultExpiry,
      );
    }
    if (consentPhone) {
      await query(
        `INSERT INTO mf_hiring.data_sharing_consent(id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at)
         VALUES ($1,$2,$3,$4,$5,'INTERVIEW_COORDINATION','PHONE',clock_timestamp(),$6)
         ON CONFLICT DO NOTHING`,
        randomUUID(), appId, id, ownerId, open.project_id, defaultExpiry,
      );
    }
    await enqueueNotification(client, {
      recipientId: ownerId,
      eventType: 'APPLICATION_STATUS',
      title: `New application for ${open.title}`,
      summary: `Qualifying basis: ${requestedBasis}`,
      resourceRef: appId,
      idempotencyKey: `app-submit:${appId}`,
    });
    return [201, projectApplicationForViewer({ ...created, opportunity_title: open.title, project_title: open.project_title }, id)];
  }

  // MF-096 / J13: Applicant manages scoped data-sharing consent (recipient, project, purpose, category, expiry, revocation)
  // while preserving legacy contactConsentEmail/contactConsentPhone updates.
  if (route === 'applications/consent' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    const row = await one(`SELECT ${APP_SAFE_COLS} FROM mf_hiring.application WHERE id=$1 AND applicant_id=$2 FOR UPDATE`, appId, id);
    if (!row) throw new Denied('APPLICATION_NOT_FOUND', 404);

    if (body.candidateId !== undefined && body.candidateId !== null && String(body.candidateId).trim() !== '') {
      if (String(body.candidateId).trim() !== id) throw new Denied('FORBIDDEN', 403);
    }
    if (body.projectId !== undefined && body.projectId !== null && String(body.projectId).trim() !== '') {
      const requestedProjectId = String(body.projectId).trim();
      if (!UUID_RE.test(requestedProjectId)) throw new Denied('INVALID_IDENTIFIER', 400);
      if (requestedProjectId !== row.project_id) throw new Denied('INVALID_CONSENT_PROJECT', 403);
    }

    const hasScopedFields = body.recipientId !== undefined
      || body.purpose !== undefined
      || body.category !== undefined
      || body.startsAt !== undefined
      || body.expiresAt !== undefined
      || body.consentId !== undefined
      || body.revoke === true;

    let nextEmailFlag = row.contact_consent_email;
    let nextPhoneFlag = row.contact_consent_phone;

    if (hasScopedFields) {
      if (body.revoke === true || body.consentId !== undefined) {
        const consentId = String(body.consentId ?? '').trim();
        if (!UUID_RE.test(consentId)) throw new Denied('INVALID_IDENTIFIER', 400);
        const reason = String(body.revocationReason ?? 'CANDIDATE_REVOKED').trim().slice(0, 240) || 'CANDIDATE_REVOKED';
        const target = await one(
          `SELECT id, recipient_id, category, revoked_at FROM mf_hiring.data_sharing_consent
           WHERE id=$1 AND application_id=$2 AND candidate_id=$3 FOR UPDATE`,
          consentId, appId, id,
        );
        if (!target) throw new Denied('CONSENT_NOT_FOUND', 404);
        if (target.revoked_at) throw new Denied('CONSENT_ALREADY_REVOKED', 409);
        await query(
          `UPDATE mf_hiring.data_sharing_consent
           SET revoked_at=clock_timestamp(), revoked_by=$2, revocation_reason=$3
           WHERE id=$1`,
          consentId, id, reason,
        );
        if (target.recipient_id === row.owner_id && target.category === 'EMAIL') {
          nextEmailFlag = await hasUsableContactConsent(client, appId, row.owner_id, row.project_id, 'EMAIL');
        } else if (target.recipient_id === row.owner_id && target.category === 'PHONE') {
          nextPhoneFlag = await hasUsableContactConsent(client, appId, row.owner_id, row.project_id, 'PHONE');
        }
      } else {
        const recipientId = String(body.recipientId ?? '').trim();
        if (!UUID_RE.test(recipientId)) throw new Denied('INVALID_CONSENT_RECIPIENT', 400);
        if (recipientId !== row.owner_id) {
          const activeDel = await one(
            'SELECT mf_hiring.is_active_delegate($1::uuid, $2::uuid, NULL) AS ok',
            row.project_id, recipientId,
          );
          if (!activeDel?.ok) throw new Denied('INVALID_CONSENT_RECIPIENT', 403);
        }
        let validated;
        try {
          validated = validateDataSharingConsent({
            purpose: body.purpose,
            category: body.category,
            startsAt: body.startsAt,
            expiresAt: body.expiresAt,
          });
        } catch (e) {
          throw new Denied(e.message, 400);
        }
        // Revoke any prior active grant for the exact same tuple before recording the new time-bounded grant.
        await query(
          `UPDATE mf_hiring.data_sharing_consent
           SET revoked_at=clock_timestamp(), revoked_by=$6, revocation_reason='REPLACED'
           WHERE application_id=$1 AND recipient_id=$2 AND project_id=$3
             AND purpose=$4 AND category=$5 AND revoked_at IS NULL`,
          appId, recipientId, row.project_id, validated.purpose, validated.category, id,
        );
        await query(
          `INSERT INTO mf_hiring.data_sharing_consent(
            id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          randomUUID(), appId, id, recipientId, row.project_id, validated.purpose, validated.category, validated.startsAt, validated.expiresAt,
        );
        if (recipientId === row.owner_id && validated.category === 'EMAIL') {
          nextEmailFlag = await hasUsableContactConsent(client, appId, row.owner_id, row.project_id, 'EMAIL');
        }
        if (recipientId === row.owner_id && validated.category === 'PHONE') {
          nextPhoneFlag = await hasUsableContactConsent(client, appId, row.owner_id, row.project_id, 'PHONE');
        }
      }
    } else {
      nextEmailFlag = body.contactConsentEmail === true;
      nextPhoneFlag = body.contactConsentPhone === true;
      const defaultExpiry = new Date(Date.now() + 30 * 24 * 60 * 60_000);
      if (nextEmailFlag) {
        await query(
          `UPDATE mf_hiring.data_sharing_consent
           SET revoked_at=clock_timestamp(), revoked_by=$2, revocation_reason='EXPIRED_REPLACED'
           WHERE application_id=$1 AND recipient_id=$3 AND project_id=$4
             AND purpose='INTERVIEW_COORDINATION' AND category='EMAIL'
             AND revoked_at IS NULL AND expires_at<=clock_timestamp()`,
          appId, id, row.owner_id, row.project_id,
        );
        await query(
          `INSERT INTO mf_hiring.data_sharing_consent(id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at)
           VALUES ($1,$2,$3,$4,$5,'INTERVIEW_COORDINATION','EMAIL',clock_timestamp(),$6)
           ON CONFLICT (application_id, recipient_id, project_id, purpose, category) WHERE revoked_at IS NULL DO NOTHING`,
          randomUUID(), appId, id, row.owner_id, row.project_id, defaultExpiry,
        );
      } else {
        await query(
          `UPDATE mf_hiring.data_sharing_consent
           SET revoked_at=clock_timestamp(), revoked_by=$2, revocation_reason='CANDIDATE_REVOKED'
           WHERE application_id=$1 AND recipient_id=$3 AND category='EMAIL' AND revoked_at IS NULL`,
          appId, id, row.owner_id,
        );
      }
      if (nextPhoneFlag) {
        await query(
          `UPDATE mf_hiring.data_sharing_consent
           SET revoked_at=clock_timestamp(), revoked_by=$2, revocation_reason='EXPIRED_REPLACED'
           WHERE application_id=$1 AND recipient_id=$3 AND project_id=$4
             AND purpose='INTERVIEW_COORDINATION' AND category='PHONE'
             AND revoked_at IS NULL AND expires_at<=clock_timestamp()`,
          appId, id, row.owner_id, row.project_id,
        );
        await query(
          `INSERT INTO mf_hiring.data_sharing_consent(id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at)
           VALUES ($1,$2,$3,$4,$5,'INTERVIEW_COORDINATION','PHONE',clock_timestamp(),$6)
           ON CONFLICT (application_id, recipient_id, project_id, purpose, category) WHERE revoked_at IS NULL DO NOTHING`,
          randomUUID(), appId, id, row.owner_id, row.project_id, defaultExpiry,
        );
      } else {
        await query(
          `UPDATE mf_hiring.data_sharing_consent
           SET revoked_at=clock_timestamp(), revoked_by=$2, revocation_reason='CANDIDATE_REVOKED'
           WHERE application_id=$1 AND recipient_id=$3 AND category='PHONE' AND revoked_at IS NULL`,
          appId, id, row.owner_id,
        );
      }
    }

    const updated = await one(
      `UPDATE mf_hiring.application
       SET contact_consent_email=$2, contact_consent_phone=$3, consent_updated_at=clock_timestamp(),
           version=version+1, updated_at=clock_timestamp()
       WHERE id=$1 RETURNING ${APP_SAFE_COLS}`,
      appId, nextEmailFlag, nextPhoneFlag,
    );
    const grantsRes = await run(
      `SELECT id, recipient_id, project_id, purpose, category, starts_at, expires_at, revoked_at, revocation_reason
       FROM mf_hiring.data_sharing_consent
       WHERE application_id=$1 AND candidate_id=$2
       ORDER BY created_at DESC`,
      appId, id,
    );
    const consentGrants = grantsRes.map(g => ({
      id: g.id,
      recipientId: g.recipient_id,
      projectId: g.project_id,
      purpose: g.purpose,
      category: g.category,
      startsAt: g.starts_at.getTime(),
      expiresAt: g.expires_at.getTime(),
      revokedAt: g.revoked_at ? g.revoked_at.getTime() : null,
      revocationReason: g.revocation_reason,
    }));
    return [200, projectApplicationForViewer({ ...updated, consent_grants: consentGrants }, id)];
  }

  // MF-085: Applicant withdraws own application
  if (route === 'applications/withdraw' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    const row = await one(`SELECT ${APP_SAFE_COLS} FROM mf_hiring.application WHERE id=$1 AND applicant_id=$2 FOR UPDATE`, appId, id);
    if (!row) throw new Denied('APPLICATION_NOT_FOUND', 404);
    if (['WITHDRAWN', 'REJECTED'].includes(row.status)) throw new Denied('ALREADY_CLOSED', 409);
    const updated = await one(
      `UPDATE mf_hiring.application
       SET status='WITHDRAWN', decided_at=clock_timestamp(), version=version+1, updated_at=clock_timestamp()
       WHERE id=$1 RETURNING ${APP_SAFE_COLS}`,
      appId,
    );
    await enqueueNotification(client, {
      recipientId: row.owner_id,
      eventType: 'APPLICATION_STATUS',
      title: 'Application withdrawn by candidate',
      summary: `Application ${appId.slice(0, 8)} moved to WITHDRAWN`,
      resourceRef: appId,
      idempotencyKey: `app-withdraw:${appId}:v${updated.version}`,
    });
    return [200, projectApplicationForViewer(updated, id)];
  }

  // MF-086 / MF-098 / J13: Owner or active DECISION_REVIEWER human decision with expectedVersion.
  // Automated scoring stays strictly advisory. Reconsideration preserves application.id.
  // Concurrent conflict returns 409 VERSION_CONFLICT with currentDecision so the loser sees the winning decision.
  if (route === 'applications/decide' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    const nextStatus = String(body.nextStatus ?? '').toUpperCase();
    const reconsider = body.reconsider === true;
    const reason = String(body.reason ?? '').trim();
    if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1) {
      throw new Denied('EXPECTED_VERSION_REQUIRED', 400);
    }
    const actorType = String(body.actorType ?? '').trim().toUpperCase();
    const isTruthyFlag = v => v === true || String(v ?? '').trim().toLowerCase() === 'true';
    if (
      isTruthyFlag(body.automatedOnly)
      || isTruthyFlag(body.autoDecide)
      || isTruthyFlag(body.automated)
      || isTruthyFlag(body.isAutomated)
      || ['SYSTEM', 'BOT', 'AI', 'AUTOMATED', 'AUTO', 'ML', 'ML_MODEL', 'ALGORITHM', 'SCORING_ENGINE'].includes(actorType)
    ) {
      throw new Denied('AUTOMATED_DECISION_FORBIDDEN', 403);
    }
    const row = await one(`SELECT ${APP_SAFE_COLS} FROM mf_hiring.application WHERE id=$1`, appId);
    if (!row) throw new Denied('APPLICATION_NOT_FOUND', 404);
    const isPermittedReviewer = row.owner_id === id
      || Boolean((await one('SELECT mf_hiring.can_decide_application($1::uuid, $2::uuid) AS ok', appId, id))?.ok);
    if (!isPermittedReviewer) throw new Denied('FORBIDDEN', 403);
    if (row.version !== body.expectedVersion) {
      const sumRow = await one('SELECT mf_hiring.get_application_decision_summary($1::uuid) AS summary', appId);
      const summary = sumRow?.summary ?? null;
      throw new Denied('VERSION_CONFLICT', 409, summary ? { currentDecision: summary } : null);
    }
    try {
      assertOwnerDecision({
        currentStatus: row.status,
        nextStatus,
        humanActorId: id,
        automatedOnly: false,
        reconsider,
        reason,
      });
    } catch (e) {
      const st = e.message === 'AUTOMATED_DECISION_FORBIDDEN'
        ? 403
        : e.message === 'REASON_REQUIRED'
          ? 400
          : 409;
      throw new Denied(e.message, st);
    }
    const respectfulMessage = String(body.respectfulMessage ?? '').trim();
    if (nextStatus === 'REJECTED' && respectfulMessage.length < 5) {
      throw new Denied('RESPECTFUL_MESSAGE_REQUIRED', 400);
    }
    const decRes = await one(
      'SELECT mf_hiring.decide_application($1::uuid, $2, $3::integer, $4, $5, $6, $7, $8::boolean) AS app',
      appId,
      nextStatus,
      body.expectedVersion,
      respectfulMessage,
      body.internalNotes !== undefined ? String(body.internalNotes) : null,
      body.advisorySuggestion !== undefined ? String(body.advisorySuggestion) : null,
      reason || null,
      reconsider,
    );
    const updated = decRes.app;
    return [200, projectApplicationForViewer(updated, id)];
  }

  // MF-087 / MF-088: Multi-stage interviews (owner OR active COORDINATOR delegate)
  if (route === 'interviews' && method === 'GET') {
    const appId = params.get('applicationId');
    const rows = appId
      ? await run('SELECT * FROM mf_hiring.interview_round WHERE application_id=$1 ORDER BY round_number', appId)
      : await run('SELECT * FROM mf_hiring.interview_round ORDER BY created_at DESC LIMIT 100');
    return [200, {
      rounds: rows.map(r => ({
        id: r.id, applicationId: r.application_id, roundNumber: r.round_number,
        title: r.title, interviewerLabel: r.interviewer_label,
        scheduledAt: r.scheduled_at ? r.scheduled_at.getTime() : null,
        durationMinutes: r.duration_minutes ?? 30,
        planVersion: r.plan_version,
        effectivePlanVersion: r.effective_plan_version ?? null,
        planAgreementRevision: r.plan_agreement_revision ?? null,
        coordinatorId: r.coordinator_id,
        timezone: r.timezone, meetingUrl: r.meeting_url, status: r.status,
        ...(r.owner_id === id ? { outcomeNotes: r.outcome_notes } : {}),
      })),
    }];
  }

  if (route === 'interviews/revisions' && method === 'GET') {
    const roundId = String(params.get('roundId') ?? '').trim();
    if (!roundId) throw new Denied('INTERVIEW_REQUIRED', 400);
    const rows = await run(`SELECT r.id, r.round_id, r.version, r.coordinator_id, r.snapshot, r.created_at
      FROM mf_hiring.interview_plan_revision r
      JOIN mf_hiring.interview_round ir ON ir.id=r.round_id
      WHERE r.round_id=$1 AND (ir.applicant_id=$2 OR mf_hiring.can_coordinate_application(ir.application_id, $2))
      ORDER BY r.version`, roundId, id);
    return [200, { revisions: rows.map(r => ({ id: r.id, roundId: r.round_id, version: r.version,
      coordinatorId: r.coordinator_id, snapshot: r.snapshot, createdAt: r.created_at.getTime() })) }];
  }

  if (route === 'interviews/schedule' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    const roundNumber = Number(body.roundNumber);
    const title = String(body.title ?? '').trim();
    if (!appId || !Number.isInteger(roundNumber) || roundNumber < 1 || !title) {
      throw new Denied('INVALID_INTERVIEW_ROUND', 400);
    }
    let meetingUrl;
    try { meetingUrl = validateMeetingUrl(body.meetingUrl); } catch (e) { throw new Denied(e.message, 400); }
    await query('SELECT pg_advisory_xact_lock(hashtextextended($1,87031))',appId);
    const app = await one(`SELECT ${APP_SAFE_COLS} FROM mf_hiring.application WHERE id=$1`, appId);
    if (!app) throw new Denied('APPLICATION_NOT_FOUND', 404);
    if (!await canCoordinateApp(client, appId, id)) throw new Denied('FORBIDDEN', 403);
    if (['WITHDRAWN', 'REJECTED'].includes(app.status)) throw new Denied('APPLICATION_CLOSED', 409);
    if (!['SHORTLISTED', 'INTERVIEWING'].includes(app.status)) throw new Denied('SHORTLIST_REQUIRED', 409);
    const agreement = await one('SELECT revision,plan_version,rounds FROM mf_hiring.application_plan WHERE application_id=$1 ORDER BY revision DESC LIMIT 1', appId);
    const agreedRound = agreement?.plan_version > 0 ? agreement.rounds[roundNumber - 1] : null;
    if (agreement?.plan_version > 0 && (!agreedRound || agreedRound.title !== title)) throw new Denied('AGREED_PLAN_REQUIRED',409);
    if (roundNumber > 1) {
      const prior = await one('SELECT id FROM mf_hiring.interview_round WHERE application_id=$1 AND round_number=$2', appId, roundNumber - 1);
      if (agreement?.plan_version > 0) {
        const scheduled = await run("SELECT round_number FROM mf_hiring.interview_round WHERE application_id=$1 AND round_number<$2 AND status<>'CANCELLED'",appId,roundNumber);
        if (agreement.rounds.slice(0,roundNumber - 1).some((round,index)=>!round.optional && !scheduled.some(saved=>saved.round_number===index+1))) throw new Denied('PRIOR_ROUND_REQUIRED',409);
      } else if (!prior) throw new Denied('PRIOR_ROUND_REQUIRED',409);
    }

    const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
    if (scheduledAt && (typeof body.scheduledAt !== 'string' || !Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now())) {
      throw new Denied('INVALID_SCHEDULE_TIME', 400);
    }
    const durationMinutes = body.durationMinutes === undefined ? 30 : Number(body.durationMinutes);
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 180) throw new Denied('INVALID_DURATION', 400);
    let timezone;
    try {
      timezone = validateTimezone(body.timezone);
    } catch (e) {
      throw new Denied(e.message, 400);
    }

    // Optional slot-host coordinatorId must be project owner or caller (never arbitrary user ID).
    const requestedHost = body.coordinatorId ? String(body.coordinatorId).trim() : agreedRound?.evaluatorId ?? id;
    if (agreedRound && requestedHost !== agreedRound.evaluatorId) throw new Denied('AGREED_PLAN_REQUIRED',409);
    if (requestedHost !== app.owner_id && !await canCoordinateApp(client,appId,requestedHost)) throw new Denied('FORBIDDEN', 403);

    // Cal.com read-side availability check (separate from DB overlap exclusion barrier).
    if (scheduledAt) {
      const winRes = await one('SELECT mf_hiring.list_availability_windows($1::uuid, $2::uuid) AS windows', requestedHost, app.project_id);
      const windows = Array.isArray(winRes?.windows) ? winRes.windows : [];
      if (!isWithinAvailabilityWindows(windows, scheduledAt, durationMinutes)) {
        throw new Denied('OUTSIDE_AVAILABILITY_WINDOW', 409);
      }
    }

    const planVersion = 1;
    const effectivePlanVersion = agreement?.plan_version ?? 0;
    const planAgreementRevision = agreement?.revision ?? 0;
    const roundId = randomUUID();
    const round = await one(
      `INSERT INTO mf_hiring.interview_round(
        id, application_id, owner_id, applicant_id, round_number, title, interviewer_label,
        scheduled_at, duration_minutes, timezone, meeting_url, status, plan_version, coordinator_id,
        effective_plan_version, plan_agreement_revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      roundId, appId, app.owner_id, app.applicant_id, roundNumber, title,
      String(body.interviewerLabel ?? 'Hiring panel').trim() || 'Hiring panel',
      scheduledAt, durationMinutes, timezone,
      meetingUrl, scheduledAt ? 'SCHEDULED' : 'PLANNED', planVersion, requestedHost,
      effectivePlanVersion, planAgreementRevision,
    );
    await recordInterviewPlanRevision(client, {
      applicationId: appId, roundId: round.id, version: round.plan_version, coordinatorId: id,
      snapshot: { roundNumber: round.round_number, title: round.title, interviewerLabel: round.interviewer_label,
        scheduledAt: round.scheduled_at, durationMinutes: round.duration_minutes, timezone: round.timezone, meetingUrl: round.meeting_url, status: round.status, hostId: requestedHost, actedBy: id,
        effectivePlanVersion, planAgreementRevision },
    });
    await enqueueNotification(client, {
      recipientId: app.applicant_id,
      eventType: 'INTERVIEW_SCHEDULED',
      title: `Interview round ${roundNumber}: ${title}`,
      summary: meetingUrl ? 'Approved external meeting link attached.' : 'Round planned.',
      resourceRef: appId,
      idempotencyKey: `round:${roundId}:v${planVersion}`,
    });
    return [201, {
      id: round.id, applicationId: round.application_id, roundNumber: round.round_number,
      title: round.title, meetingUrl: round.meeting_url, status: round.status,
      timezone: round.timezone,
      scheduledAt: round.scheduled_at ? round.scheduled_at.getTime() : null,
      durationMinutes: round.duration_minutes,
      coordinatorId: round.coordinator_id,
      planVersion: round.plan_version,
      effectivePlanVersion: round.effective_plan_version,
      planAgreementRevision: round.plan_agreement_revision,
    }];
  }

  if (route === 'interviews/cancel' && method === 'POST') {
    const roundId = String(body.roundId ?? '').trim();
    const expected = Number(body.planVersion);
    if (!Number.isInteger(expected) || expected < 1) throw new Denied('PLAN_VERSION_REQUIRED', 400);
    const row = await one('SELECT * FROM mf_hiring.interview_round WHERE id=$1 FOR UPDATE', roundId);
    if (!row) throw new Denied('INTERVIEW_NOT_FOUND', 404);
    if (!await canCoordinateApp(client, row.application_id, id)) throw new Denied('FORBIDDEN', 403);
    if (row.status === 'CANCELLED') return [200, { id: row.id, status: row.status, planVersion: row.plan_version }];
    if (expected !== row.plan_version) throw new Denied('PLAN_VERSION_CONFLICT', 409);
    const updated = await one(`UPDATE mf_hiring.interview_round
      SET status='CANCELLED', plan_version=plan_version+1, updated_at=clock_timestamp()
      WHERE id=$1 RETURNING *`, roundId);
    await recordInterviewPlanRevision(client, {
      applicationId: updated.application_id, roundId: updated.id, version: updated.plan_version, coordinatorId: id,
      snapshot: { roundNumber: updated.round_number, title: updated.title, interviewerLabel: updated.interviewer_label,
        scheduledAt: updated.scheduled_at, durationMinutes: updated.duration_minutes, timezone: updated.timezone, meetingUrl: updated.meeting_url, status: updated.status, actedBy: id },
    });
    await enqueueNotification(client, { recipientId: row.applicant_id, eventType: 'INTERVIEW_SCHEDULED',
      title: `Interview round ${row.round_number} cancelled`, summary: 'The hiring team cancelled this round.',
      resourceRef: row.application_id, idempotencyKey: `round:${roundId}:cancel:v${updated.plan_version}` });
    return [200, { id: updated.id, status: updated.status, planVersion: updated.plan_version }];
  }

  if (route === 'interviews/reschedule' && method === 'POST') {
    const roundId = String(body.roundId ?? '').trim();
    const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
    if (!scheduledAt || typeof body.scheduledAt !== 'string' || !Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
      throw new Denied('INVALID_SCHEDULE_TIME', 400);
    }
    const row = await one('SELECT * FROM mf_hiring.interview_round WHERE id=$1 FOR UPDATE', roundId);
    if (!row) throw new Denied('INTERVIEW_NOT_FOUND', 404);
    if (!await canCoordinateApp(client, row.application_id, id)) throw new Denied('FORBIDDEN', 403);
    const appRow = await one(`SELECT project_id, status FROM mf_hiring.application WHERE id=$1`, row.application_id);
    if (appRow && ['WITHDRAWN', 'REJECTED'].includes(appRow.status)) throw new Denied('APPLICATION_CLOSED', 409);
    if (row.status === 'CANCELLED') throw new Denied('INTERVIEW_CANCELLED', 409);
    const expected = Number(body.planVersion);
    if (!Number.isInteger(expected) || expected !== row.plan_version) throw new Denied('PLAN_VERSION_CONFLICT', 409);
    const durationMinutes = body.durationMinutes === undefined ? row.duration_minutes : Number(body.durationMinutes);
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 180) throw new Denied('INVALID_DURATION', 400);
    let timezone = row.timezone;
    if (body.timezone !== undefined) {
      try {
        timezone = validateTimezone(body.timezone);
      } catch (e) {
        throw new Denied(e.message, 400);
      }
    }
    if (appRow) {
      const winRes = await one('SELECT mf_hiring.list_availability_windows($1::uuid, $2::uuid) AS windows', row.coordinator_id, appRow.project_id);
      const windows = Array.isArray(winRes?.windows) ? winRes.windows : [];
      if (!isWithinAvailabilityWindows(windows, scheduledAt, durationMinutes)) {
        throw new Denied('OUTSIDE_AVAILABILITY_WINDOW', 409);
      }
    }
    const updated = await one(`UPDATE mf_hiring.interview_round
      SET scheduled_at=$2, duration_minutes=$3, timezone=$4, status='SCHEDULED', plan_version=plan_version+1, updated_at=clock_timestamp()
      WHERE id=$1 RETURNING *`, roundId, scheduledAt, durationMinutes, timezone);
    await recordInterviewPlanRevision(client, {
      applicationId: updated.application_id, roundId: updated.id, version: updated.plan_version, coordinatorId: id,
      snapshot: { roundNumber: updated.round_number, title: updated.title, interviewerLabel: updated.interviewer_label,
        scheduledAt: updated.scheduled_at, durationMinutes: updated.duration_minutes, timezone: updated.timezone, meetingUrl: updated.meeting_url, status: updated.status, actedBy: id,
        effectivePlanVersion: updated.effective_plan_version ?? null, planAgreementRevision: updated.plan_agreement_revision ?? null },
    });
    await enqueueNotification(client, { recipientId: row.applicant_id, eventType: 'INTERVIEW_SCHEDULED',
      title: `Interview round ${row.round_number} rescheduled`, summary: 'The hiring team changed the interview time.',
      resourceRef: row.application_id, idempotencyKey: `round:${roundId}:reschedule:v${updated.plan_version}` });
    return [200, { id: updated.id, applicationId: updated.application_id, status: updated.status, timezone: updated.timezone, planVersion: updated.plan_version, effectivePlanVersion: updated.effective_plan_version ?? null, planAgreementRevision: updated.plan_agreement_revision ?? null, durationMinutes: updated.duration_minutes, scheduledAt: updated.scheduled_at.getTime() }];
  }

  // MF-097 / REC-14: Keyset-paginated inquiry inbox with owner, applicant, or active INBOX_RESPONDER delegate.
  if (route === 'messages' && method === 'GET') {
    const appId = String(params.get('applicationId') ?? '').trim();
    if (!appId) throw new Denied('APPLICATION_REQUIRED', 400);
    if (!await canMessageApp(client, appId, id)) throw new Denied('FORBIDDEN', 403);
    const limit = Math.min(Math.max(Number(params.get('limit') ?? 30) || 30, 1), 100);
    let cursor;
    try { cursor = parseKeysetCursor(params.get('cursor')); } catch (e) { throw new Denied(e.message, 400); }
    const rows = cursor
      ? await run(
        `SELECT id, application_id, sender_id, body, created_at, delivered_at, read_at
         FROM mf_hiring.inquiry_message
         WHERE application_id=$1 AND (created_at, id) < ($2::timestamptz, $3::uuid)
         ORDER BY created_at DESC, id DESC LIMIT $4`,
        appId, cursor.timestamp, cursor.id, limit + 1,
      )
      : await run(
        `SELECT id, application_id, sender_id, body, created_at, delivered_at, read_at
         FROM mf_hiring.inquiry_message
         WHERE application_id=$1
         ORDER BY created_at DESC, id DESC LIMIT $2`,
        appId, limit + 1,
      );
    const hasMore = rows.length > limit;
    const pageDesc = hasMore ? rows.slice(0, limit) : rows;
    const oldest = pageDesc[pageDesc.length - 1];
    const nextCursor = hasMore && oldest ? encodeKeysetCursor(oldest.created_at.getTime(), oldest.id) : null;
    const ordered = [...pageDesc].reverse();
    return [200, {
      messages: ordered.map(m => ({
        id: m.id,
        applicationId: m.application_id,
        senderId: m.sender_id,
        body: m.body,
        mine: m.sender_id === id,
        createdAt: m.created_at.getTime(),
        deliveredAt: m.delivered_at ? m.delivered_at.getTime() : null,
        readAt: m.read_at ? m.read_at.getTime() : null,
      })),
      nextCursor,
    }];
  }

  if (route === 'messages/send' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    const text = String(body.body ?? '').trim();
    if (!appId || !text || text.length > 2000) throw new Denied('INVALID_MESSAGE', 400);
    if (!await canMessageApp(client, appId, id)) throw new Denied('FORBIDDEN', 403);
    const app = await one(`SELECT ${APP_SAFE_COLS} FROM mf_hiring.application WHERE id=$1`, appId);
    if (!app) throw new Denied('FORBIDDEN', 403);
    const msgId = body.requestId === undefined ? randomUUID() : body.requestId;
    if (typeof msgId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(msgId)) {
      throw new Denied('INVALID_REQUEST_ID');
    }
    const msg = await one(
      'INSERT INTO mf_hiring.inquiry_message(id, application_id, sender_id, owner_id, applicant_id, body, delivered_at) VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp()) ON CONFLICT (id) DO NOTHING RETURNING *',
      msgId, appId, id, app.owner_id, app.applicant_id, text,
    );
    if (!msg) {
      const previous = await one('SELECT * FROM mf_hiring.inquiry_message WHERE id=$1 AND sender_id=$2 AND application_id=$3', msgId, id, appId);
      if (!previous || previous.body !== text) throw new Denied('MESSAGE_REQUEST_CONFLICT', 409);
      return [201, messageReceipt(previous)];
    }
    const recipient = id === app.applicant_id ? app.owner_id : app.applicant_id;
    await enqueueNotification(client, {
      recipientId: recipient,
      eventType: 'INQUIRY_MESSAGE',
      title: 'New inquiry message',
      summary: 'Open your application to read the message.',
      resourceRef: appId,
      idempotencyKey: `msg:${msgId}`,
    });
    return [201, messageReceipt(msg)];
  }

  // REC-14: Separate read-receipt action (never confuses sent, delivered, and read).
  if (route === 'messages/read' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    if (!UUID_RE.test(appId)) throw new Denied('APPLICATION_REQUIRED', 400);
    if (!await canMessageApp(client, appId, id)) throw new Denied('FORBIDDEN', 403);
    const res = await query(
      `UPDATE mf_hiring.inquiry_message SET read_at=clock_timestamp()
       WHERE application_id=$1 AND sender_id<>$2 AND read_at IS NULL`,
      appId, id,
    );
    return [200, { applicationId: appId, markedRead: res.rowCount ?? 0 }];
  }

  // MF-052 / MF-166 / REC-14: Keyset-paginated notification preferences & inbox.
  if (route === 'notifications' && method === 'GET') {
    const limit = Math.min(Math.max(Number(params.get('limit') ?? 20) || 20, 1), 100);
    let cursor;
    try { cursor = parseKeysetCursor(params.get('cursor')); } catch (e) { throw new Denied(e.message, 400); }
    const prefs = await run('SELECT event_type, in_app, email, mandatory FROM mf_hiring.notification_preference WHERE account_id=$1', id);
    const prefMap = new Map(prefs.map(p => [p.event_type, p]));
    const normalizedPrefs = NOTIFICATION_EVENT_TYPES.map(ev => {
      const existing = prefMap.get(ev);
      const mandatory = MANDATORY_NOTIFICATION_EVENTS.has(ev);
      return {
        eventType: ev,
        inApp: mandatory ? true : (existing ? existing.in_app : true),
        email: mandatory ? true : (existing ? existing.email : true),
        mandatory,
      };
    });
    const rows = cursor
      ? await run(
        `SELECT id, event_type, title, summary, resource_ref, metadata, read_at, created_at
         FROM mf_hiring.notification_inbox
         WHERE recipient_id=$1 AND (created_at, id) < ($2::timestamptz, $3::uuid)
         ORDER BY created_at DESC, id DESC LIMIT $4`,
        id, cursor.timestamp, cursor.id, limit + 1,
      )
      : await run(
        `SELECT id, event_type, title, summary, resource_ref, metadata, read_at, created_at
         FROM mf_hiring.notification_inbox
         WHERE recipient_id=$1
         ORDER BY created_at DESC, id DESC LIMIT $2`,
        id, limit + 1,
      );
    const hasMore = rows.length > limit;
    const inbox = hasMore ? rows.slice(0, limit) : rows;
    const oldest = inbox[inbox.length - 1];
    return [200, {
      preferences: normalizedPrefs,
      inbox: inbox.map(n => ({
        id: n.id, eventType: n.event_type, title: n.title, summary: n.summary,
        resourceRef: n.resource_ref, metadata: n.metadata ?? {},
        readAt: n.read_at ? n.read_at.getTime() : null, createdAt: n.created_at.getTime(),
      })),
      nextCursor: hasMore && oldest ? encodeKeysetCursor(oldest.created_at.getTime(), oldest.id) : null,
    }];
  }

  // REC-09 (Zulip/Discourse pattern): Live permission recheck before opening a notification target!
  if (route === 'notifications/open' && method === 'GET') {
    const notifId = String(params.get('notificationId') ?? '').trim();
    if (!UUID_RE.test(notifId)) throw new Denied('INVALID_NOTIFICATION', 400);
    const n = await one(
      'SELECT id, event_type, title, summary, resource_ref, read_at, created_at FROM mf_hiring.notification_inbox WHERE id=$1 AND recipient_id=$2',
      notifId, id,
    );
    if (!n) throw new Denied('NOT_FOUND', 404);
    if (n.event_type === 'INQUIRY_MESSAGE' && UUID_RE.test(n.resource_ref)) {
      if (!await canMessageApp(client, n.resource_ref, id)) throw new Denied('DELEGATE_REVOKED', 403);
    } else if (n.event_type === 'INTERVIEW_SCHEDULED' && UUID_RE.test(n.resource_ref)) {
      const appCheck = await one('SELECT applicant_id FROM mf_hiring.application WHERE id=$1', n.resource_ref);
      if (appCheck) {
        if (appCheck.applicant_id !== id && !await canCoordinateApp(client, n.resource_ref, id)) {
          throw new Denied('DELEGATE_REVOKED', 403);
        }
      } else {
        const offerAllowed = await one('SELECT mf_hiring.can_view_offer($1::uuid, $2::uuid) AS ok', n.resource_ref, id);
        if (!offerAllowed?.ok) {
          throw new Denied('DELEGATE_REVOKED', 403);
        }
      }
    } else if (n.event_type === 'APPLICATION_STATUS' && UUID_RE.test(n.resource_ref)) {
      if (String(n.title ?? '').startsWith('Assigned as ')) {
        const titleStr = String(n.title ?? '');
        const expectedScope = titleStr.includes('interview coordinator')
          ? 'COORDINATOR'
          : titleStr.includes('decision reviewer')
            ? 'DECISION_REVIEWER'
            : titleStr.includes('inbox responder')
              ? 'INBOX_RESPONDER'
              : null;
        const stillAssigned = await one(
          'SELECT (mf_hiring.is_project_owner($1::uuid, $2::uuid) OR mf_hiring.is_active_delegate($1::uuid, $2::uuid, $3::text)) AS ok',
          n.resource_ref,
          id,
          expectedScope,
        );
        if (!stillAssigned?.ok) {
          throw new Denied('DELEGATE_REVOKED', 403);
        }
      } else {
        const appRow = await one('SELECT applicant_id, owner_id, project_id FROM mf_hiring.application WHERE id=$1', n.resource_ref);
        if (!appRow) {
          throw new Denied('DELEGATE_REVOKED', 403);
        }
        if (appRow.applicant_id !== id && appRow.owner_id !== id) {
          const delegateOk = await one('SELECT mf_hiring.is_active_delegate($1::uuid, $2::uuid, NULL) AS ok', appRow.project_id, id);
          if (!delegateOk?.ok) {
            throw new Denied('DELEGATE_REVOKED', 403);
          }
        }
      }
    }
    const isOfferNotif = n.event_type === 'INTERVIEW_SCHEDULED'
      && UUID_RE.test(n.resource_ref)
      && String(n.title ?? '').startsWith('Offer issued for ');
    return [200, {
      id: n.id,
      eventType: n.event_type,
      title: n.title,
      summary: n.summary,
      resourceRef: n.resource_ref,
      targetPath: isOfferNotif
        ? `/offers/${encodeURIComponent(n.resource_ref)}`
        : UUID_RE.test(n.resource_ref) && ['INQUIRY_MESSAGE', 'INTERVIEW_SCHEDULED'].includes(n.event_type)
          ? `/applications?app=${encodeURIComponent(n.resource_ref)}&step=${n.event_type === 'INQUIRY_MESSAGE' ? 'messages' : 'interviews'}`
          : '/applications',
    }];
  }

  if (route === 'notifications/preferences' && method === 'POST') {
    let validated;
    try {
      validated = validateNotificationPreference({
        eventType: String(body.eventType ?? ''),
        inApp: body.inApp,
        email: body.email,
      });
    } catch (e) {
      throw new Denied(e.message, 400);
    }
    await query(
      `INSERT INTO mf_hiring.notification_preference(account_id, event_type, in_app, email, mandatory, updated_at)
       VALUES ($1,$2,$3,$4,$5,clock_timestamp())
       ON CONFLICT (account_id, event_type) DO UPDATE SET
         in_app=EXCLUDED.in_app, email=EXCLUDED.email, mandatory=EXCLUDED.mandatory, updated_at=clock_timestamp()`,
      id, validated.eventType, validated.inApp, validated.email, validated.mandatory,
    );
    return [200, validated];
  }

  if (route === 'notifications/read' && method === 'POST') {
    const notifId = String(body.notificationId ?? '').trim();
    if (!notifId) throw new Denied('INVALID_NOTIFICATION', 400);
    const updated = await one('UPDATE mf_hiring.notification_inbox SET read_at=clock_timestamp() WHERE id=$1 AND recipient_id=$2 RETURNING id, read_at', notifId, id);
    if (!updated) throw new Denied('NOT_FOUND', 404);
    return [200, { id: updated.id, readAt: updated.read_at.getTime() }];
  }

  // MF-119 / MF-121 / MF-037 / MF-122 / MF-124 / P0-01 / Findings #02, #04, #05, #06 / J28
  if (route === 'vault' && method === 'GET') {
    const releaseMode = isReleaseProfile(process.env);
    const storageConfigured = Boolean(objectStorage?.enabled === true);
    const operatorWarnings = releaseMode && !storageConfigured ? ['VAULT_STORAGE_NOT_CONFIGURED'] : [];
    const res = await one('SELECT mf_vault.list_my_vaults($1) AS vaults', digest(token));
    const vaults = Array.isArray(res?.vaults) ? res.vaults : [];
    const ownedVaultIds = [...new Set(
      vaults
        .filter((v) => v?.isOwner === true && typeof v?.id === 'string' && UUID_RE.test(v.id))
        .map((v) => v.id),
    )];
    const ownedIdSet = new Set(ownedVaultIds);
    const checksByVaultId = new Map();
    let checksUnavailable = false;
    if (ownedVaultIds.length > 0) {
      await client.query('SAVEPOINT mf_vault_checks_batch');
      try {
        const rows = await run(PROVISIONING_CHECKS_BATCH_SQL, ownedVaultIds, id);
        await client.query('RELEASE SAVEPOINT mf_vault_checks_batch');
        for (const r of rows) {
          if (!r || !ownedIdSet.has(r.vaultId)) continue;
          let list = checksByVaultId.get(r.vaultId);
          if (!list) {
            list = [];
            checksByVaultId.set(r.vaultId, list);
          }
          list.push({
            id: r.id,
            attemptId: r.attemptId ?? null,
            checkKind: r.checkKind,
            status: r.status,
            evidenceDetail: r.evidenceDetail,
            probedAt: r.probedAt instanceof Date ? r.probedAt.toISOString() : r.probedAt,
          });
        }
      } catch (err) {
        if (CONNECTION_LOST_CODES.has(err?.code)) throw err;
        await client.query('ROLLBACK TO SAVEPOINT mf_vault_checks_batch');
        await client.query('RELEASE SAVEPOINT mf_vault_checks_batch');
        checksUnavailable = true;
      }
    }
    let hasAnyChecks = false;
    let hasUnavailableOwned = false;
    const enriched = vaults.map((v) => {
      if (v?.isOwner !== true) return v;
      if (typeof v?.id !== 'string' || !UUID_RE.test(v.id) || checksUnavailable) {
        hasUnavailableOwned = true;
        return {
          ...v,
          provisioningChecks: null,
          provisioningChecksStatus: 'unavailable',
          provisioningChecksError: 'PROVISIONING_CHECKS_UNAVAILABLE',
        };
      }
      const checks = checksByVaultId.get(v.id) ?? [];
      if (checks.length > 0) {
        hasAnyChecks = true;
        return {
          ...v,
          provisioningChecks: checks,
          provisioningChecksStatus: 'available',
        };
      }
      return {
        ...v,
        provisioningChecks: [],
        provisioningChecksStatus: 'never_checked',
      };
    });
    const topChecksStatus = ownedVaultIds.length === 0 && !hasUnavailableOwned
      ? 'none'
      : hasUnavailableOwned
        ? 'unavailable'
        : hasAnyChecks
          ? 'available'
          : 'never_checked';
    return [200, {
      vaults: enriched,
      provisioningChecksStatus: topChecksStatus,
      ...(hasUnavailableOwned ? { provisioningChecksError: 'PROVISIONING_CHECKS_UNAVAILABLE' } : {}),
      storageStatus: {
        configured: storageConfigured,
        mode: objectStorage?.mode ?? 'pg-fallback',
        releaseMode,
      },
      operatorWarnings,
    }];
  }

  if (route === 'vault/create' && method === 'POST') {
    const projectId = String(body.projectId ?? '').trim();
    if (!projectId) throw new Denied('PROJECT_REQUIRED', 400);
    const rawAttemptId = body.attemptId === undefined || body.attemptId === null || String(body.attemptId).trim() === ''
      ? null
      : String(body.attemptId).trim();
    if (rawAttemptId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawAttemptId)) {
      throw new Denied('INVALID_ATTEMPT_ID', 400);
    }
    const recheck = body.recheck === true;
    // P0-01 / Finding #04: Independently verify private storage fixture, contents & boundary on the server.
    // Missing object (null/404), wrong content, timeout, or exposed boundary NEVER promote to READY.
    const releaseMode = isReleaseProfile(process.env);
    let storageProbe = {
      reachable: false,
      ready: false,
      contentMatched: false,
      privateBoundaryVerified: false,
      reason: 'STORAGE_NOT_CONFIGURED',
    };
    let serverStorageOk = false;
    if (objectStorage?.enabled === true) {
      storageProbe = await probeVaultStorage(objectStorage);
      serverStorageOk = storageProbe.ready === true;
    } else if (!releaseMode) {
      const rlsProbe = await one("SELECT row_security_active('mf_uploads.media_object'::regclass) AS ok");
      const rlsOk = Boolean(rlsProbe?.ok);
      storageProbe = {
        reachable: rlsOk,
        ready: rlsOk,
        contentMatched: rlsOk,
        privateBoundaryVerified: rlsOk,
        reason: rlsOk ? 'LOCAL_PG_FALLBACK_RLS_OK' : 'LOCAL_PG_FALLBACK_RLS_FAILED',
      };
      serverStorageOk = rlsOk;
    }
    const rlsAccessProbe = await one(
      `SELECT (row_security_active('mf_vault.studio_vault'::regclass)
           AND row_security_active('mf_vault.vault_grant'::regclass)) AS ok`,
    );
    const serverAccessOk = Boolean(rlsAccessProbe?.ok);
    const effectiveStorageOk = serverStorageOk && (releaseMode ? true : body.storagePolicyOk !== false);
    const effectiveAccessOk = serverAccessOk && (releaseMode ? true : body.accessPolicyOk !== false);
    const res = await one(
      'SELECT mf_vault.create_vault($1, $2::uuid, $3, $4, $5::uuid, $6::boolean) AS result',
      digest(token), projectId, effectiveStorageOk, effectiveAccessOk, rawAttemptId, recheck,
    );
    return [201, {
      ...res.result,
      storageProbe: {
        reachable: storageProbe.reachable,
        ready: storageProbe.ready,
        contentMatched: storageProbe.contentMatched,
        privateBoundaryVerified: storageProbe.privateBoundaryVerified,
        reason: storageProbe.reason,
      },
    }];
  }

  if (route === 'vault/grant' && method === 'POST') {
    const vaultId = String(body.vaultId ?? '').trim();
    const granteeId = String(body.granteeId ?? '').trim();
    const scope = String(body.scope ?? '').trim().toUpperCase();
    const ttlMinutes = Number(body.ttlMinutes ?? 60);
    if (!vaultId || !granteeId || !scope) throw new Denied('INVALID_GRANT', 400);
    const res = await one(
      'SELECT mf_vault.grant_temp_access($1, $2::uuid, $3::uuid, $4, $5::integer) AS result',
      digest(token), vaultId, granteeId, scope, Math.round(ttlMinutes),
    );
    return [201, res.result];
  }

  if (route === 'vault/revoke' && method === 'POST') {
    const grantId = String(body.grantId ?? '').trim();
    if (!grantId) throw new Denied('INVALID_GRANT', 400);
    const res = await one('SELECT mf_vault.revoke_grant($1, $2::uuid) AS result', digest(token), grantId);
    return [200, res.result];
  }

  throw new Denied('NOT_FOUND', 404);
}

function messageReceipt(msg) {
  return {
    id: msg.id,
    applicationId: msg.application_id,
    senderId: msg.sender_id,
    body: msg.body,
    mine: true,
    createdAt: msg.created_at.getTime(),
    deliveredAt: msg.delivered_at ? msg.delivered_at.getTime() : null,
    readAt: msg.read_at ? msg.read_at.getTime() : null,
  };
}
