import { createHash, randomUUID } from 'node:crypto';
import {
  assertOwnerDecision,
  MANDATORY_NOTIFICATION_EVENTS,
  NOTIFICATION_EVENT_TYPES,
  projectApplicationForViewer,
  validateMeetingUrl,
  validateNotificationPreference,
} from './hiring.mjs';

const digest = value => createHash('sha256').update(value).digest();
const unavailable = [503, { error: 'HIRING_UNAVAILABLE' }];

class Denied extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

/**
 * PostgreSQL RLS-backed adapter for B06 applications, interviews, inquiries,
 * notification preferences/inbox, owner-only Studio Vault creation, temporary grants, and step-up MFA.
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
    const guard = await client.query(`SELECT current_database()='manfund_synthetic'
      AND current_user='mf_auth'
      AND row_security_active('mf_hiring.application'::regclass)
      AND row_security_active('mf_hiring.interview_round'::regclass)
      AND row_security_active('mf_hiring.inquiry_message'::regclass)
      AND row_security_active('mf_hiring.notification_preference'::regclass)
      AND row_security_active('mf_hiring.notification_inbox'::regclass)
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
    if (error instanceof Denied) return [error.status, { error: error.message }];
    if (error?.code === '42501') return [403, { error: /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'FORBIDDEN' }];
    if (error?.code === '22023') return [400, { error: /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'INVALID_REQUEST' }];
    if (error?.code === '23P01') return [409, { error: /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'CONFLICT' }];
    if (error?.code === '23505') {
      if (error?.constraint === 'uq_interview_coordinator_slot') return [409, { error: 'INTERVIEW_SLOT_CONFLICT' }];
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
  return Boolean(res.rows[0]?.enqueued);
}

async function recordInterviewPlanRevision(client, { applicationId, roundId, version, coordinatorId, snapshot }) {
  await client.query(
    'SELECT mf_hiring.record_interview_plan_revision($1::uuid,$2::uuid,$3::integer,$4::uuid,$5::jsonb)',
    [applicationId, roundId, version, coordinatorId, JSON.stringify(snapshot)],
  );
}

async function dispatch(client, { route, method = 'GET', token, body = {}, params }) {
  const query = (sql, ...args) => client.query(sql, args);
  const one = async (sql, ...args) => (await query(sql, ...args)).rows[0];
  const run = async (sql, ...args) => (await query(sql, ...args)).rows;
  const { id, account } = await resolveSession(client, token);

  // MF-083 / MF-084: List caller's applications (as applicant or project owner) via cross-RLS SECURITY DEFINER projection.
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
    // Check published & unblocked via security-barrier view + least-privilege owner helper
    const open = await one('SELECT id, project_id, project_title, title, version FROM mf_opportunities.published_role_calls WHERE id=$1', opportunityId);
    if (!open) throw new Denied('OPPORTUNITY_NOT_OPEN', 409);
    const ownerRow = await one('SELECT mf_opportunities.published_opportunity_owner($1::uuid) AS owner_id', opportunityId);
    if (!ownerRow?.owner_id) {
      throw new Denied('OPPORTUNITY_NOT_OPEN', 409);
    }
    const ownerId = ownerRow.owner_id;
    if (ownerId === id) throw new Denied('SELF_APPLICATION_DENIED', 403);

    const identity = await one(`SELECT 1 WHERE EXISTS (
      SELECT FROM mf_profile.badge WHERE account_id=$1 AND tier='PERSONAL_IDENTITY'
        AND revoked_at IS NULL AND expires_at>clock_timestamp() AND nullif(btrim(verification_source),'') IS NOT NULL
    ) OR EXISTS (
      SELECT FROM mf_profile.credential WHERE account_id=$1 AND tier='VERIFIED'
        AND establishes_identity AND nullif(btrim(verified_by),'') IS NOT NULL
    )`, id);
    if (!identity) throw new Denied('APPLICATION_IDENTITY_REQUIRED', 403);

    // A project-specific evaluation never creates a reusable assessment credential.
    let evidence;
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
    const consentPhone = body.contactConsentPhone === true;
    const appId = randomUUID();
    const created = await one(
      `INSERT INTO mf_hiring.application(
        id, opportunity_id, project_id, owner_id, applicant_id, cover_note, qualifying_basis, evidence_id, opportunity_version,
        contact_consent_email, contact_consent_phone, consent_updated_at, status, submitted_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$10,$11,$8,$9,clock_timestamp(),'SUBMITTED',clock_timestamp())
      RETURNING *`,
      appId, open.id, open.project_id, ownerId, id, coverNote, requestedBasis, consentEmail, consentPhone, evidence.id, open.version,
    );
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

  // MF-096: Applicant updates or revokes contact-sharing consent anytime
  if (route === 'applications/consent' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    const row = await one('SELECT * FROM mf_hiring.application WHERE id=$1 AND applicant_id=$2 FOR UPDATE', appId, id);
    if (!row) throw new Denied('APPLICATION_NOT_FOUND', 404);
    const updated = await one(
      `UPDATE mf_hiring.application
       SET contact_consent_email=$2, contact_consent_phone=$3, consent_updated_at=clock_timestamp(),
           version=version+1, updated_at=clock_timestamp()
       WHERE id=$1 RETURNING *`,
      appId, body.contactConsentEmail === true, body.contactConsentPhone === true,
    );
    return [200, projectApplicationForViewer(updated, id)];
  }

  // MF-085: Applicant withdraws own application
  if (route === 'applications/withdraw' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    const row = await one('SELECT * FROM mf_hiring.application WHERE id=$1 AND applicant_id=$2 FOR UPDATE', appId, id);
    if (!row) throw new Denied('APPLICATION_NOT_FOUND', 404);
    if (['WITHDRAWN', 'REJECTED'].includes(row.status)) throw new Denied('ALREADY_CLOSED', 409);
    const updated = await one(
      `UPDATE mf_hiring.application
       SET status='WITHDRAWN', decided_at=clock_timestamp(), version=version+1, updated_at=clock_timestamp()
       WHERE id=$1 RETURNING *`,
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

  // MF-086 / MF-098: Owner decision with expectedVersion, respectful message, and no automated decisions
  if (route === 'applications/decide' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    const nextStatus = String(body.nextStatus ?? '').toUpperCase();
    if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1) {
      throw new Denied('EXPECTED_VERSION_REQUIRED', 400);
    }
    const row = await one('SELECT * FROM mf_hiring.application WHERE id=$1 FOR UPDATE', appId);
    if (!row) throw new Denied('APPLICATION_NOT_FOUND', 404);
    if (row.owner_id !== id) throw new Denied('FORBIDDEN', 403);
    if (row.version !== body.expectedVersion) throw new Denied('VERSION_CONFLICT', 409);
    try {
      assertOwnerDecision({
        currentStatus: row.status,
        nextStatus,
        humanActorId: id,
        automatedOnly: body.automatedOnly === true,
      });
    } catch (e) {
      throw new Denied(e.message, e.message === 'AUTOMATED_DECISION_FORBIDDEN' ? 403 : 409);
    }
    const respectfulMessage = String(body.respectfulMessage ?? '').trim();
    if (nextStatus === 'REJECTED' && respectfulMessage.length < 5) {
      throw new Denied('RESPECTFUL_MESSAGE_REQUIRED', 400);
    }
    const updated = await one(
      `UPDATE mf_hiring.application
       SET status=$2, respectful_message=$3, internal_notes=coalesce($4, internal_notes),
           advisory_suggestion=coalesce($5, advisory_suggestion),
           human_actor_id=$6, decided_at=clock_timestamp(), version=version+1, updated_at=clock_timestamp()
       WHERE id=$1 RETURNING *`,
      appId, nextStatus, respectfulMessage,
      body.internalNotes !== undefined ? String(body.internalNotes) : null,
      body.advisorySuggestion !== undefined ? String(body.advisorySuggestion) : null,
      id,
    );
    await enqueueNotification(client, {
      recipientId: row.applicant_id,
      eventType: 'APPLICATION_STATUS',
      title: `Application status: ${nextStatus}`,
      summary: respectfulMessage || `Your application moved to ${nextStatus}.`,
      resourceRef: appId,
      idempotencyKey: `app-decide:${appId}:v${updated.version}`,
    });
    return [200, projectApplicationForViewer(updated, id)];
  }

  // MF-087 / MF-088: Multi-stage interviews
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
        coordinatorId: r.coordinator_id,
        timezone: r.timezone, meetingUrl: r.meeting_url, status: r.status, ...(r.owner_id === id ? { outcomeNotes: r.outcome_notes } : {}),
      })),
    }];
  }

  if (route === 'interviews/revisions' && method === 'GET') {
    const roundId = String(params.get('roundId') ?? '').trim();
    if (!roundId) throw new Denied('INTERVIEW_REQUIRED', 400);
    const rows = await run(`SELECT r.id, r.round_id, r.version, r.coordinator_id, r.snapshot, r.created_at
      FROM mf_hiring.interview_plan_revision r
      JOIN mf_hiring.interview_round ir ON ir.id=r.round_id
      WHERE r.round_id=$1 AND (ir.owner_id=$2 OR ir.applicant_id=$2)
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
    const app = await one('SELECT * FROM mf_hiring.application WHERE id=$1 FOR UPDATE', appId);
    if (!app) throw new Denied('APPLICATION_NOT_FOUND', 404);
    if (app.owner_id !== id) throw new Denied('FORBIDDEN', 403);
    if (['WITHDRAWN', 'REJECTED'].includes(app.status)) throw new Denied('APPLICATION_CLOSED', 409);
    if (!['SHORTLISTED', 'INTERVIEWING'].includes(app.status)) throw new Denied('SHORTLIST_REQUIRED', 409);
    if (roundNumber > 1) {
      const prior = await one('SELECT id FROM mf_hiring.interview_round WHERE application_id=$1 AND round_number=$2', appId, roundNumber - 1);
      if (!prior) throw new Denied('PRIOR_ROUND_REQUIRED', 409);
    }

    const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
    if (scheduledAt && (typeof body.scheduledAt !== 'string' || !Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now())) throw new Denied('INVALID_SCHEDULE_TIME', 400);
    const durationMinutes = body.durationMinutes === undefined ? 30 : Number(body.durationMinutes);
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 180) throw new Denied('INVALID_DURATION', 400);
    // Server always owns initial plan_version = 1 (never trust client-supplied version on create).
    const planVersion = 1;
    const roundId = randomUUID();
    const round = await one(
      `INSERT INTO mf_hiring.interview_round(
        id, application_id, owner_id, applicant_id, round_number, title, interviewer_label,
        scheduled_at, duration_minutes, timezone, meeting_url, status, plan_version, coordinator_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$3) RETURNING *`,
      roundId, appId, id, app.applicant_id, roundNumber, title,
      String(body.interviewerLabel ?? 'Hiring panel').trim() || 'Hiring panel',
      scheduledAt, durationMinutes, String(body.timezone ?? 'Asia/Kolkata').trim() || 'Asia/Kolkata',
      meetingUrl, scheduledAt ? 'SCHEDULED' : 'PLANNED', planVersion,
    );
    await recordInterviewPlanRevision(client, {
      applicationId: appId, roundId: round.id, version: round.plan_version, coordinatorId: id,
      snapshot: { roundNumber: round.round_number, title: round.title, interviewerLabel: round.interviewer_label,
        scheduledAt: round.scheduled_at, durationMinutes: round.duration_minutes, timezone: round.timezone, meetingUrl: round.meeting_url, status: round.status },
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
      scheduledAt: round.scheduled_at ? round.scheduled_at.getTime() : null,
      durationMinutes: round.duration_minutes,
      planVersion: round.plan_version,
    }];
  }

  if (route === 'interviews/cancel' && method === 'POST') {
    const roundId = String(body.roundId ?? '').trim();
    const expected = Number(body.planVersion);
    if (!Number.isInteger(expected) || expected < 1) throw new Denied('PLAN_VERSION_REQUIRED', 400);
    const row = await one('SELECT * FROM mf_hiring.interview_round WHERE id=$1 FOR UPDATE', roundId);
    if (!row) throw new Denied('INTERVIEW_NOT_FOUND', 404);
    if (row.owner_id !== id) throw new Denied('FORBIDDEN', 403);
    if (row.status === 'CANCELLED') return [200, { id: row.id, status: row.status, planVersion: row.plan_version }];
    if (expected !== row.plan_version) throw new Denied('PLAN_VERSION_CONFLICT', 409);
    const updated = await one(`UPDATE mf_hiring.interview_round
      SET status='CANCELLED', plan_version=plan_version+1, updated_at=clock_timestamp()
      WHERE id=$1 RETURNING *`, roundId);
    await recordInterviewPlanRevision(client, {
      applicationId: updated.application_id, roundId: updated.id, version: updated.plan_version, coordinatorId: id,
      snapshot: { roundNumber: updated.round_number, title: updated.title, interviewerLabel: updated.interviewer_label,
        scheduledAt: updated.scheduled_at, durationMinutes: updated.duration_minutes, timezone: updated.timezone, meetingUrl: updated.meeting_url, status: updated.status },
    });
    await enqueueNotification(client, { recipientId: row.applicant_id, eventType: 'INTERVIEW_SCHEDULED',
      title: `Interview round ${row.round_number} cancelled`, summary: 'The hiring owner cancelled this round.',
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
    if (row.owner_id !== id) throw new Denied('FORBIDDEN', 403);
    if (row.status === 'CANCELLED') throw new Denied('INTERVIEW_CANCELLED', 409);
    const expected = Number(body.planVersion);
    if (!Number.isInteger(expected) || expected !== row.plan_version) throw new Denied('PLAN_VERSION_CONFLICT', 409);
    const durationMinutes = body.durationMinutes === undefined ? row.duration_minutes : Number(body.durationMinutes);
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 180) throw new Denied('INVALID_DURATION', 400);
    const updated = await one(`UPDATE mf_hiring.interview_round
      SET scheduled_at=$2, duration_minutes=$3, status='SCHEDULED', plan_version=plan_version+1, updated_at=clock_timestamp()
      WHERE id=$1 RETURNING *`, roundId, scheduledAt, durationMinutes);
    await recordInterviewPlanRevision(client, {
      applicationId: updated.application_id, roundId: updated.id, version: updated.plan_version, coordinatorId: id,
      snapshot: { roundNumber: updated.round_number, title: updated.title, interviewerLabel: updated.interviewer_label,
        scheduledAt: updated.scheduled_at, durationMinutes: updated.duration_minutes, timezone: updated.timezone, meetingUrl: updated.meeting_url, status: updated.status },
    });
    await enqueueNotification(client, { recipientId: row.applicant_id, eventType: 'INTERVIEW_SCHEDULED',
      title: `Interview round ${row.round_number} rescheduled`, summary: 'The hiring owner changed the interview time.',
      resourceRef: row.application_id, idempotencyKey: `round:${roundId}:reschedule:v${updated.plan_version}` });
    return [200, { id: updated.id, status: updated.status, planVersion: updated.plan_version, durationMinutes: updated.duration_minutes, scheduledAt: updated.scheduled_at.getTime() }];
  }

  // MF-097: Two-party scoped inquiry inbox
  if (route === 'messages' && method === 'GET') {
    const appId = String(params.get('applicationId') ?? '').trim();
    if (!appId) throw new Denied('APPLICATION_REQUIRED', 400);
    const rows = await run('SELECT * FROM mf_hiring.inquiry_message WHERE application_id=$1 ORDER BY created_at ASC LIMIT 200', appId);
    return [200, {
      messages: rows.map(m => ({
        id: m.id, applicationId: m.application_id, senderId: m.sender_id,
        body: m.body, mine: m.sender_id === id, createdAt: m.created_at.getTime(),
      })),
    }];
  }

  if (route === 'messages/send' && method === 'POST') {
    const appId = String(body.applicationId ?? '').trim();
    const text = String(body.body ?? '').trim();
    if (!appId || !text || text.length > 2000) throw new Denied('INVALID_MESSAGE', 400);
    const app = await one('SELECT * FROM mf_hiring.application WHERE id=$1', appId);
    if (!app || (app.owner_id !== id && app.applicant_id !== id)) throw new Denied('FORBIDDEN', 403);
    const msgId = body.requestId === undefined ? randomUUID() : body.requestId;
    if (typeof msgId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(msgId)) {
      throw new Denied('INVALID_REQUEST_ID');
    }
    const msg = await one(
      'INSERT INTO mf_hiring.inquiry_message(id, application_id, sender_id, owner_id, applicant_id, body) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING RETURNING *',
      msgId, appId, id, app.owner_id, app.applicant_id, text,
    );
    if (!msg) {
      // A conflicting transaction has now committed. Recheck the caller and exact intent under RLS.
      const previous = await one('SELECT * FROM mf_hiring.inquiry_message WHERE id=$1 AND sender_id=$2 AND application_id=$3', msgId, id, appId);
      if (!previous || previous.body !== text) throw new Denied('MESSAGE_REQUEST_CONFLICT', 409);
      return [201, messageReceipt(previous)];
    }
    const recipient = id === app.owner_id ? app.applicant_id : app.owner_id;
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

  // MF-052 / MF-166: Notification preferences & inbox
  if (route === 'notifications' && method === 'GET') {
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
    const inbox = await run('SELECT id, event_type, title, summary, resource_ref, read_at, created_at FROM mf_hiring.notification_inbox WHERE recipient_id=$1 ORDER BY created_at DESC LIMIT 50', id);
    return [200, {
      preferences: normalizedPrefs,
      inbox: inbox.map(n => ({
        id: n.id, eventType: n.event_type, title: n.title, summary: n.summary,
        resourceRef: n.resource_ref, readAt: n.read_at ? n.read_at.getTime() : null, createdAt: n.created_at.getTime(),
      })),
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

  // MF-119 / MF-121 / MF-037 / MF-122 / MF-124: Owner-only Studio Vault & temporary grants
  if (route === 'vault' && method === 'GET') {
    const res = await one('SELECT mf_vault.list_my_vaults($1) AS vaults', digest(token));
    return [200, { vaults: Array.isArray(res?.vaults) ? res.vaults : [] }];
  }

  if (route === 'vault/create' && method === 'POST') {
    const projectId = String(body.projectId ?? '').trim();
    if (!projectId) throw new Denied('PROJECT_REQUIRED', 400);
    const res = await one(
      'SELECT mf_vault.create_vault($1, $2::uuid, $3, $4) AS result',
      digest(token), projectId, body.storagePolicyOk === true, body.accessPolicyOk === true,
    );
    return [201, res.result];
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
  return { id: msg.id, applicationId: msg.application_id, body: msg.body, mine: true, createdAt: msg.created_at.getTime() };
}
