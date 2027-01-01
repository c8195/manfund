import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';
import sharp from 'sharp';
import { getCraftById } from '../profile/craft-schemas.mjs';
import { PROJECT_TYPES, validateCompensation } from './opportunities.mjs';
import { watermarkWorkSample } from './assessments.mjs';
import { decodeSearchCursor, encodeSearchCursor, expandMultilingualQuery } from './search.mjs';

const digest = value => createHash('sha256').update(value).digest();
const EPHEMERAL_CURSOR_SECRET = randomBytes(32).toString('base64url');
function getCursorSecret() {
  const configured = process.env.SEARCH_CURSOR_SECRET?.trim();
  const isLive = process.env.MANFUND_MODE === 'live';
  if (configured && configured.length >= (isLive ? 32 : 16)) return configured;
  if (isLive) throw new Error('SEARCH_CURSOR_SECRET (>=32 chars) is required in live mode');
  return EPHEMERAL_CURSOR_SECRET;
}
const unavailable = [503, { error: 'OPPORTUNITIES_UNAVAILABLE' }];

const ALLOWED_TRANSITIONS = {
  DRAFT: new Set(['REVIEW']),
  REVIEW: new Set(['DRAFT', 'PUBLISHED']),
  PUBLISHED: new Set(['PAUSED', 'CLOSED']),
  PAUSED: new Set(['PUBLISHED', 'CLOSED']),
  CLOSED: new Set([]),
};

export const ALLOWED_PAY_STATUSES = new Set(['PAID', 'UNPAID']);
export const ALLOWED_PROJECT_FORMATS = new Set(PROJECT_TYPES);

export function escapeLike(value) {
  return String(value ?? '').replace(/[\\%_]/g, '\\$&');
}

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

export function validateOpportunitiesSearchParams(paramsInput) {
  const params = normalizeSearchParams(paramsInput);
  const q = String(params.get('q') ?? '').trim();
  const craftId = String(params.get('craftId') ?? '').trim();
  const department = String(params.get('department') ?? '').trim();
  const language = String(params.get('language') ?? '').trim().toLowerCase();
  const region = String(params.get('region') ?? '').trim();
  const payStatus = String(params.get('payStatus') ?? '').trim().toUpperCase();
  const format = String(params.get('format') ?? '').trim().toLowerCase();

  if (payStatus && !ALLOWED_PAY_STATUSES.has(payStatus)) {
    throw new Denied('INVALID_PAY_STATUS', 400);
  }
  if (format && !ALLOWED_PROJECT_FORMATS.has(format)) {
    throw new Denied('INVALID_FORMAT', 400);
  }

  const rawLimit = params.get('limit');
  let limit = 10;
  if (rawLimit !== null && String(rawLimit).trim() !== '') {
    const trimmed = String(rawLimit).trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Denied('INVALID_LIMIT', 400);
    }
    const parsedLimit = Number(trimmed);
    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
      throw new Denied('INVALID_LIMIT', 400);
    }
    limit = Math.min(parsedLimit, 50);
  }

  const cursorRaw = params.get('cursor');
  return { q, craftId, department, language, region, payStatus, format, limit, cursorRaw };
}

export function buildOpportunitiesWhere({
  craftId = '',
  department = '',
  language = '',
  region = '',
  payStatus = '',
  format = '',
  tsQueryText = '',
  terms = [],
} = {}) {
  if (payStatus && !ALLOWED_PAY_STATUSES.has(payStatus)) {
    throw new Denied('INVALID_PAY_STATUS', 400);
  }
  if (format && !ALLOWED_PROJECT_FORMATS.has(format)) {
    throw new Denied('INVALID_FORMAT', 400);
  }

  const clauses = [];
  const args = [];
  const push = (val) => {
    args.push(val);
    return `$${args.length}`;
  };

  if (craftId) clauses.push(`craft_id = ${push(craftId)}`);
  if (department) clauses.push(`department = ${push(department)}`);
  if (language) clauses.push(`lower(language) = ${push(language)}`);
  if (region) clauses.push(`lower(region) = lower(${push(region)})`);
  if (payStatus) clauses.push(`pay_status = ${push(payStatus)}`);
  if (format) clauses.push(`project_format = ${push(format)}`);

  let rankExpr = '1.0::real';
  if (tsQueryText) {
    const qArg = push(tsQueryText);
    const aliasArg = push(terms);
    rankExpr = `GREATEST(ts_rank(search_vector, websearch_to_tsquery('simple', ${qArg})), CASE WHEN craft_aliases && ${aliasArg}::text[] OR craft_id = ANY(${aliasArg}::text[]) THEN 0.5 ELSE 0.0 END)::real`;
    clauses.push(`(search_vector @@ websearch_to_tsquery('simple', ${qArg}) OR craft_aliases && ${aliasArg}::text[] OR craft_id = ANY(${aliasArg}::text[]))`);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return { clauses, args, rankExpr, whereSql };
}

class Denied extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

async function createSampleFixturePng() {
  return sharp({
    create: { width: 420, height: 220, channels: 4, background: { r: 18, g: 52, b: 48, alpha: 1 } },
  })
    .composite([{
      input: Buffer.from(`<svg width="420" height="220" xmlns="http://www.w3.org/2000/svg">
        <rect x="20" y="20" width="380" height="180" rx="12" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
        <text x="210" y="110" text-anchor="middle" dominant-baseline="middle" fill="rgba(255,255,255,0.18)" font-family="sans-serif" font-size="16">SYNTHETIC WORK SAMPLE</text>
      </svg>`),
      top: 0,
      left: 0,
      blend: 'over',
    }])
    .png()
    .toBuffer();
}

/**
 * PostgreSQL RLS-backed adapter for B05 projects, episodes, role calls,
 * permission-filtered multilingual FTS search, assessments, and watermarks.
 */
export async function postgresOpportunities(pool, request) {
  if (!pool) return unavailable;
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_opportunities, mf_assessments, mf_profile, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");
    const guard = await client.query(`SELECT ${databaseIdentityGuardSql()}
      AND current_user='mf_auth'
      AND row_security_active('mf_opportunities.project'::regclass)
      AND row_security_active('mf_opportunities.episode'::regclass)
      AND row_security_active('mf_opportunities.opportunity'::regclass)
      AND row_security_active('mf_assessments.assessment_task'::regclass)
      AND row_security_active('mf_assessments.room_invite'::regclass)
      AS ok`);
    if (!guard.rows[0]?.ok) throw new Denied('OPPORTUNITIES_UNAVAILABLE', 503);
    const result = await dispatch(client, request);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
    }
    if (error instanceof Denied) return [error.status, { error: error.message }];
    if (error?.code === '42501') return [403, { error: 'FORBIDDEN' }];
    if (error?.code === '22023') return [400, { error: /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'INVALID_REQUEST' }];
    if (error?.message?.includes('EPISODES_SERIES_ONLY')) return [400, { error: 'EPISODES_SERIES_ONLY' }];
    if (error?.code === '40001') return [409, { error: 'REVISION_CONFLICT' }];
    if (error?.code === '23P01') return [409, { error: /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'CONFLICT' }];
    if (error?.code === '23505') return [409, { error: 'DUPLICATE_RECORD' }];
    if (error?.code === '22P02') return [400, { error: 'INVALID_IDENTIFIER' }];
    return unavailable;
  } finally {
    client?.release(discard);
  }
}

