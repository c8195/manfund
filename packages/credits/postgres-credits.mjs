import { createHash } from 'node:crypto';
import { stripBidiChars } from '../platform/markdown-safe.mjs';
import {
  ALLOWED_FAN_KINDS,
  ALLOWED_ORG_TYPES,
  assertDistinctTransferParties,
  normalizePermissions,
  validateCreditDraft,
  validateHttpsUrl,
} from './credits.mjs';
import {
  ShowcaseValidationError,
  validateLeadStatusInput,
  validateLeadSubmissionInput,
  validateShowcasePageInput,
} from './showcases.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPTIONAL_AUTH_ROUTES = new Set(['orgs/showcases', 'orgs/showcases/detail']);
const digest = value => createHash('sha256').update(value).digest();

function normalizeSearchParams(params) {
  if (params instanceof URLSearchParams) return params;
  if (params && typeof params === 'object') {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) sp.set(k, String(v));
    }
    return sp;
  }
  return new URLSearchParams();
}

function mapShowcaseRow(row, actorId = null) {
  return {
    id: row.id,
    orgId: row.org_id,
    slug: row.slug,
    title: row.title,
    bodyMarkdown: row.body_markdown ?? '',
    bodyHtml: row.body_html ?? '',
    published: Boolean(row.published),
    leadFormEnabled: Boolean(row.lead_form_enabled),
    leadFormTitle: row.lead_form_title ?? 'Get in touch',
    leadFormDescription: row.lead_form_description ?? '',
    leadButtonText: row.lead_button_text ?? 'Send enquiry',
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
    orgDisplayName: row.org_display_name ?? null,
    orgType: row.org_type ?? null,
    orgRegion: row.org_region ?? null,
    orgVisibility: row.org_visibility ?? null,
    isOwner: Boolean(actorId && row.org_owner_id === actorId),
  };
}

