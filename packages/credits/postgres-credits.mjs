import { createHash } from 'node:crypto';
import {
  ALLOWED_FAN_KINDS,
  ALLOWED_ORG_TYPES,
  assertDistinctTransferParties,
  normalizePermissions,
  validateCreditDraft,
  validateHttpsUrl,
} from './credits.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

function mapPgError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('SELF_CONFIRMATION_DENIED') || msg.includes('PROJECT_OWNER_REQUIRED')
    || msg.includes('INDEPENDENT_REVIEWER_REQUIRED') || msg.includes('PRIVILEGED_CAPABILITY_REQUIRED')
    || msg.includes('MFA_STEP_UP_REQUIRED') || msg.includes('FORBIDDEN') || code === '42501') {
    return [403, { error: msg.split('\n')[0].trim() }];
  }
  if (msg.includes('NOT_FOUND')) return [404, { error: msg.split('\n')[0].trim() }];
  if (code === '23505' || msg.includes('CONFLICT')) return [409, { error: 'CONFLICT' }];
  if (code === '22023' || msg.includes('INVALID_') || msg.includes('REQUIRED') || msg.includes('SAME_OWNER')) {
    return [400, { error: msg.split('\n')[0].trim() }];
  }
  return [500, { error: 'CREDITS_ERROR' }];
}