async function resolveSession(client, token) {
  if (!token) return null;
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

async function dispatch(client, { route, method = 'GET', token, body = {}, params }) {
  const query = (sql, ...args) => client.query(sql, args);
  const one = async (sql, ...args) => (await query(sql, ...args)).rows[0];
  const run = async (sql, ...args) => (await query(sql, ...args)).rows;

  // Public permission-filtered multilingual search (MF-156 / MF-157 / MF-158)
  if (route === 'search' && method === 'GET') {
    const auth = token ? await resolveSession(client, token) : null;
    const scopeKey = auth ? auth.id : 'anon';
    const {
      q,
      craftId,
      department,
      language,
      region,
      payStatus,
      format,
      limit,
      cursorRaw,
    } = validateOpportunitiesSearchParams(params);

    const filterKey = JSON.stringify({
      q: q.toLowerCase(),
      craftId,
      department,
      language,
      region: region.toLowerCase(),
      payStatus,
      format,
    });
    let cursor = null;
    if (cursorRaw) {
      try {
        cursor = decodeSearchCursor({ cursor: cursorRaw, expectedScopeKey: scopeKey, expectedFilterKey: filterKey, secret: getCursorSecret() });
      } catch {
        throw new Denied('INVALID_CURSOR', 400);
      }
    }

    const terms = expandMultilingualQuery(q);
    const tsQueryText = terms.length > 0 ? terms.map(t => t.replace(/[':&|!()]/g, '')).filter(Boolean).join(' OR ') : '';
    const { clauses, args, rankExpr, whereSql } = buildOpportunitiesWhere({
      craftId,
      department,
      language,
      region,
      payStatus,
      format,
      tsQueryText,
      terms,
    });
    const countRow = await one(`SELECT count(*)::int AS total FROM mf_opportunities.public_search_opportunities ${whereSql}`, ...args);

    let cursorSql = '';
    const pageArgs = [...args];
    if (cursor) {
      pageArgs.push(cursor.rank, cursor.id);
      const rIdx = pageArgs.length - 1;
      const iIdx = pageArgs.length;
      cursorSql = clauses.length
        ? ` AND (${rankExpr}, id::text) < ($${rIdx}::real, $${iIdx}::text)`
        : ` WHERE (${rankExpr}, id::text) < ($${rIdx}::real, $${iIdx}::text)`;
    }
    pageArgs.push(limit + 1);
    const limIdx = pageArgs.length;

    const rows = await run(
      `SELECT id, project_id, project_title, project_format, department, craft_id, craft_label,
              title, duties, language, region, engagement_type, pay_status, currency,
              amount_min, amount_max, pay_basis, compensation_period, expenses_note,
              published_at, ${rankExpr} AS rank
       FROM mf_opportunities.public_search_opportunities
       ${whereSql}${cursorSql}
       ORDER BY rank DESC, id::text DESC
       LIMIT $${limIdx}`,
      ...pageArgs,
    );

    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = hasMore && last
      ? encodeSearchCursor({ rank: last.rank, id: last.id, scopeKey, filterKey, secret: getCursorSecret() })
      : null;

    // Also search opted-in PUBLIC creator profiles (MF-156 / MF-158 — zero private/legal/contact fields!)
    const profClauses = [];
    const profArgs = [];
    const pPush = val => { profArgs.push(val); return `$${profArgs.length}`; };
    if (craftId) profClauses.push(`craft_id = ${pPush(craftId)}`);
    if (department) profClauses.push(`department = ${pPush(department)}`);
    if (region) profClauses.push(`lower(coalesce(region, '')) = lower(${pPush(region)})`);
    if (language) profClauses.push(`${pPush(language)} = ANY(languages)`);
    if (terms.length > 0) {
      const tArg = pPush(terms);
      const qLike = pPush(`%${escapeLike(q.toLowerCase())}%`);
      profClauses.push(`(craft_id = ANY(${tArg}::text[]) OR craft_aliases && ${tArg}::text[] OR lower(stage_name) LIKE ${qLike} ESCAPE '\\' OR lower(coalesce(bio, '')) LIKE ${qLike} ESCAPE '\\' OR lower(handle) LIKE ${qLike} ESCAPE '\\')`);
    }
    const profWhere = profClauses.length ? `WHERE ${profClauses.join(' AND ')}` : '';
    const profileRows = await run(
      `SELECT account_id, handle, stage_name, pronouns, bio, craft_id, department, craft_label,
              region, work_mode, languages, cleared_portfolio_count
       FROM mf_profile.public_search_profiles ${profWhere}
       ORDER BY cleared_portfolio_count DESC, handle ASC LIMIT 20`,
      ...profArgs,
    );

    return [200, {
      total: countRow?.total ?? 0,
      expandedTerms: terms,
      items: page.map(r => ({
        id: r.id,
        projectId: r.project_id,
        projectTitle: r.project_title,
        projectFormat: r.project_format,
        department: r.department,
        craftId: r.craft_id,
        craftLabel: r.craft_label,
        title: r.title,
        duties: r.duties,
        language: r.language,
        region: r.region,
        engagementType: r.engagement_type,
        payStatus: r.pay_status,
        currency: r.currency,
        amountMin: r.amount_min !== null ? Number(r.amount_min) : null,
        amountMax: r.amount_max !== null ? Number(r.amount_max) : null,
        payBasis: r.pay_basis,
        compensationPeriod: r.compensation_period,
        expensesNote: r.expenses_note,
        publishedAt: r.published_at?.getTime() ?? null,
        rank: Number(r.rank),
      })),
      profiles: profileRows.map(p => ({
        accountId: p.account_id,
        handle: p.handle,
        stageName: p.stage_name,
        pronouns: p.pronouns,
        bio: p.bio,
        craftId: p.craft_id,
        department: p.department,
        craftLabel: p.craft_label,
        region: p.region,
        workMode: p.work_mode,
        languages: p.languages ?? [],
        clearedPortfolioCount: p.cleared_portfolio_count ?? 0,
      })),
      nextCursor,
    }];
  }

  // Public/owner detail view for /opportunities/[id] (MF-080 / MF-081 / MF-082)
  if (route === 'detail' && method === 'GET') {
    const oppId = String(params.get('id') ?? '').trim();
    if (!oppId) throw new Denied('OPPORTUNITY_NOT_FOUND', 404);
    const auth = token ? await resolveSession(client, token) : null;
    let row = await one('SELECT * FROM mf_opportunities.published_role_calls WHERE id=$1', oppId);
    let isOwner = false;
    if (!row && auth) {
      row = await one(
        `SELECT o.id, o.project_id, p.title AS project_title, p.format AS project_format,
                o.department, o.craft_id, t.label AS craft_label, o.title, o.duties,
                o.language, o.region, o.engagement_type, o.pay_status, o.currency,
                o.amount_min, o.amount_max, o.pay_basis, o.compensation_period, o.expenses_note,
                o.status, o.version, o.published_at, o.updated_at,
                p.publisher_verified, p.photo_id_live_match, p.evidence_status
         FROM mf_opportunities.opportunity o
         JOIN mf_opportunities.project p ON p.id = o.project_id
         JOIN mf_profile.taxonomy_node t ON t.id = o.craft_id
         WHERE o.id=$1 AND o.owner_id=$2`,
        oppId, auth.id,
      );
      if (row) isOwner = true;
    }
    if (!row) throw new Denied('OPPORTUNITY_NOT_FOUND', 404);
    if (auth && !isOwner) {
      isOwner = Boolean(await one('SELECT id FROM mf_opportunities.opportunity WHERE id=$1 AND owner_id=$2', oppId, auth.id));
    }
    const assessmentTasks = auth && !isOwner ? await run(`
      SELECT t.id,t.title,t.duration_minutes AS "minutes", t.permitted_materials AS "materials",
        EXISTS (SELECT FROM mf_assessments.attempt a WHERE a.task_id=t.id AND a.applicant_id=$2
          AND a.status='SUBMITTED' AND btrim(a.submission_summary)<>'') AS submitted
      FROM mf_assessments.assessment_task t
      WHERE t.opportunity_id=$1 AND t.status='OPEN' AND NOT t.confidential
      ORDER BY t.created_at, t.id`, oppId, auth.id) : [];
    const draft = auth
      ? await one('SELECT id, cover_note, qualifying_basis, status, updated_at, version FROM mf_opportunities.application_draft WHERE opportunity_id=$1 AND applicant_id=$2 ORDER BY updated_at DESC LIMIT 1', oppId, auth.id)
      : null;
    return [200, {
      opportunity: {
        id: row.id,
        projectId: row.project_id,
        projectTitle: row.project_title,
        projectFormat: row.project_format,
        department: row.department,
        craftId: row.craft_id,
        craftLabel: row.craft_label,
        title: row.title,
        duties: row.duties,
        language: row.language,
        region: row.region,
        engagementType: row.engagement_type,
        payStatus: row.pay_status,
        currency: row.currency,
        amountMin: row.amount_min !== null ? Number(row.amount_min) : null,
        amountMax: row.amount_max !== null ? Number(row.amount_max) : null,
        payBasis: row.pay_basis,
        compensationPeriod: row.compensation_period,
        expensesNote: row.expenses_note,
        status: row.status ?? 'PUBLISHED',
        version: row.version,
        publisherVerified: isOwner && row.publisher_verified !== undefined ? Boolean(row.publisher_verified && row.photo_id_live_match) : true,
        projectEvidenceStatus: isOwner && row.evidence_status !== undefined ? row.evidence_status : 'APPROVED',
        requiresVault: false,
        isOwner, assessmentTasks,
      },
      draft: draft ? { id: draft.id, version: draft.version, qualifyingBasis: draft.qualifying_basis, coverNote: draft.cover_note, status: draft.status, updatedAt: draft.updated_at.getTime() } : null,
    }];
  }

  // Real sharp watermark preview endpoint (MF-090) — distinct bytes + SHA-256 per evaluator + optional DB persist (B-12)
  if (route === 'assessments/watermark' && method === 'POST') {
    const auth = await resolveSession(client, token);
    const alias = String(body.evaluatorAlias ?? '').trim();
    if (!alias) throw new Denied('EVALUATOR_ALIAS_REQUIRED', 400);
    const base = await createSampleFixturePng();
    const marked = await watermarkWorkSample(base, {
      evaluatorAlias: alias,
      projectLabel: String(body.projectLabel ?? 'MAN-FUND SAMPLE').slice(0, 48),
    });
    let persisted = false;
    const attemptId = String(body.attemptId ?? '').trim();
    if (auth && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(attemptId)) {
      const owned = await one(
        `SELECT att.id FROM mf_assessments.attempt att
         JOIN mf_assessments.assessment_task t ON t.id = att.task_id
         WHERE att.id = $1 AND t.owner_id = $2`,
        attemptId,
        auth.id,
      );
      if (owned) {
        await query(
          `INSERT INTO mf_assessments.watermarked_sample (id, attempt_id, owner_id, evaluator_alias, derivative_sha256)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (attempt_id, evaluator_alias) DO UPDATE SET derivative_sha256 = EXCLUDED.derivative_sha256`,
          randomUUID(),
          attemptId,
          auth.id,
          marked.evaluatorAlias,
          marked.sha256,
        );
        persisted = true;
      }
    }
    return [200, {
      evaluatorAlias: marked.evaluatorAlias,
      sha256: marked.sha256,
      contentType: marked.contentType,
      originalUrl: null,
      persisted,
      dataUrl: `data:image/png;base64,${marked.bytes.toString('base64')}`,
    }];
  }

  // All remaining routes require an active authenticated session
  const auth = await resolveSession(client, token);
  if (!auth) throw new Denied('SESSION_REQUIRED', 401);
  const { id, account } = auth;

  if (route === 'projects' && method === 'GET') {
    const projects = await run('SELECT * FROM mf_opportunities.project WHERE owner_id=$1 ORDER BY created_at DESC', id);
    const episodes = await run('SELECT * FROM mf_opportunities.episode WHERE owner_id=$1 ORDER BY episode_number', id);
    return [200, {
      projects: projects.map(p => ({
        id: p.id,
        title: p.title,
        format: p.format,
        region: p.region,
        primaryLanguage: p.primary_language,
        summary: p.summary,
        publisherVerified: p.publisher_verified,
        photoIdLiveMatch: p.photo_id_live_match,
        evidenceStatus: p.evidence_status,
        evidenceNote: p.evidence_note ?? '',
        evidenceRef: p.evidence_ref,
        requiresVault: false,
        version: p.version,
        episodes: episodes.filter(e => e.project_id === p.id).map(e => ({
          id: e.id, episodeNumber: e.episode_number, title: e.title,
        })),
      })),
    }];
  }

  if (route === 'projects' && method === 'POST') {
    if (body.projectId && body.action) {
      const action = String(body.action).trim().toUpperCase();
      if (!['SUBMIT', 'APPEAL'].includes(action)) throw new Denied('INVALID_VERIFICATION_ACTION', 400);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1) {
        throw new Denied('EXPECTED_VERSION_REQUIRED', 400);
      }
      const res = await one(
        'SELECT mf_opportunities.submit_project_verification($1, $2::uuid, $3::integer, $4, $5) AS result',
        digest(token),
        String(body.projectId).trim(),
        body.expectedVersion,
        action,
        String(body.note ?? '').trim(),
      );
      return [200, res?.result ?? {}];
    }
    if (!account.age_eligible || !account.email_verified_at || !account.phone_verified_at) {
      throw new Denied('REGISTRATION_INCOMPLETE', 403);
    }
    const title = String(body.title ?? '').trim();
    const format = String(body.format ?? '').toLowerCase();
    const region = String(body.region ?? '').trim();
    const primaryLanguage = String(body.primaryLanguage ?? '').trim().toLowerCase();
    if (!title) throw new Denied('PROJECT_TITLE_REQUIRED', 400);
    if (!PROJECT_TYPES.includes(format)) throw new Denied('INVALID_PROJECT_FORMAT', 400);
    if (!region || !primaryLanguage) throw new Denied('REGION_LANGUAGE_REQUIRED', 400);
    const p = await one(
      `INSERT INTO mf_opportunities.project(id, owner_id, title, format, region, primary_language, summary)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      randomUUID(), id, title, format, region, primaryLanguage, String(body.summary ?? '').trim(),
    );
    return [201, {
      id: p.id, title: p.title, format: p.format, region: p.region, primaryLanguage: p.primary_language,
      summary: p.summary, publisherVerified: p.publisher_verified, photoIdLiveMatch: p.photo_id_live_match,
      evidenceStatus: p.evidence_status, requiresVault: false, version: p.version, episodes: [],
    }];
  }

  if (route === 'projects/episodes' && method === 'POST') {
    const projectId = String(body.projectId ?? '').trim();
    const epNum = Number(body.episodeNumber);
    const title = String(body.title ?? '').trim();
    if (!projectId || !Number.isInteger(epNum) || epNum < 1 || !title) throw new Denied('INVALID_EPISODE', 400);
    const p = await one('SELECT id, format FROM mf_opportunities.project WHERE id=$1 AND owner_id=$2', projectId, id);
    if (!p) throw new Denied('PROJECT_NOT_FOUND', 404);
    if (p.format !== 'series') throw new Denied('EPISODES_SERIES_ONLY', 400);
    const ep = await one(
      'INSERT INTO mf_opportunities.episode(id, project_id, owner_id, episode_number, title) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      randomUUID(), projectId, id, epNum, title,
    );
    return [201, { id: ep.id, projectId: ep.project_id, episodeNumber: ep.episode_number, title: ep.title }];
  }

  if (route === 'list' && method === 'GET') {
    const rows = await run(
      `SELECT o.*, p.title AS project_title, p.format AS project_format,
              p.publisher_verified, p.photo_id_live_match, p.evidence_status
       FROM mf_opportunities.opportunity o
       JOIN mf_opportunities.project p ON p.id = o.project_id
       WHERE o.owner_id=$1 ORDER BY o.created_at DESC`,
      id,
    );
    return [200, {
      opportunities: rows.map(r => ({
        id: r.id, projectId: r.project_id, projectTitle: r.project_title, projectFormat: r.project_format,
        department: r.department, craftId: r.craft_id, title: r.title, duties: r.duties,
        language: r.language, region: r.region, engagementType: r.engagement_type, payStatus: r.pay_status,
        currency: r.currency,
        amountMin: r.amount_min !== null ? Number(r.amount_min) : null,
        amountMax: r.amount_max !== null ? Number(r.amount_max) : null,
        payBasis: r.pay_basis, compensationPeriod: r.compensation_period, expensesNote: r.expenses_note,
        status: r.status, version: r.version, requiresVault: false,
        projectEvidenceStatus: r.evidence_status,
        publisherVerified: r.publisher_verified && r.photo_id_live_match,
      })),
    }];
  }

  if (route === 'create' && method === 'POST') {
    const projectId = String(body.projectId ?? '').trim();
    const p = await one('SELECT id, region, primary_language FROM mf_opportunities.project WHERE id=$1 AND owner_id=$2', projectId, id);
    if (!p) throw new Denied('PROJECT_NOT_FOUND', 404);
    const craft = getCraftById(String(body.craftId ?? ''));
    if (!craft) throw new Denied('INVALID_CRAFT_ID', 400);
    const title = String(body.title ?? '').trim();
    if (!title) throw new Denied('OPPORTUNITY_TITLE_REQUIRED', 400);
    let comp;
    try { comp = validateCompensation(body); } catch (e) { throw new Denied(e.message, 400); }
    const row = await one(
      `INSERT INTO mf_opportunities.opportunity(
        id, project_id, owner_id, department, craft_id, title, duties, language, region,
        engagement_type, pay_status, currency, amount_min, amount_max, pay_basis, compensation_period, expenses_note
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
      randomUUID(), projectId, id, craft.department, craft.id, title,
      String(body.duties ?? '').trim(),
      String(body.language ?? p.primary_language).trim().toLowerCase(),
      String(body.region ?? p.region).trim(),
      comp.engagementType, comp.payStatus, comp.currency, comp.amountMin, comp.amountMax,
      comp.payBasis, comp.compensationPeriod, comp.expensesNote,
    );
    return [201, {
      id: row.id, projectId: row.project_id, craftId: row.craft_id, department: row.department,
      title: row.title, status: row.status, version: row.version, explicitLabel: comp.explicitLabel,
      requiresVault: false,
    }];
  }

  if (route === 'transition' && method === 'POST') {
    const oppId = String(body.opportunityId ?? '').trim();
    const nextStatus = String(body.nextStatus ?? '').toUpperCase();
    const opp = await one(
      `SELECT o.*, p.publisher_verified, p.photo_id_live_match, p.evidence_status
       FROM mf_opportunities.opportunity o
       JOIN mf_opportunities.project p ON p.id = o.project_id
       WHERE o.id=$1 AND o.owner_id=$2 FOR UPDATE OF o`,
      oppId, id,
    );
    if (!opp) throw new Denied('OPPORTUNITY_NOT_FOUND', 404);
    // DEF-012: Require positive integer expectedVersion to prevent silent optimistic-locking bypass.
    if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1) {
      throw new Denied('EXPECTED_VERSION_REQUIRED', 400);
    }
    if (body.expectedVersion !== opp.version) {
      throw new Denied('VERSION_CONFLICT', 409);
    }
    if (!ALLOWED_TRANSITIONS[opp.status]?.has(nextStatus)) {
      throw new Denied('INVALID_TRANSITION', 400);
    }
    if (nextStatus === 'PUBLISHED') {
      if (!opp.publisher_verified || !opp.photo_id_live_match) {
        throw new Denied('PUBLISHER_VERIFICATION_REQUIRED', 403);
      }
      if (opp.evidence_status !== 'APPROVED') {
        throw new Denied('PROJECT_EVIDENCE_REQUIRED', 403);
      }
    }
    const updated = await one(
      `UPDATE mf_opportunities.opportunity
       SET status=$2, version=version+1, updated_at=clock_timestamp(),
           published_at=CASE WHEN $2='PUBLISHED' AND published_at IS NULL THEN clock_timestamp() ELSE published_at END
       WHERE id=$1 AND owner_id=$3 RETURNING *`,
      oppId, nextStatus, id,
    );
    await query(
      `INSERT INTO mf_opportunities.opportunity_version(id, opportunity_id, owner_id, version, status, snapshot)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      randomUUID(), oppId, id, updated.version, updated.status,
      JSON.stringify({ title: updated.title, payStatus: updated.pay_status, amountMin: updated.amount_min, amountMax: updated.amount_max }),
    );
    return [200, { id: updated.id, status: updated.status, version: updated.version }];
  }

  if (route === 'assessments/tasks' && method === 'GET') {
    const tasks = await run('SELECT * FROM mf_assessments.assessment_task WHERE owner_id=$1 ORDER BY created_at DESC', id);
    const invites = await run('SELECT * FROM mf_assessments.room_invite WHERE owner_id=$1 OR applicant_id=$1 ORDER BY created_at DESC', id);
    const attempts = await run(
      `SELECT att.id, att.task_id, att.applicant_id, att.status, att.submission_summary,
              hr.handle_canonical AS applicant_handle
       FROM mf_assessments.attempt att
       JOIN mf_assessments.assessment_task t ON t.id = att.task_id
       LEFT JOIN mf_profile.handle_reservation hr ON hr.account_id = att.applicant_id
       WHERE t.owner_id = $1 OR att.applicant_id = $1
       ORDER BY att.created_at DESC`,
      id,
    );
    return [200, {
      tasks: tasks.map(t => ({
        id: t.id, opportunityId: t.opportunity_id, title: t.title, craftId: t.craft_id,
        durationMinutes: t.duration_minutes, paid: t.paid, confidential: t.confidential,
        requiresAssessmentRoom: t.requires_assessment_room, grantsReusableCredential: false,
        status: t.status, holdReason: t.hold_reason,
      })),
      invites: invites.map(inv => ({
        id: inv.id, taskId: inv.task_id, applicantId: inv.applicant_id,
        assignedAssetIds: inv.assigned_asset_ids, expiresAt: inv.expires_at.getTime(),
        confersVaultMembership: false,
      })),
      attempts: attempts.map(att => ({
        id: att.id, taskId: att.task_id, applicantId: att.applicant_id,
        applicantHandle: att.applicant_handle ?? null,
        status: att.status, submissionSummary: att.submission_summary,
      })),
    }];
  }

  if (route === 'assessments/tasks' && method === 'POST') {
    const opportunityId = String(body.opportunityId ?? '').trim();
    const craft = getCraftById(String(body.craftId ?? ''));
    const title = String(body.title ?? '').trim();
    const durationMinutes = Number(body.durationMinutes);
    if (!opportunityId || !craft || !title || !Number.isFinite(durationMinutes) || durationMinutes < 5) {
      throw new Denied('INVALID_TASK', 400);
    }
    // DEF-009: Enforce caller owns the referenced opportunity.
    const ownedOpp = await one('SELECT id FROM mf_opportunities.opportunity WHERE id=$1 AND owner_id=$2', opportunityId, id);
    if (!ownedOpp) throw new Denied('OPPORTUNITY_NOT_FOUND', 404);
    const paid = body.paid === true;
    const confidential = body.confidential === true;
    const productionUseDisallowed = body.productionUseDisallowed !== false;
    const excessive = !paid && (durationMinutes > 120 || !productionUseDisallowed);
    const t = await one(
      `INSERT INTO mf_assessments.assessment_task(
        id, owner_id, opportunity_id, title, craft_id, duration_minutes, paid,
        confidential, requires_assessment_room, production_use_disallowed, permitted_materials, status, hold_reason
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12) RETURNING *`,
      randomUUID(), id, opportunityId, title, craft.id, durationMinutes, paid,
      confidential, productionUseDisallowed, String(body.permittedMaterials ?? '').trim(),
      excessive ? 'HELD_FOR_REVIEW' : 'OPEN', excessive ? 'ANTI_FREE_LABOR_CAP' : null,
    );
    return [201, {
      id: t.id, title: t.title, status: t.status, holdReason: t.hold_reason,
      requiresAssessmentRoom: t.requires_assessment_room, grantsReusableCredential: false,
    }];
  }

  if (route === 'assessments/room-invite' && method === 'POST') {
    const taskId = String(body.taskId ?? '').trim();
    const applicantId = String(body.applicantId ?? id).trim();
    const assets = Array.isArray(body.assignedAssetIds) ? body.assignedAssetIds.map(String).filter(Boolean) : [];
    const ttlMinutes = Math.min(Math.max(Number(body.ttlMinutes ?? 60), 1), 10080);
    if (!taskId || !assets.length) throw new Denied('INVALID_ROOM_INVITE', 400);
    // DEF-010: Enforce caller owns the assessment task before issuing a room invite.
    const ownedTask = await one('SELECT id FROM mf_assessments.assessment_task WHERE id=$1 AND owner_id=$2', taskId, id);
    if (!ownedTask) throw new Denied('TASK_NOT_FOUND', 404);
    const inv = await one(
      `INSERT INTO mf_assessments.room_invite(id, task_id, owner_id, applicant_id, assigned_asset_ids, expires_at)
       VALUES ($1,$2,$3,$4,$5,clock_timestamp() + ($6 || ' minutes')::interval) RETURNING *`,
      randomUUID(), taskId, id, applicantId, assets, String(ttlMinutes),
    );
    return [201, {
      id: inv.id, taskId: inv.task_id, assignedAssetIds: inv.assigned_asset_ids,
      expiresAt: inv.expires_at.getTime(), confersVaultMembership: false,
    }];
  }

  if (route === 'admin/review' && method === 'POST') {
    const res = await one('SELECT mf_opportunities.b05_admin($1, $2::jsonb) AS result', digest(token), JSON.stringify(body));
    return [200, res?.result ?? {}];
  }

  if (route === 'drafts' && method === 'GET') {
    const rows = await run(
      `SELECT d.id, d.opportunity_id, d.cover_note, d.status, d.updated_at, d.version
       FROM mf_opportunities.application_draft d
       WHERE d.applicant_id=$1 ORDER BY d.updated_at DESC`,
      id,
    );
    return [200, {
      drafts: rows.map(d => ({
        id: d.id, version: d.version, opportunityId: d.opportunity_id, coverNote: d.cover_note,
        status: d.status, updatedAt: d.updated_at.getTime(),
      })),
    }];
  }

  if (route === 'drafts' && method === 'POST') {
    const oppId = String(body.opportunityId ?? '').trim();
    const coverNote = String(body.coverNote ?? '').trim();
    if (!oppId) throw new Denied('OPPORTUNITY_REQUIRED', 400);
    const basis = body.qualifyingBasis ?? null;
    if (basis !== null && !['PROVISIONAL_PENDING_REVIEW','CLEARED_PORTFOLIO','ASSESSMENT_PASS'].includes(basis)) {
      throw new Denied('INVALID_QUALIFYING_BASIS', 400);
    }
    await query('SELECT pg_advisory_xact_lock(hashtextextended($1,83007))', id + ':' + oppId);
    const existing = await one('SELECT id, version FROM mf_opportunities.application_draft WHERE opportunity_id=$1 AND applicant_id=$2 AND status=$3 FOR UPDATE', oppId, id, 'DRAFT');
    let saved;
    if (existing) {
      if (!Number.isInteger(body.expectedVersion) || existing.version !== body.expectedVersion) throw new Denied('DRAFT_VERSION_CONFLICT', 409);
      saved = await one(
        'UPDATE mf_opportunities.application_draft SET cover_note=$2, qualifying_basis=coalesce($3,qualifying_basis), version=version+1, updated_at=clock_timestamp() WHERE id=$1 RETURNING *',
        existing.id, coverNote, basis,
      );
    } else {
      const visible = await one('SELECT id FROM mf_opportunities.public_search_opportunities WHERE id=$1', oppId);
      if (!visible) throw new Denied('OPPORTUNITY_NOT_OPEN', 409);
      saved = await one(
        'INSERT INTO mf_opportunities.application_draft(id, opportunity_id, applicant_id, cover_note, qualifying_basis) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        randomUUID(), oppId, id, coverNote, basis,
      );
    }
    return [200, { id: saved.id, version: saved.version, opportunityId: saved.opportunity_id, qualifyingBasis: saved.qualifying_basis, coverNote: saved.cover_note, status: saved.status, updatedAt: saved.updated_at.getTime() }];
  }

  if (route === 'drafts/submit' && method === 'POST') {
    const draftId = String(body.draftId ?? '').trim();
    const draft = await one('SELECT * FROM mf_opportunities.application_draft WHERE id=$1 AND applicant_id=$2 FOR UPDATE', draftId, id);
    if (!draft) throw new Denied('DRAFT_NOT_FOUND', 404);
    // DEF-011: Prevent duplicate submission replay overwriting timestamps.
    if (draft.status !== 'DRAFT') throw new Denied('ALREADY_SUBMITTED', 409);
    const open = await one('SELECT id FROM mf_opportunities.public_search_opportunities WHERE id=$1', draft.opportunity_id);
    if (!open) {
      // Preserve saved draft intact when role call pauses or closes (AT-MF-080)
      throw new Denied('OPPORTUNITY_NOT_OPEN', 409);
    }
    const updated = await one(
      "UPDATE mf_opportunities.application_draft SET status='SUBMITTED', updated_at=clock_timestamp() WHERE id=$1 AND status='DRAFT' RETURNING *",
      draftId,
    );
    return [200, { id: updated.id, opportunityId: updated.opportunity_id, status: updated.status, coverNote: updated.cover_note }];
  }

  if (route === 'assessments/attempt' && method === 'POST') {
    const taskId = String(body.taskId ?? '').trim();
    const summary = String(body.submissionSummary ?? '').trim();
    if (!taskId || !summary) throw new Denied('INVALID_ATTEMPT', 400);
    const t = await one('SELECT id, opportunity_id, status FROM mf_assessments.assessment_task WHERE id=$1', taskId);
    if (!t || t.status !== 'OPEN') throw new Denied('TASK_NOT_OPEN', 409);
    const hidden = await one(
      "SELECT mf_governance.is_target_hidden('OPPORTUNITY', $1::uuid) AS hidden",
      t.opportunity_id,
    );
    if (hidden?.hidden) throw new Denied('TASK_NOT_OPEN', 409);
    const row = await one(
      'INSERT INTO mf_assessments.attempt(id, task_id, applicant_id, submission_summary) VALUES ($1,$2,$3,$4) RETURNING *',
      randomUUID(), taskId, id, summary,
    );
    return [201, { id: row.id, taskId: row.task_id, status: row.status, submissionSummary: row.submission_summary }];
  }

  if (route === 'assessments/evaluate' && method === 'POST') {
    const attemptId = String(body.attemptId ?? '').trim();
    const preview = await one(
      `SELECT att.id, att.applicant_id, att.recused_evaluator_ids, t.owner_id AS task_owner_id
       FROM mf_assessments.attempt att
       JOIN mf_assessments.assessment_task t ON t.id = att.task_id
       WHERE att.id=$1`,
      attemptId,
    );
    if (!preview) throw new Denied('ATTEMPT_NOT_FOUND', 404);
    // DEF-008: Forbid self-evaluation and require caller to own the task BEFORE locking FOR UPDATE.
    if (preview.applicant_id === id) throw new Denied('SELF_EVALUATION_DENIED', 403);
    if (preview.task_owner_id !== id) throw new Denied('FORBIDDEN', 403);
    const attempt = await one('SELECT * FROM mf_assessments.attempt WHERE id=$1 FOR UPDATE', attemptId);
    if (!attempt) throw new Denied('FORBIDDEN', 403);
    if (body.conflictDeclared === true) {
      await query(
        'UPDATE mf_assessments.attempt SET recused_evaluator_ids = array_append(recused_evaluator_ids, $2::uuid) WHERE id=$1',
        attemptId, id,
      );
      return [200, { status: 'RECUSED', attemptId }];
    }
    if ((attempt.recused_evaluator_ids ?? []).includes(id)) throw new Denied('EVALUATOR_RECUSED', 403);
    const score = Number(body.score);
    if (!Number.isFinite(score) || score < 0 || score > 100) throw new Denied('INVALID_SCORE', 400);
    const updated = await one(
      `UPDATE mf_assessments.attempt
       SET original_evaluator_id=$2, human_score=$3, human_notes=$4, advisory_suggestion=$5, status='EVALUATED'
       WHERE id=$1 RETURNING *`,
      attemptId, id, Math.round(score), String(body.notes ?? '').trim(),
      body.advisorySuggestion ? String(body.advisorySuggestion).trim() : null,
    );
    return [200, {
      id: updated.id, status: updated.status,
      signedHumanOutcome: { score: updated.human_score, notes: updated.human_notes },
      advisorySuggestion: updated.advisory_suggestion,
      automatedSuggestionSeparated: true,
    }];
  }

  if (route === 'assessments/appeal' && method === 'POST') {
    const attemptId = String(body.attemptId ?? '').trim();
    const reason = String(body.reason ?? '').trim();
    if (!attemptId || reason.length < 3) throw new Denied('INVALID_APPEAL', 400);
    const attempt = await one('SELECT * FROM mf_assessments.attempt WHERE id=$1', attemptId);
    if (!attempt || attempt.applicant_id !== id) throw new Denied('FORBIDDEN', 403);
    const requestedReviewerId = body.reviewerId ? String(body.reviewerId).trim() : null;
    if (requestedReviewerId && (requestedReviewerId === attempt.original_evaluator_id || (attempt.recused_evaluator_ids ?? []).includes(requestedReviewerId))) {
      throw new Denied('APPEAL_REQUIRES_DIFFERENT_REVIEWER', 409);
    }
    // DEF-013: Submit via SECURITY DEFINER helper; never allow applicant to self-assign reviewer_id.
    const appeal = await one('SELECT mf_assessments.submit_appeal($1, $2::uuid, $3) AS result', digest(token), attemptId, reason);
    return [201, appeal.result];
  }

  if (route === 'assessments/appeal/decide' && method === 'POST') {
    const appealId = String(body.appealId ?? '').trim();
    const decision = String(body.decision ?? '').trim().toUpperCase();
    const note = String(body.note ?? '').trim();
    if (!appealId || !['UPHELD', 'OVERTURNED', 'REMANDED'].includes(decision)) {
      throw new Denied('INVALID_APPEAL_DECISION', 400);
    }
    const decided = await one(
      'SELECT mf_assessments.decide_appeal($1, $2::uuid, $3, $4) AS result',
      digest(token), appealId, decision, note,
    );
    return [200, decided.result];
  }

  if (route === 'assessments/room-open' && method === 'POST') {
    const inviteId = String(body.inviteId ?? '').trim();
    const assetId = String(body.assetId ?? '').trim();
    const inv = await one('SELECT * FROM mf_assessments.room_invite WHERE id=$1', inviteId);
    if (!inv || (inv.applicant_id !== id && inv.owner_id !== id)) throw new Denied('FORBIDDEN', 403);
    if (inv.expires_at.getTime() <= Date.now()) throw new Denied('ROOM_EXPIRED', 403);
    if (body.listVault === true) throw new Denied('VAULT_ACCESS_DENIED', 403);
    if (!inv.assigned_asset_ids.includes(assetId)) throw new Denied('ASSET_NOT_ASSIGNED', 403);
    const alias = `MF-RM-${createHash('sha256').update(`${id}:${assetId}`).digest('hex').slice(0, 8).toUpperCase()}`;
    const base = await createSampleFixturePng();
    const marked = await watermarkWorkSample(base, { evaluatorAlias: alias, projectLabel: 'ASSESSMENT ROOM' });
    return [200, {
      allowed: true,
      assetId,
      confersVaultMembership: false,
      expiresAt: inv.expires_at.getTime(),
      viewerAlias: marked.evaluatorAlias,
      sha256: marked.sha256,
      contentType: marked.contentType,
      imageDataUrl: `data:image/png;base64,${marked.bytes.toString('base64')}`,
    }];
  }

  throw new Denied('NOT_FOUND', 404);
}