function mapLeadRow(row) {
  return {
    id: row.id,
    orgId: row.org_id,
    showcasePageId: row.showcase_page_id ?? null,
    showcaseSlug: row.showcase_slug ?? null,
    showcaseTitle: row.showcase_title ?? null,
    submitterId: row.submitter_id,
    submitterHandle: row.submitter_handle ?? null,
    submitterStageName: row.submitter_stage_name ?? null,
    message: row.message,
    contactConsent: Boolean(row.contact_consent),
    preferredContact: row.preferred_contact ?? 'IN_APP',
    status: row.status ?? 'NEW',
    reviewedBy: row.reviewed_by ?? null,
    reviewedAt: row.reviewed_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

function mapPgError(err) {
  if (err instanceof ShowcaseValidationError) {
    return [err.status, { error: err.code, ...(err.extra || {}) }];
  }
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('SELF_CONFIRMATION_DENIED') || msg.includes('PROJECT_OWNER_REQUIRED')
    || msg.includes('INDEPENDENT_REVIEWER_REQUIRED') || msg.includes('PRIVILEGED_CAPABILITY_REQUIRED')
    || msg.includes('MFA_STEP_UP_REQUIRED') || msg.includes('FORBIDDEN')
    || msg.includes('IMMUTABLE_LEAD_FIELDS') || code === '42501') {
    return [403, { error: msg.split('\n')[0].trim() }];
  }
  if (msg.includes('NOT_FOUND')) return [404, { error: msg.split('\n')[0].trim() }];
  if (code === '23505' || code === '23P01' || msg.includes('CONFLICT') || msg.includes('CREDIT_HAS_OPEN_DISPUTE')) {
    return [409, { error: msg.includes('CREDIT_HAS_OPEN_DISPUTE') ? 'CREDIT_HAS_OPEN_DISPUTE' : 'CONFLICT' }];
  }
  if (code === '22023' || code === '22P02' || code === '23514'
    || msg.includes('INVALID_') || msg.includes('REQUIRED') || msg.includes('SAME_OWNER')) {
    return [400, { error: msg.split('\n')[0].trim() }];
  }
  return [500, { error: 'CREDITS_ERROR' }];
}

export async function postgresCredits(pool, { route, method, body = {}, token, params = new URLSearchParams() }) {
  if (!pool) return [503, { error: 'CREDITS_UNAVAILABLE' }];
  const searchParams = normalizeSearchParams(params);
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_orgs, mf_governance, mf_engagements, mf_opportunities, mf_identity, mf_profile');
    await client.query("SET LOCAL statement_timeout = '3s'");

    // Public verified crew/project listing bridge (MF-140)
    if (route === 'public' && method === 'GET') {
      const projectId = searchParams.get('projectId');
      if (projectId && !UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = projectId
        ? await client.query('SELECT * FROM mf_orgs.public_project_crew_credits WHERE project_id=$1 ORDER BY corroborated_at DESC LIMIT 100', [projectId])
        : await client.query('SELECT * FROM mf_orgs.public_project_crew_credits ORDER BY corroborated_at DESC LIMIT 100');
      await client.query('COMMIT');
      return [200, { credits: rows }];
    }

    const isOptionalAuth = method === 'GET' && OPTIONAL_AUTH_ROUTES.has(route);
    let actorId = null;

    if (token && /^[A-Za-z0-9_-]+$/.test(token)) {
      const bearerHash = digest(token);
      if (isOptionalAuth) {
        await client.query('SAVEPOINT optional_actor');
        try {
          await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
          actorId = (await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash])).rows[0]?.account_id ?? null;
          await client.query('RELEASE SAVEPOINT optional_actor');
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT optional_actor');
          await client.query('RELEASE SAVEPOINT optional_actor');
          actorId = null;
        }
      } else {
        await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
        actorId = (await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash])).rows[0]?.account_id ?? null;
      }
    }

    if (!isOptionalAuth && !actorId) {
      await client.query('ROLLBACK');
      return [401, { error: 'UNAUTHORIZED' }];
    }

    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId ?? '']);

    const bearerHash = token && /^[A-Za-z0-9_-]+$/.test(token) ? digest(token) : null;

    if (route === 'orgs/showcases' && method === 'GET') {
      const orgIdParam = searchParams.get('orgId');
      const rawOrgSlug = searchParams.get('orgSlug');
      const mine = ['1', 'true'].includes(String(searchParams.get('mine') ?? '').toLowerCase());
      if (mine && !actorId) { await client.query('ROLLBACK'); return [401, { error: 'UNAUTHORIZED' }]; }
      if (orgIdParam && !UUID_RE.test(orgIdParam)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }

      const orgSlugParam = rawOrgSlug ? stripBidiChars(rawOrgSlug).trim().toLowerCase() : '';
      const values = [];
      const conditions = [];
      const push = (v) => { values.push(v); return `$${values.length}`; };

      if (actorId) {
        const pActor = push(actorId);
        conditions.push(`((s.published = true AND op.visibility = 'PUBLIC') OR op.owner_id = ${pActor})`);
      } else {
        conditions.push(`(s.published = true AND op.visibility = 'PUBLIC')`);
      }

      if (orgIdParam) {
        conditions.push(`s.org_id = ${push(orgIdParam)}`);
      }
      if (orgSlugParam) {
        const pSlug = push(orgSlugParam);
        conditions.push(`(s.slug = ${pSlug} OR trim(both '-' from lower(regexp_replace(op.display_name, '[^a-zA-Z0-9]+', '-', 'g'))) = ${pSlug})`);
      }
      if (mine && actorId) {
        conditions.push(`op.owner_id = ${push(actorId)}`);
      }

      const { rows } = await client.query(
        `SELECT s.*, op.display_name AS org_display_name, op.org_type, op.region AS org_region,
                op.visibility AS org_visibility, op.owner_id AS org_owner_id
         FROM mf_orgs.org_showcase_page s
         JOIN mf_orgs.org_profile op ON op.id = s.org_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY s.updated_at DESC, s.created_at DESC
         LIMIT 100`,
        values,
      );
      await client.query('COMMIT');
      return [200, { showcases: rows.map(r => mapShowcaseRow(r, actorId)) }];
    }

    if (route === 'orgs/showcases/detail' && method === 'GET') {
      const idParam = searchParams.get('id');
      const orgIdParam = searchParams.get('orgId');
      const rawOrgSlug = searchParams.get('orgSlug');
      const rawSlug = searchParams.get('slug');

      const values = [];
      const conditions = [];
      const push = (v) => { values.push(v); return `$${values.length}`; };

      if (actorId) {
        const pActor = push(actorId);
        conditions.push(`((s.published = true AND op.visibility = 'PUBLIC') OR op.owner_id = ${pActor})`);
      } else {
        conditions.push(`(s.published = true AND op.visibility = 'PUBLIC')`);
      }

      if (idParam) {
        if (!UUID_RE.test(idParam)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
        conditions.push(`s.id = ${push(idParam)}`);
      } else if (rawSlug && (orgIdParam || rawOrgSlug)) {
        const slug = stripBidiChars(rawSlug).trim().toLowerCase();
        if (!slug) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_SLUG' }]; }
        conditions.push(`s.slug = ${push(slug)}`);
        if (orgIdParam) {
          if (!UUID_RE.test(orgIdParam)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
          conditions.push(`s.org_id = ${push(orgIdParam)}`);
        } else {
          const orgSlug = stripBidiChars(rawOrgSlug).trim().toLowerCase();
          if (!orgSlug) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_SLUG' }]; }
          const pOrgSlug = push(orgSlug);
          conditions.push(`(s.slug = ${pOrgSlug} OR trim(both '-' from lower(regexp_replace(op.display_name, '[^a-zA-Z0-9]+', '-', 'g'))) = ${pOrgSlug})`);
        }
      } else {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }

      const { rows } = await client.query(
        `SELECT s.*, op.display_name AS org_display_name, op.org_type, op.region AS org_region,
                op.visibility AS org_visibility, op.owner_id AS org_owner_id
         FROM mf_orgs.org_showcase_page s
         JOIN mf_orgs.org_profile op ON op.id = s.org_id
         WHERE ${conditions.join(' AND ')}
         LIMIT 1`,
        values,
      );
      if (!rows.length) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      await client.query('COMMIT');
      return [200, { showcase: mapShowcaseRow(rows[0], actorId) }];
    }

    if (route === 'orgs/showcases/upsert' && method === 'POST') {
      const orgId = String(body.orgId ?? '').trim();
      if (!UUID_RE.test(orgId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }

      const hasExplicitId = body.id !== undefined && body.id !== null && String(body.id).trim() !== '';
      const showcaseId = hasExplicitId ? String(body.id).trim() : null;
      if (hasExplicitId && !UUID_RE.test(showcaseId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }

      const ownerCheck = (await client.query('SELECT mf_orgs.is_org_owner($1, $2) AS is_owner', [orgId, actorId])).rows[0];
      if (!ownerCheck?.is_owner) { await client.query('ROLLBACK'); return [403, { error: 'FORBIDDEN' }]; }

      let existing = null;
      if (showcaseId) {
        const found = (await client.query('SELECT * FROM mf_orgs.org_showcase_page WHERE id = $1', [showcaseId])).rows[0];
        if (!found) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
        if (found.org_id !== orgId) { await client.query('ROLLBACK'); return [403, { error: 'FORBIDDEN' }]; }
        existing = found;
      } else if (typeof body.slug === 'string' && body.slug.trim()) {
        const lookupSlug = stripBidiChars(body.slug).trim().toLowerCase();
        existing = (await client.query(
          'SELECT * FROM mf_orgs.org_showcase_page WHERE org_id = $1 AND slug = $2',
          [orgId, lookupSlug],
        )).rows[0] ?? null;
      }

      const v = validateShowcasePageInput(body, { existing });
      let saved;
      if (showcaseId) {
        saved = (await client.query(
          `UPDATE mf_orgs.org_showcase_page
           SET slug = $2,
               title = $3,
               body_markdown = $4,
               body_html = $5,
               published = $6,
               lead_form_enabled = $7,
               lead_form_title = $8,
               lead_form_description = $9,
               lead_button_text = $10,
               updated_at = clock_timestamp()
           WHERE id = $1 AND org_id = $11
           RETURNING *`,
          [
            showcaseId,
            v.slug,
            v.title,
            v.bodyMarkdown,
            v.bodyHtml,
            v.published,
            v.leadFormEnabled,
            v.leadFormTitle,
            v.leadFormDescription,
            v.leadButtonText,
            orgId,
          ],
        )).rows[0];
      } else {
        saved = (await client.query(
          `INSERT INTO mf_orgs.org_showcase_page (
             org_id, slug, title, body_markdown, body_html, published,
             lead_form_enabled, lead_form_title, lead_form_description, lead_button_text
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (org_id, slug) DO UPDATE SET
             title = EXCLUDED.title,
             body_markdown = EXCLUDED.body_markdown,
             body_html = EXCLUDED.body_html,
             published = EXCLUDED.published,
             lead_form_enabled = EXCLUDED.lead_form_enabled,
             lead_form_title = EXCLUDED.lead_form_title,
             lead_form_description = EXCLUDED.lead_form_description,
             lead_button_text = EXCLUDED.lead_button_text,
             updated_at = clock_timestamp()
           RETURNING *`,
          [
            orgId,
            v.slug,
            v.title,
            v.bodyMarkdown,
            v.bodyHtml,
            v.published,
            v.leadFormEnabled,
            v.leadFormTitle,
            v.leadFormDescription,
            v.leadButtonText,
          ],
        )).rows[0];
      }

      const orgRow = (await client.query(
        'SELECT display_name, org_type, region, visibility, owner_id FROM mf_orgs.org_profile WHERE id = $1',
        [orgId],
      )).rows[0];
      await client.query('COMMIT');
      return [existing ? 200 : 201, {
        showcase: mapShowcaseRow({
          ...saved,
          org_display_name: orgRow?.display_name ?? null,
          org_type: orgRow?.org_type ?? null,
          org_region: orgRow?.region ?? null,
          org_visibility: orgRow?.visibility ?? null,
          org_owner_id: orgRow?.owner_id ?? null,
        }, actorId),
      }];
    }

    if (route === 'orgs/showcases/delete' && method === 'POST') {
      const hasOrgId = body.orgId !== undefined && body.orgId !== null && String(body.orgId).trim() !== '';
      const orgId = hasOrgId ? String(body.orgId).trim() : null;
      if (hasOrgId && !UUID_RE.test(orgId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (orgId) {
        const ownerCheck = (await client.query('SELECT mf_orgs.is_org_owner($1, $2) AS is_owner', [orgId, actorId])).rows[0];
        if (!ownerCheck?.is_owner) { await client.query('ROLLBACK'); return [403, { error: 'FORBIDDEN' }]; }
      }

      const hasId = body.id !== undefined && body.id !== null && String(body.id).trim() !== '';
      const showcaseId = hasId ? String(body.id).trim() : null;
      if (hasId && !UUID_RE.test(showcaseId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }

      if (showcaseId) {
        const target = (await client.query('SELECT id, org_id FROM mf_orgs.org_showcase_page WHERE id = $1', [showcaseId])).rows[0];
        if (target) {
          const ownerCheck = (await client.query('SELECT mf_orgs.is_org_owner($1, $2) AS is_owner', [target.org_id, actorId])).rows[0];
          if (!ownerCheck?.is_owner || (orgId && target.org_id !== orgId)) {
            await client.query('ROLLBACK');
            return [403, { error: 'FORBIDDEN' }];
          }
        }
        const { rows } = await client.query(
          'DELETE FROM mf_orgs.org_showcase_page WHERE id = $1 RETURNING id, org_id, slug',
          [showcaseId],
        );
        if (!rows.length) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
        await client.query('COMMIT');
        return [200, { deleted: true, id: rows[0].id, orgId: rows[0].org_id, slug: rows[0].slug }];
      }

      const rawSlug = body.slug;
      if (orgId && typeof rawSlug === 'string' && rawSlug.trim()) {
        const slug = stripBidiChars(rawSlug).trim().toLowerCase();
        const { rows } = await client.query(
          'DELETE FROM mf_orgs.org_showcase_page WHERE org_id = $1 AND slug = $2 RETURNING id, org_id, slug',
          [orgId, slug],
        );
        if (!rows.length) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
        await client.query('COMMIT');
        return [200, { deleted: true, id: rows[0].id, orgId: rows[0].org_id, slug: rows[0].slug }];
      }

      await client.query('ROLLBACK');
      return [400, { error: 'INVALID_ID' }];
    }

    if (route === 'orgs/leads/submit' && method === 'POST') {
      const rawShowcaseId = body.showcasePageId ?? body.showcaseId;
      const hasShowcaseId = rawShowcaseId !== undefined && rawShowcaseId !== null && String(rawShowcaseId).trim() !== '';
      const showcasePageId = hasShowcaseId ? String(rawShowcaseId).trim() : null;
      if (hasShowcaseId && !UUID_RE.test(showcasePageId)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }

      const hasOrgId = body.orgId !== undefined && body.orgId !== null && String(body.orgId).trim() !== '';
      const orgId = hasOrgId ? String(body.orgId).trim() : null;
      if (hasOrgId && !UUID_RE.test(orgId)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }

      const slug = typeof body.slug === 'string' && body.slug.trim()
        ? stripBidiChars(body.slug).trim().toLowerCase()
        : null;

      if (!showcasePageId && !orgId) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }

      const v = validateLeadSubmissionInput(body);

      let showcaseRow = null;
      if (showcasePageId) {
        showcaseRow = (await client.query(
          `SELECT s.id, s.org_id, s.slug, s.title, s.published, s.lead_form_enabled, op.visibility
           FROM mf_orgs.org_showcase_page s
           JOIN mf_orgs.org_profile op ON op.id = s.org_id
           WHERE s.id = $1`,
          [showcasePageId],
        )).rows[0] ?? null;
      } else if (orgId && slug) {
        showcaseRow = (await client.query(
          `SELECT s.id, s.org_id, s.slug, s.title, s.published, s.lead_form_enabled, op.visibility
           FROM mf_orgs.org_showcase_page s
           JOIN mf_orgs.org_profile op ON op.id = s.org_id
           WHERE s.org_id = $1 AND s.slug = $2`,
          [orgId, slug],
        )).rows[0] ?? null;
      } else if (orgId) {
        showcaseRow = (await client.query(
          `SELECT s.id, s.org_id, s.slug, s.title, s.published, s.lead_form_enabled, op.visibility
           FROM mf_orgs.org_showcase_page s
           JOIN mf_orgs.org_profile op ON op.id = s.org_id
           WHERE s.org_id = $1 AND s.published = true AND op.visibility = 'PUBLIC'
           ORDER BY s.updated_at DESC, s.created_at DESC
           LIMIT 1`,
          [orgId],
        )).rows[0] ?? null;
      }

      if (!showcaseRow || !showcaseRow.published || showcaseRow.visibility !== 'PUBLIC' || (orgId && showcaseRow.org_id !== orgId)) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }
      if (!showcaseRow.lead_form_enabled) {
        await client.query('ROLLBACK');
        return [400, { error: 'LEAD_FORM_DISABLED' }];
      }

      const { rows } = await client.query(
        `INSERT INTO mf_orgs.org_lead_submission (
           org_id, showcase_page_id, submitter_id, message, contact_consent, preferred_contact
         ) VALUES ($1,$2,$3,$4,true,$5)
         RETURNING *`,
        [showcaseRow.org_id, showcaseRow.id, actorId, v.message, v.preferredContact],
      );
      await client.query('COMMIT');
      return [201, {
        lead: mapLeadRow({
          ...rows[0],
          showcase_slug: showcaseRow.slug,
          showcase_title: showcaseRow.title,
        }),
      }];
    }

    if (route === 'orgs/leads/inbox' && method === 'GET') {
      const orgIdParam = searchParams.get('orgId');
      const rawOrgSlug = searchParams.get('orgSlug');
      let resolvedOrgId = null;

      if (orgIdParam) {
        if (!UUID_RE.test(orgIdParam)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
        resolvedOrgId = orgIdParam;
      } else if (rawOrgSlug) {
        const orgSlug = stripBidiChars(rawOrgSlug).trim().toLowerCase();
        if (!orgSlug) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_SLUG' }]; }
        const foundOrg = (await client.query(
          `SELECT op.id
           FROM mf_orgs.org_profile op
           LEFT JOIN mf_orgs.org_showcase_page s ON s.org_id = op.id
           WHERE s.slug = $1
              OR trim(both '-' from lower(regexp_replace(op.display_name, '[^a-zA-Z0-9]+', '-', 'g'))) = $1
           ORDER BY (op.owner_id = $2) DESC, op.created_at ASC
           LIMIT 1`,
          [orgSlug, actorId],
        )).rows[0];
        if (!foundOrg) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
        resolvedOrgId = foundOrg.id;
      } else {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }

      const ownerCheck = (await client.query(
        'SELECT mf_orgs.is_org_owner($1, $2) AS is_owner',
        [resolvedOrgId, actorId],
      )).rows[0];
      if (!ownerCheck?.is_owner) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }

      const rawStatus = searchParams.get('status');
      const showcasePageId = searchParams.get('showcasePageId');
      if (showcasePageId && !UUID_RE.test(showcasePageId)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }

      const values = [resolvedOrgId];
      const conditions = ['l.org_id = $1'];
      if (rawStatus) {
        const { status } = validateLeadStatusInput({ status: rawStatus });
        values.push(status);
        conditions.push(`l.status = $${values.length}`);
      }
      if (showcasePageId) {
        values.push(showcasePageId);
        conditions.push(`l.showcase_page_id = $${values.length}`);
      }

      const { rows } = await client.query(
        `SELECT l.*,
                s.slug AS showcase_slug,
                s.title AS showcase_title,
                p.handle AS submitter_handle,
                p.stage_name AS submitter_stage_name
         FROM mf_orgs.org_lead_submission l
         LEFT JOIN mf_orgs.org_showcase_page s ON s.id = l.showcase_page_id
         LEFT JOIN mf_profile.public_search_profiles p ON p.account_id = l.submitter_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT 100`,
        values,
      );
      await client.query('COMMIT');
      return [200, { orgId: resolvedOrgId, leads: rows.map(mapLeadRow) }];
    }

    if (route === 'orgs/leads/status' && method === 'POST') {
      const leadId = String(body.leadId ?? body.id ?? '').trim();
      if (!UUID_RE.test(leadId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }

      const hasOrgId = body.orgId !== undefined && body.orgId !== null && String(body.orgId).trim() !== '';
      const orgId = hasOrgId ? String(body.orgId).trim() : null;
      if (hasOrgId && !UUID_RE.test(orgId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (orgId) {
        const ownerCheck = (await client.query('SELECT mf_orgs.is_org_owner($1, $2) AS is_owner', [orgId, actorId])).rows[0];
        if (!ownerCheck?.is_owner) { await client.query('ROLLBACK'); return [403, { error: 'FORBIDDEN' }]; }
      }

      const { status } = validateLeadStatusInput(body);

      const existingLead = (await client.query(
        'SELECT id, org_id FROM mf_orgs.org_lead_submission WHERE id = $1',
        [leadId],
      )).rows[0];
      if (!existingLead) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }

      const ownerCheck = (await client.query(
        'SELECT mf_orgs.is_org_owner($1, $2) AS is_owner',
        [existingLead.org_id, actorId],
      )).rows[0];
      if (!ownerCheck?.is_owner || (orgId && existingLead.org_id !== orgId)) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }

      const { rows } = await client.query(
        `UPDATE mf_orgs.org_lead_submission
         SET status = $2,
             reviewed_by = CASE WHEN $2 = 'NEW' THEN NULL ELSE $3::uuid END,
             reviewed_at = CASE WHEN $2 = 'NEW' THEN NULL ELSE clock_timestamp() END,
             updated_at = clock_timestamp()
         WHERE id = $1
         RETURNING *`,
        [leadId, status, actorId],
      );
      if (!rows.length) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }

      const detailRow = (await client.query(
        `SELECT l.*,
                s.slug AS showcase_slug,
                s.title AS showcase_title,
                p.handle AS submitter_handle,
                p.stage_name AS submitter_stage_name
         FROM mf_orgs.org_lead_submission l
         LEFT JOIN mf_orgs.org_showcase_page s ON s.id = l.showcase_page_id
         LEFT JOIN mf_profile.public_search_profiles p ON p.account_id = l.submitter_id
         WHERE l.id = $1`,
        [leadId],
      )).rows[0] ?? rows[0];
      await client.query('COMMIT');
      return [200, { lead: mapLeadRow(detailRow) }];
    }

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
      const { rows: [existingMember] } = await client.query(
        `SELECT m.id, m.org_id, m.account_id, m.status, o.owner_id
         FROM mf_orgs.org_member m
         LEFT JOIN mf_orgs.org_profile o ON o.id = m.org_id
         WHERE m.id = $1
         FOR UPDATE OF m`,
        [memberId],
      );
      if (!existingMember) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      const isOwner = existingMember.owner_id === actorId;
      const isInvitee = existingMember.account_id === actorId;
      if (!isOwner && !isInvitee) {
        await client.query('ROLLBACK'); return [403, { error: 'FORBIDDEN' }];
      }
      if (!isOwner) {
        if (existingMember.status !== 'PENDING' || decision === 'REVOKED') {
          await client.query('ROLLBACK'); return [403, { error: 'INVALID_MEMBERSHIP_TRANSITION' }];
        }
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
      const { rows: [credit] } = await client.query(
        'SELECT id, account_id, status FROM mf_orgs.screen_credit WHERE id = $1',
        [creditId],
      );
      if (!credit) { await client.query('ROLLBACK'); return [404, { error: 'CREDIT_NOT_FOUND' }]; }
      if (credit.account_id === actorId) {
        await client.query('ROLLBACK'); return [403, { error: 'SELF_DISPUTE_FORBIDDEN' }];
      }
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