export async function postgresCredits(pool, { route, method, body = {}, token, params = new URLSearchParams() }) {
  if (!pool) return [503, { error: 'CREDITS_UNAVAILABLE' }];
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_orgs, mf_governance, mf_engagements, mf_opportunities, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    // Public verified crew/project listing bridge (MF-140)
    if (route === 'public' && method === 'GET') {
      const projectId = params.get('projectId');
      if (projectId && !UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = projectId
        ? await client.query('SELECT * FROM mf_orgs.public_project_crew_credits WHERE project_id=$1 ORDER BY corroborated_at DESC LIMIT 100', [projectId])
        : await client.query('SELECT * FROM mf_orgs.public_project_crew_credits ORDER BY corroborated_at DESC LIMIT 100');
      await client.query('COMMIT');
      return [200, { credits: rows }];
    }

    if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) { await client.query('ROLLBACK'); return [401, { error: 'UNAUTHORIZED' }]; }
    const bearerHash = digest(token);
    await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const actorId = (await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash])).rows[0].account_id;
    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

    if (route === 'orgs' && method === 'GET') {
      const orgs = (await client.query('SELECT * FROM mf_orgs.org_profile ORDER BY created_at DESC LIMIT 50')).rows;
      const members = (await client.query('SELECT * FROM mf_orgs.org_member ORDER BY created_at DESC LIMIT 100')).rows;
      const groups = (await client.query('SELECT * FROM mf_orgs.org_role_group ORDER BY updated_at DESC LIMIT 100')).rows;
      await client.query('COMMIT');
      return [200, { orgs, members, groups }];
    }

    if (route === 'orgs' && method === 'POST') {
      const orgType = String(body.orgType ?? '').toUpperCase();
      if (!ALLOWED_ORG_TYPES.has(orgType)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ORG_TYPE' }]; }
      const displayName = String(body.displayName ?? '').trim();
      const websiteUrl = validateHttpsUrl(body.websiteUrl);
      const visibility = body.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC';
      const { rows } = await client.query(
        `INSERT INTO mf_orgs.org_profile(owner_id, org_type, display_name, region, summary, website_url, visibility)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [actorId, orgType, displayName, String(body.region ?? 'India').trim(), String(body.summary ?? '').trim(), websiteUrl, visibility],
      );
      await client.query('INSERT INTO mf_orgs.org_audit_event(actor_id, event_type, resource_id) VALUES ($1,$2,$3)', [actorId, 'ORG_CREATED', rows[0].id]);
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'fan-profile' && method === 'POST') {
      const kind = String(body.personaKind ?? '').toUpperCase();
      if (!ALLOWED_FAN_KINDS.has(kind)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_PERSONA_KIND' }]; }
      const displayName = String(body.displayName ?? '').trim();
      const genres = Array.isArray(body.favoriteGenres) ? body.favoriteGenres.map(g => String(g).trim()).filter(Boolean).slice(0, 10) : [];
      const visibility = body.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC';
      const { rows } = await client.query(
        `INSERT INTO mf_orgs.fan_critic_profile(account_id, persona_kind, display_name, favorite_genres, bio, visibility)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (account_id) DO UPDATE SET persona_kind=EXCLUDED.persona_kind, display_name=EXCLUDED.display_name,
           favorite_genres=EXCLUDED.favorite_genres, bio=EXCLUDED.bio, visibility=EXCLUDED.visibility, updated_at=clock_timestamp()
         RETURNING *`,
        [actorId, kind, displayName, genres, String(body.bio ?? '').trim(), visibility],
      );
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'orgs/role-group' && method === 'POST') {
      const orgId = String(body.orgId ?? '');
      if (!UUID_RE.test(orgId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const name = String(body.name ?? '').trim();
      const perms = normalizePermissions(body.permissions);
      const { rows } = await client.query(
        `INSERT INTO mf_orgs.org_role_group(org_id, name, permissions) VALUES ($1,$2,$3)
         ON CONFLICT (org_id, name) DO UPDATE SET permissions=EXCLUDED.permissions, version=org_role_group.version+1, updated_at=clock_timestamp()
         RETURNING *`,
        [orgId, name, perms],
      );
      await client.query('INSERT INTO mf_orgs.org_audit_event(actor_id, event_type, resource_id, details) VALUES ($1,$2,$3,$4)',
        [actorId, 'ROLE_GROUP_BULK_UPDATED', rows[0].id, JSON.stringify({ permissions: perms })]);
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'orgs/members/invite' && method === 'POST') {
      const orgId = String(body.orgId ?? '');
      const inviteeId = String(body.accountId ?? '');
      const roleGroupId = body.roleGroupId && UUID_RE.test(String(body.roleGroupId)) ? String(body.roleGroupId) : null;
      if (!UUID_RE.test(orgId) || !UUID_RE.test(inviteeId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query(
        `INSERT INTO mf_orgs.org_member(org_id, account_id, role_group_id, status, invited_by)
         VALUES ($1,$2,$3,'PENDING',$4) RETURNING *`,
        [orgId, inviteeId, roleGroupId, actorId],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'orgs/members/respond' && method === 'POST') {
      const memberId = String(body.memberId ?? '');
      const decision = String(body.decision ?? '').toUpperCase();
      if (!UUID_RE.test(memberId) || !['ACTIVE', 'DECLINED', 'REVOKED'].includes(decision)) {
        await client.query('ROLLBACK'); return [400, { error: 'INVALID_DECISION' }];
      }
      const { rows } = await client.query(
        `UPDATE mf_orgs.org_member SET status=$2, updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,
        [memberId, decision],
      );
      if (!rows.length) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'credits' && method === 'GET') {
      const { rows } = await client.query('SELECT * FROM mf_orgs.screen_credit ORDER BY created_at DESC LIMIT 100');
      await client.query('COMMIT');
      return [200, { credits: rows }];
    }

    if (route === 'credits' && method === 'POST') {
      const draft = validateCreditDraft(body);
      const projectId = body.projectId && UUID_RE.test(String(body.projectId)) ? String(body.projectId) : null;
      const status = projectId ? 'PENDING_REVIEW' : 'SELF_REPORTED';
      const { rows } = await client.query(
        `INSERT INTO mf_orgs.screen_credit(account_id, project_id, project_title, role_title, department, credit_year, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [actorId, projectId, draft.projectTitle, draft.roleTitle, String(body.department ?? 'DIRECTION').trim().toUpperCase(), draft.creditYear, status],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'credits/corroborate' && method === 'POST') {
      const creditId = String(body.creditId ?? '');
      if (!UUID_RE.test(creditId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query('SELECT mf_orgs.corroborate_credit($1,$2,$3) AS data',
        [bearerHash, creditId, String(body.evidenceRef ?? '').trim()]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'credits/dispute' && method === 'POST') {
      const creditId = String(body.creditId ?? '');
      const reason = String(body.reason ?? '').trim();
      if (!UUID_RE.test(creditId) || reason.length < 10) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_DISPUTE' }]; }
      const { rows } = await client.query(
        'INSERT INTO mf_orgs.credit_dispute(credit_id, reporter_id, reason) VALUES ($1,$2,$3) RETURNING *',
        [creditId, actorId, reason],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'transfers' && method === 'POST') {
      const projectId = String(body.projectId ?? '');
      const toOwnerId = String(body.toOwnerId ?? '');
      const reason = String(body.reason ?? '').trim();
      if (!UUID_RE.test(projectId) || !UUID_RE.test(toOwnerId) || reason.length < 10) {
        await client.query('ROLLBACK'); return [400, { error: 'INVALID_TRANSFER' }];
      }
      assertDistinctTransferParties(actorId, toOwnerId);
      const proj = (await client.query('SELECT owner_id FROM mf_opportunities.project WHERE id=$1', [projectId])).rows[0];
      if (!proj || proj.owner_id !== actorId) { await client.query('ROLLBACK'); return [403, { error: 'FORBIDDEN' }]; }
      const { rows } = await client.query(
        `INSERT INTO mf_orgs.owner_transfer_request(project_id, from_owner_id, to_owner_id, reason)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [projectId, actorId, toOwnerId, reason],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'transfers/accept' && method === 'POST') {
      const transferId = String(body.transferId ?? '');
      if (!UUID_RE.test(transferId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query(
        `UPDATE mf_orgs.owner_transfer_request
         SET incoming_approved_at=clock_timestamp(), status='PENDING_REVIEWER', updated_at=clock_timestamp()
         WHERE id=$1 AND to_owner_id=$2 AND status='PENDING_INCOMING' RETURNING *`,
        [transferId, actorId],
      );
      if (!rows.length) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'transfers/finalize' && method === 'POST') {
      const transferId = String(body.transferId ?? '');
      if (!UUID_RE.test(transferId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query('SELECT mf_orgs.finalize_owner_transfer($1,$2) AS data', [bearerHash, transferId]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'passkeys' && method === 'GET') {
      const { rows } = await client.query('SELECT id, label, aaguid, transports, status, created_at, revoked_at FROM mf_orgs.passkey_credential_meta ORDER BY created_at DESC');
      await client.query('COMMIT');
      return [200, { passkeys: rows }];
    }

    if (route === 'passkeys' && method === 'POST') {
      const label = String(body.label ?? '').trim();
      const rawId = String(body.credentialId ?? '').trim();
      if (label.length < 2 || rawId.length < 8) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_PASSKEY' }]; }
      const credHash = createHash('sha256').update(rawId).digest('hex');
      const transports = Array.isArray(body.transports) ? body.transports.map(String).slice(0, 5) : ['internal'];
      const { rows } = await client.query(
        `INSERT INTO mf_orgs.passkey_credential_meta(account_id, credential_id_sha256, label, aaguid, transports)
         VALUES ($1,$2,$3,$4,$5) RETURNING id, label, aaguid, transports, status, created_at`,
        [actorId, credHash, label, body.aaguid ? String(body.aaguid).slice(0, 64) : null, transports],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    await client.query('ROLLBACK');
    return [404, { error: 'NOT_FOUND' }];
  } catch (err) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
    }
    return mapPgError(err);
  } finally {
    client?.release(discard);
  }
}
