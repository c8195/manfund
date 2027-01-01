import { randomUUID } from 'node:crypto';
import {
  asOptionalUuid,
  asUuid,
  encryptSlashHmacSecret,
  executeSlashCommandWebhook,
  generateOpaqueToken,
  M9_SPACES_BOTS_ROUTES,
  sha256Buffer,
  SpacesBotsValidationError,
  VALID_SPACE_MEMBER_STATUSES,
  VALID_SPACE_ROLES,
  validateBotCreateInput,
  validateOAuthAppInput,
  validateOAuthAuthorizeInput,
  validateOAuthTokenExchangeInput,
  validateSlashCommandInput,
  validateSubcommunityInput,
} from './spaces-bots.mjs';
import { stripBidiChars } from '../platform/markdown-safe.mjs';

const OPTIONAL_AUTH_ROUTES = new Set(['spaces', 'spaces/detail']);
const PUBLIC_PKCE_ROUTES = new Set(['oauth/token']);
const OAUTH_BEARER_ROUTES = new Set(['oauth/userinfo']);
const BOT_TOKEN_ROUTES = new Set(['bots/post']);

const BOT_SELECT_COLS = `
  id, account_id, owner_id, bot_handle, display_name,
  description, scopes, disabled_at, created_at, updated_at
`;

const SLASH_SELECT_COLS = `
  id, owner_id, channel_id, subcommunity_id, trigger_word,
  display_name, description, auto_complete, auto_complete_hint,
  target_url, enabled, created_at, updated_at
`;

const OAUTH_APP_SELECT_COLS = `
  id, owner_id, client_id, display_name, description, homepage_url,
  redirect_uris, scopes, is_trusted, is_public, require_pkce,
  enabled, created_at, updated_at
`;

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

function mapPgError(err) {
  if (err instanceof SpacesBotsValidationError) {
    return [err.status, { error: err.code, ...(err.extra || {}) }];
  }
  const rawMsg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';

  if (rawMsg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (rawMsg.includes('PKCE_INVALID') || code === '28P01') {
    return [401, { error: 'INVALID_PKCE_GRANT' }];
  }
  if (rawMsg.includes('BOT_CANNOT_CREATE_BOT')) {
    return [403, { error: 'BOT_CANNOT_CREATE_BOT' }];
  }
  if (rawMsg.includes('SUBCOMMUNITY_MEMBERSHIP_REQUIRED')) {
    return [403, { error: 'SUBCOMMUNITY_MEMBERSHIP_REQUIRED' }];
  }
  if (rawMsg.includes('BOT_HANDLE_TAKEN')) {
    return [409, { error: 'BOT_HANDLE_TAKEN' }];
  }
  if (rawMsg === 'NOT_FOUND' || rawMsg.endsWith('_NOT_FOUND')) {
    return [404, { error: rawMsg }];
  }
  if (code === '42501' || rawMsg.includes('FORBIDDEN')) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'FORBIDDEN';
    return [403, { error: safe }];
  }
  if (code === '23505') {
    const constraint = String(err?.constraint || '');
    if (constraint.includes('bot_handle') || constraint.includes('handle')) {
      return [409, { error: 'BOT_HANDLE_TAKEN' }];
    }
    if (constraint.includes('slug')) return [409, { error: 'SLUG_CONFLICT' }];
    if (constraint.includes('domain')) return [409, { error: 'DOMAIN_CONFLICT' }];
    if (constraint.includes('trigger_word')) return [409, { error: 'TRIGGER_WORD_CONFLICT' }];
    if (constraint.includes('client_id')) return [409, { error: 'CLIENT_ID_CONFLICT' }];
    return [409, { error: 'CONFLICT' }];
  }
  if (
    code === '23514' ||
    code === '22023' ||
    code === '22P02' ||
    code === 'P0001' ||
    rawMsg.startsWith('INVALID_') ||
    rawMsg.startsWith('OAUTH_')
  ) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'INVALID_REQUEST';
    return [400, { error: safe }];
  }
  if (code === '23503') return [400, { error: 'REFERENCE_NOT_FOUND' }];
  return [500, { error: 'COMMUNITY_M9_ERROR' }];
}

function formatSpaceRow(r) {
  return {
    id: r.id,
    slug: r.slug,
    displayName: r.display_name,
    ownerId: r.owner_id,
    ownerHandle: r.owner_handle ?? null,
    ownerStageName: r.owner_stage_name ?? null,
    description: r.description ?? '',
    domain: r.domain ?? null,
    isRoot: Boolean(r.is_root),
    defaultLocale: r.default_locale ?? 'en',
    rulesMarkdown: r.rules_markdown ?? '',
    discoverable: Boolean(r.discoverable),
    cacheVersion: Number(r.cache_version ?? 1),
    memberCount: r.member_count !== undefined ? Number(r.member_count) : undefined,
    myRole: r.my_role ?? null,
    myStatus: r.my_status ?? null,
    isMember: Boolean(r.my_status === 'ACTIVE' || r.is_owner),
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? r.created_at,
  };
}

function formatBotRow(r) {
  return {
    id: r.id,
    accountId: r.account_id,
    ownerId: r.owner_id,
    botHandle: r.bot_handle,
    displayName: r.display_name,
    description: r.description ?? '',
    scopes: Array.isArray(r.scopes) ? r.scopes : [],
    disabledAt: r.disabled_at ?? null,
    active: !r.disabled_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? r.created_at,
  };
}

function formatSlashCommandRow(r) {
  return {
    id: r.id,
    ownerId: r.owner_id,
    channelId: r.channel_id ?? null,
    subcommunityId: r.subcommunity_id ?? null,
    triggerWord: r.trigger_word,
    displayName: r.display_name ?? `/${r.trigger_word}`,
    description: r.description ?? '',
    autoComplete: Boolean(r.auto_complete),
    autoCompleteHint: r.auto_complete_hint ?? '',
    targetUrl: r.target_url,
    enabled: Boolean(r.enabled),
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? r.created_at,
  };
}

function formatSlashExecutionRow(r) {
  return {
    id: r.id,
    commandId: r.command_id,
    callerId: r.caller_id,
    channelId: r.channel_id ?? null,
    commandText: r.command_text,
    signatureHeader: r.signature_header ?? '',
    httpStatus: r.http_status !== null && r.http_status !== undefined ? Number(r.http_status) : null,
    blockedSsrf: Boolean(r.blocked_ssrf),
    responseType: r.response_type,
    responseText: r.response_text ?? '',
    createdAt: r.created_at,
  };
}

function formatOAuthAppRow(r) {
  return {
    id: r.id,
    ownerId: r.owner_id,
    clientId: r.client_id,
    displayName: r.display_name,
    description: r.description ?? '',
    homepageUrl: r.homepage_url ?? null,
    redirectUris: Array.isArray(r.redirect_uris) ? r.redirect_uris : [],
    scopes: Array.isArray(r.scopes) ? r.scopes : [],
    isTrusted: Boolean(r.is_trusted),
    isPublic: Boolean(r.is_public),
    requirePkce: Boolean(r.require_pkce),
    enabled: Boolean(r.enabled),
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? r.created_at,
  };
}

async function fetchSentinel(client) {
  const { rows: [row] } = await client.query(
    `SELECT sentinel_key, generation, last_subcommunity_id, last_op, updated_at
     FROM mf_community.subcommunity_cache_sentinel
     WHERE sentinel_key = 'subcommunities_global'`,
  );
  return row
    ? {
        sentinelKey: row.sentinel_key,
        generation: Number(row.generation ?? 1),
        lastSubcommunityId: row.last_subcommunity_id ?? null,
        lastOp: row.last_op ?? 'INIT',
        updatedAt: row.updated_at,
      }
    : { sentinelKey: 'subcommunities_global', generation: 1, lastSubcommunityId: null, lastOp: 'INIT', updatedAt: null };
}

async function loadBotAccountIdSet(client, accountIds) {
  const uniqueIds = [...new Set(accountIds.filter(Boolean))];
  const set = new Set();
  if (uniqueIds.length === 0) return set;
  const res = await client.query(
    'SELECT mf_community.get_bot_badges($1::uuid[]) AS badges',
    [uniqueIds],
  );
  const badges = Array.isArray(res?.rows?.[0]?.badges) ? res.rows[0].badges : [];
  for (const b of badges) {
    if (b?.accountId) set.add(b.accountId);
  }
  return set;
}

async function resolveAccountIdByHandleOrUuid(client, rawHandleOrId) {
  const raw = stripBidiChars(rawHandleOrId ?? '').trim();
  if (!raw) throw new SpacesBotsValidationError(400, 'INVALID_ACCOUNT');
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    return raw.toLowerCase();
  }
  const clean = raw.replace(/^@+/, '').toLowerCase();
  if (!clean || !/^[a-z0-9._-]{2,64}$/.test(clean)) {
    throw new SpacesBotsValidationError(400, 'INVALID_HANDLE');
  }
  const { rows: [pub] } = await client.query(
    'SELECT account_id FROM mf_profile.public_search_profiles WHERE lower(handle) = $1 LIMIT 1',
    [clean],
  );
  if (pub?.account_id) return pub.account_id;
  const { rows: [resv] } = await client.query(
    'SELECT account_id FROM mf_profile.handle_reservation WHERE lower(handle_canonical) = $1 LIMIT 1',
    [clean],
  );
  if (resv?.account_id) return resv.account_id;
  throw new SpacesBotsValidationError(404, 'ACCOUNT_NOT_FOUND');
}

export async function postgresSpacesBots(
  pool,
  {
    route,
    method,
    body = {},
    token = null,
    botToken = null,
    params = new URLSearchParams(),
    dnsLookup = undefined,
    testLoopbackTransport = undefined,
    executeSlashRequest = executeSlashCommandWebhook,
  } = {},
) {
  if (!M9_SPACES_BOTS_ROUTES.has(route)) {
    return [404, { error: 'NOT_FOUND' }];
  }
  if (!pool) {
    return [503, { error: 'COMMUNITY_UNAVAILABLE' }];
  }

  const normalizedMethod = (method || 'GET').toUpperCase();
  const searchParams = normalizeSearchParams(params);
  const isOptionalAuth = OPTIONAL_AUTH_ROUTES.has(route);
  const isPublicPkce = PUBLIC_PKCE_ROUTES.has(route);
  const isOAuthBearer = OAUTH_BEARER_ROUTES.has(route);
  const isBotAuth = BOT_TOKEN_ROUTES.has(route);

  if (isBotAuth) {
    if (!botToken || typeof botToken !== 'string' || botToken.trim().length < 8) {
      return [401, { error: 'INVALID_BOT_TOKEN' }];
    }
  } else if (isOAuthBearer) {
    if (!token || typeof token !== 'string' || token.trim().length < 8) {
      return [401, { error: 'INVALID_OAUTH_TOKEN' }];
    }
  } else if (!isPublicPkce && !isOptionalAuth) {
    if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) {
      return [401, { error: 'UNAUTHORIZED' }];
    }
  } else if (isOptionalAuth && token && !/^[A-Za-z0-9_-]+$/.test(token)) {
    return [401, { error: 'UNAUTHORIZED' }];
  }

  // Slash command execution runs HTTP outside the DB transaction so no row locks are held.
  if (route === 'commands/execute' && normalizedMethod === 'POST') {
    return handleSlashCommandExecute(pool, {
      token,
      body: body || {},
      dnsLookup,
      testLoopbackTransport,
      executeSlashRequest,
    });
  }

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '3s'");

    let actorId = null;
    if (!isBotAuth && !isOAuthBearer && !isPublicPkce && token) {
      const bearerHash = sha256Buffer(token);
      if (isOptionalAuth) {
        await client.query('SAVEPOINT optional_actor');
        try {
          await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
          const { rows: [actorRow] } = await client.query(
            'SELECT mf_engagements.require_active_actor($1) AS account_id',
            [bearerHash],
          );
          actorId = actorRow?.account_id ?? null;
          await client.query('RELEASE SAVEPOINT optional_actor');
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT optional_actor');
          await client.query('RELEASE SAVEPOINT optional_actor');
          actorId = null;
        }
      } else {
        await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
        const { rows: [actorRow] } = await client.query(
          'SELECT mf_engagements.require_active_actor($1) AS account_id',
          [bearerHash],
        );
        actorId = actorRow?.account_id ?? null;
        if (!actorId) throw new SpacesBotsValidationError(401, 'UNAUTHORIZED');
      }
    }

    await client.query(
      "SELECT pg_catalog.set_config('manfund.account_id', $1, true)",
      [actorId ?? ''],
    );

    const result = await dispatchRoute(client, {
      actorId,
      route,
      method: normalizedMethod,
      body: body || {},
      params: searchParams,
      token,
      botToken,
    });

    await client.query('COMMIT');
    return result;
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
    }
    return mapPgError(err);
  } finally {
    client?.release(discard);
  }
}

async function handleSlashCommandExecute(
  pool,
  { token, body, dnsLookup, testLoopbackTransport, executeSlashRequest },
) {
  let actorId = null;
  let callerHandle = null;
  let mat = null;
  let targetChannelId = null;
  let cleanCommandText = '';

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '3s'");

    const bearerHash = sha256Buffer(token);
    await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const { rows: [actorRow] } = await client.query(
      'SELECT mf_engagements.require_active_actor($1) AS account_id',
      [bearerHash],
    );
    actorId = actorRow?.account_id ?? null;
    if (!actorId) throw new SpacesBotsValidationError(401, 'UNAUTHORIZED');
    await client.query("SELECT pg_catalog.set_config('manfund.account_id', $1, true)", [actorId]);

    targetChannelId = body.channelId ? asUuid(body.channelId, 'channel_id') : null;
    if (targetChannelId) {
      const { rows: [memRow] } = await client.query(
        'SELECT mf_community.is_channel_member($1::uuid, $2::uuid) AS ok',
        [targetChannelId, actorId],
      );
      if (!memRow?.ok) {
        throw new SpacesBotsValidationError(403, 'NOT_CHANNEL_MEMBER');
      }
    }

    let commandId = body.commandId ? asUuid(body.commandId, 'command_id') : null;
    const rawCommandText = stripBidiChars(body.commandText ?? body.text ?? '').trim();
    let triggerWord = stripBidiChars(body.triggerWord ?? body.trigger ?? '')
      .trim()
      .replace(/^\/+/, '')
      .toLowerCase();

    if (!triggerWord && rawCommandText.startsWith('/')) {
      triggerWord = rawCommandText.slice(1).split(/\s+/)[0]?.toLowerCase() ?? '';
    }

    let cmdRow = null;
    if (commandId) {
      const { rows: [r] } = await client.query(
        `SELECT ${SLASH_SELECT_COLS} FROM mf_community.slash_command WHERE id = $1`,
        [commandId],
      );
      cmdRow = r ?? null;
    } else if (triggerWord) {
      const { rows: [r] } = await client.query(
        `SELECT ${SLASH_SELECT_COLS} FROM mf_community.slash_command WHERE trigger_word = $1`,
        [triggerWord],
      );
      cmdRow = r ?? null;
    } else {
      throw new SpacesBotsValidationError(400, 'COMMAND_IDENTIFIER_REQUIRED');
    }

    if (!cmdRow) {
      throw new SpacesBotsValidationError(404, 'COMMAND_NOT_FOUND');
    }
    if (!cmdRow.enabled) {
      throw new SpacesBotsValidationError(403, 'COMMAND_DISABLED');
    }
    if (cmdRow.channel_id && targetChannelId && cmdRow.channel_id !== targetChannelId) {
      throw new SpacesBotsValidationError(403, 'FORBIDDEN');
    }
    commandId = cmdRow.id;
    targetChannelId = targetChannelId ?? cmdRow.channel_id ?? null;

    const { rows: [matRow] } = await client.query(
      'SELECT mf_community.get_slash_command_signing_material($1::uuid) AS mat',
      [commandId],
    );
    mat = matRow?.mat ?? null;
    if (!mat) {
      throw new SpacesBotsValidationError(404, 'COMMAND_NOT_FOUND');
    }

    const { rows: [profRow] } = await client.query(
      'SELECT handle FROM mf_profile.public_search_profiles WHERE account_id = $1 LIMIT 1',
      [actorId],
    );
    callerHandle = profRow?.handle ?? null;

    cleanCommandText = (rawCommandText || `/${mat.triggerWord}`).slice(0, 1000);
    await client.query('COMMIT');
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
    }
    return mapPgError(err);
  } finally {
    client?.release(discard);
  }

  const execRes = await executeSlashRequest({
    commandId: mat.id,
    ownerId: mat.ownerId,
    triggerWord: mat.triggerWord,
    targetUrl: mat.targetUrl,
    channelId: targetChannelId,
    callerId: actorId,
    callerHandle,
    commandText: cleanCommandText,
    hmacSecretEnvelope: mat.hmacSecretEnvelope,
    dnsLookup,
    testLoopbackTransport,
  });

  let logClient;
  let discardLog = false;
  let execution = null;
  try {
    logClient = await pool.connect();
    await logClient.query('BEGIN');
    await logClient.query("SET LOCAL statement_timeout = '3s'");
    await logClient.query("SELECT pg_catalog.set_config('manfund.account_id', $1, true)", [actorId]);

    const { rows: [logged] } = await logClient.query(
      `INSERT INTO mf_community.slash_command_execution (
         command_id, caller_id, channel_id, command_text, signature_header,
         http_status, blocked_ssrf, response_type, response_text
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        mat.id,
        actorId,
        targetChannelId,
        cleanCommandText,
        execRes.signatureHeader || '',
        execRes.statusCode || null,
        Boolean(execRes.blockedSsrf),
        execRes.responseType,
        execRes.responseText || '',
      ],
    );
    execution = formatSlashExecutionRow(logged);
    await logClient.query('COMMIT');
  } catch (err) {
    if (logClient) {
      try {
        await logClient.query('ROLLBACK');
      } catch {
        discardLog = true;
      }
    }
    return mapPgError(err);
  } finally {
    logClient?.release(discardLog);
  }

  if (execRes.blockedSsrf) {
    return [403, { error: 'SSRF_BLOCKED', blockedSsrf: true, execution }];
  }
  if (!execRes.ok) {
    return [502, { error: execRes.reason || 'COMMAND_EXECUTION_FAILED', httpStatus: execRes.statusCode || 0, execution }];
  }
  return [200, { ok: true, execution }];
}

async function dispatchRoute(client, { actorId, route, method, body, params, token, botToken }) {
  // ── 1. Subcommunity Spaces ──────────────────────────────────────────────────
  if (route === 'spaces' && method === 'GET') {
    const mine = ['1', 'true'].includes(String(params.get('mine') || '').toLowerCase());
    if (mine && !actorId) throw new SpacesBotsValidationError(401, 'UNAUTHORIZED');
    const q = stripBidiChars(params.get('q') ?? '').trim();

    const { rows } = await client.query(
      `SELECT sc.*,
              psp.handle AS owner_handle,
              psp.stage_name AS owner_stage_name,
              sm.role AS my_role,
              sm.status AS my_status,
              (sc.owner_id = $1::uuid) AS is_owner,
              (
                SELECT count(*)::int
                FROM mf_community.subcommunity_member m
                WHERE m.subcommunity_id = sc.id AND m.status = 'ACTIVE'
              ) AS member_count
       FROM mf_community.subcommunity sc
       LEFT JOIN mf_profile.public_search_profiles psp ON psp.account_id = sc.owner_id
       LEFT JOIN mf_community.subcommunity_member sm
         ON sm.subcommunity_id = sc.id AND sm.account_id = $1::uuid
       WHERE ($2::boolean = false OR sc.owner_id = $1::uuid OR sm.status = 'ACTIVE')
         AND ($3::text = '' OR sc.slug ILIKE $4 ESCAPE '\\' OR sc.display_name ILIKE $4 ESCAPE '\\')
       ORDER BY sc.is_root DESC, sc.created_at DESC
       LIMIT 100`,
      [actorId, mine, q, `%${q.replace(/[\\%_]/g, c => `\\${c}`)}%`],
    );
    const sentinel = await fetchSentinel(client);
    return [200, { spaces: rows.map(formatSpaceRow), sentinel }];
  }

  if (route === 'spaces/detail' && method === 'GET') {
    const rawId = params.get('id');
    const rawSlug = params.get('slug');
    const rawDomain = params.get('domain');
    if (!rawId && !rawSlug && !rawDomain) {
      throw new SpacesBotsValidationError(400, 'SPACE_IDENTIFIER_REQUIRED');
    }

    let whereSql;
    let queryVal;
    if (rawId) {
      whereSql = 'sc.id = $2::uuid';
      queryVal = asUuid(rawId, 'subcommunity_id');
    } else if (rawSlug) {
      whereSql = 'sc.slug = $2::text';
      queryVal = stripBidiChars(rawSlug).trim().toLowerCase();
    } else {
      whereSql = 'lower(sc.domain) = $2::text';
      queryVal = stripBidiChars(rawDomain).trim().toLowerCase();
    }

    const { rows: [row] } = await client.query(
      `SELECT sc.*,
              psp.handle AS owner_handle,
              psp.stage_name AS owner_stage_name,
              sm.role AS my_role,
              sm.status AS my_status,
              (sc.owner_id = $1::uuid) AS is_owner,
              (
                SELECT count(*)::int
                FROM mf_community.subcommunity_member m
                WHERE m.subcommunity_id = sc.id AND m.status = 'ACTIVE'
              ) AS member_count
       FROM mf_community.subcommunity sc
       LEFT JOIN mf_profile.public_search_profiles psp ON psp.account_id = sc.owner_id
       LEFT JOIN mf_community.subcommunity_member sm
         ON sm.subcommunity_id = sc.id AND sm.account_id = $1::uuid
       WHERE ${whereSql}`,
      [actorId, queryVal],
    );
    if (!row) {
      throw new SpacesBotsValidationError(404, 'SPACE_NOT_FOUND');
    }

    const { rows: memberRows } = await client.query(
      `SELECT sm.account_id, sm.role, sm.status, sm.joined_at, psp.handle, psp.stage_name
       FROM mf_community.subcommunity_member sm
       LEFT JOIN mf_profile.public_search_profiles psp ON psp.account_id = sm.account_id
       WHERE sm.subcommunity_id = $1
       ORDER BY CASE sm.role WHEN 'OWNER' THEN 0 WHEN 'MODERATOR' THEN 1 ELSE 2 END, sm.joined_at ASC`,
      [row.id],
    );
    const botSet = await loadBotAccountIdSet(client, memberRows.map(m => m.account_id));

    const sentinel = await fetchSentinel(client);
    return [200, {
      space: formatSpaceRow(row),
      members: memberRows.map(m => ({
        accountId: m.account_id,
        handle: m.handle ?? null,
        stageName: m.stage_name ?? null,
        isBot: botSet.has(m.account_id),
        role: m.role,
        status: m.status,
        joinedAt: m.joined_at,
      })),
      sentinel,
    }];
  }

  if (route === 'spaces/upsert' && method === 'POST') {
    const v = validateSubcommunityInput(body);
    let saved;
    let isUpdate = false;

    if (v.id) {
      const { rows: [existing] } = await client.query(
        'SELECT * FROM mf_community.subcommunity WHERE id = $1 FOR UPDATE',
        [v.id],
      );
      if (!existing) throw new SpacesBotsValidationError(404, 'SPACE_NOT_FOUND');
      if (existing.owner_id !== actorId) throw new SpacesBotsValidationError(403, 'FORBIDDEN');

      const { rows: [updated] } = await client.query(
        `UPDATE mf_community.subcommunity
         SET slug = $2,
             display_name = $3,
             description = $4,
             domain = $5,
             is_root = $6,
             default_locale = $7,
             rules_markdown = $8,
             discoverable = $9
         WHERE id = $1 AND owner_id = $10
         RETURNING *`,
        [
          v.id,
          v.slug,
          v.displayName,
          v.description,
          v.domain,
          v.isRoot,
          v.defaultLocale,
          v.rulesMarkdown,
          v.discoverable,
          actorId,
        ],
      );
      saved = updated;
      isUpdate = true;
    } else {
      const { rows: [created] } = await client.query(
        `INSERT INTO mf_community.subcommunity (
           slug, display_name, owner_id, description, domain, is_root,
           default_locale, rules_markdown, discoverable
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
          v.slug,
          v.displayName,
          actorId,
          v.description,
          v.domain,
          v.isRoot,
          v.defaultLocale,
          v.rulesMarkdown,
          v.discoverable,
        ],
      );
      await client.query(
        `INSERT INTO mf_community.subcommunity_member (subcommunity_id, account_id, role, status, invited_by)
         VALUES ($1, $2, 'OWNER', 'ACTIVE', $2)
         ON CONFLICT (subcommunity_id, account_id) DO UPDATE SET role = 'OWNER', status = 'ACTIVE'`,
        [created.id, actorId],
      );
      saved = created;
    }

    const sentinel = await fetchSentinel(client);
    return [isUpdate ? 200 : 201, {
      space: formatSpaceRow({ ...saved, is_owner: true, my_role: 'OWNER', my_status: 'ACTIVE' }),
      sentinel,
    }];
  }

  if (route === 'spaces/join' && method === 'POST') {
    const spaceId = body.subcommunityId ? asUuid(body.subcommunityId, 'subcommunity_id') : null;
    const slug = body.slug ? stripBidiChars(body.slug).trim().toLowerCase() : null;
    if (!spaceId && !slug) throw new SpacesBotsValidationError(400, 'SPACE_IDENTIFIER_REQUIRED');

    const { rows: [space] } = await client.query(
      spaceId
        ? 'SELECT * FROM mf_community.subcommunity WHERE id = $1'
        : 'SELECT * FROM mf_community.subcommunity WHERE slug = $1',
      [spaceId ?? slug],
    );
    if (!space) throw new SpacesBotsValidationError(404, 'SPACE_NOT_FOUND');

    if (!space.discoverable && space.owner_id !== actorId) {
      throw new SpacesBotsValidationError(403, 'PRIVATE_SPACE_INVITE_REQUIRED');
    }

    if (space.owner_id === actorId) {
      return [200, { joined: true, subcommunityId: space.id, role: 'OWNER', status: 'ACTIVE' }];
    }

    const { rows: [existing] } = await client.query(
      'SELECT role, status FROM mf_community.subcommunity_member WHERE subcommunity_id = $1 AND account_id = $2',
      [space.id, actorId],
    );
    if (existing?.status === 'ACTIVE') {
      return [200, { joined: true, subcommunityId: space.id, role: existing.role, status: 'ACTIVE' }];
    }
    if (existing?.status === 'REVOKED') {
      throw new SpacesBotsValidationError(403, 'MEMBERSHIP_REVOKED');
    }

    await client.query(
      `INSERT INTO mf_community.subcommunity_member (subcommunity_id, account_id, role, status)
       VALUES ($1, $2, 'MEMBER', 'ACTIVE')
       ON CONFLICT (subcommunity_id, account_id) DO NOTHING`,
      [space.id, actorId],
    );
    return [200, { joined: true, subcommunityId: space.id, role: 'MEMBER', status: 'ACTIVE' }];
  }

  if (route === 'spaces/leave' && method === 'POST') {
    const spaceId = body.subcommunityId ? asUuid(body.subcommunityId, 'subcommunity_id') : null;
    const slug = body.slug ? stripBidiChars(body.slug).trim().toLowerCase() : null;
    if (!spaceId && !slug) throw new SpacesBotsValidationError(400, 'SPACE_IDENTIFIER_REQUIRED');

    const { rows: [space] } = await client.query(
      spaceId
        ? 'SELECT * FROM mf_community.subcommunity WHERE id = $1'
        : 'SELECT * FROM mf_community.subcommunity WHERE slug = $1',
      [spaceId ?? slug],
    );
    if (!space) throw new SpacesBotsValidationError(404, 'SPACE_NOT_FOUND');
    if (space.owner_id === actorId) {
      throw new SpacesBotsValidationError(400, 'OWNER_CANNOT_LEAVE_SPACE');
    }

    const { rowCount } = await client.query(
      'DELETE FROM mf_community.subcommunity_member WHERE subcommunity_id = $1 AND account_id = $2',
      [space.id, actorId],
    );
    if (rowCount === 0) throw new SpacesBotsValidationError(404, 'NOT_SPACE_MEMBER');
    return [200, { left: true, subcommunityId: space.id }];
  }

  if (route === 'spaces/members/manage' && method === 'POST') {
    const spaceId = body.subcommunityId ? asUuid(body.subcommunityId, 'subcommunity_id') : null;
    const slug = body.slug ? stripBidiChars(body.slug).trim().toLowerCase() : null;
    if (!spaceId && !slug) throw new SpacesBotsValidationError(400, 'SPACE_IDENTIFIER_REQUIRED');

    const { rows: [space] } = await client.query(
      spaceId
        ? 'SELECT * FROM mf_community.subcommunity WHERE id = $1'
        : 'SELECT * FROM mf_community.subcommunity WHERE slug = $1',
      [spaceId ?? slug],
    );
    if (!space) throw new SpacesBotsValidationError(404, 'SPACE_NOT_FOUND');
    if (space.owner_id !== actorId) throw new SpacesBotsValidationError(403, 'FORBIDDEN');

    const targetAccountId = await resolveAccountIdByHandleOrUuid(client, body.handle ?? body.accountId);
    if (targetAccountId === actorId) {
      throw new SpacesBotsValidationError(400, 'OWNER_CANNOT_MODIFY_SELF');
    }

    const action = String(body.action ?? 'invite').trim().toLowerCase();
    if (!['invite', 'upsert', 'update', 'remove', 'revoke'].includes(action)) {
      throw new SpacesBotsValidationError(400, 'INVALID_ACTION');
    }

    if (action === 'remove') {
      await client.query(
        'DELETE FROM mf_community.subcommunity_member WHERE subcommunity_id = $1 AND account_id = $2',
        [space.id, targetAccountId],
      );
      return [200, { ok: true, subcommunityId: space.id, accountId: targetAccountId, removed: true }];
    }

    const role = String(body.role ?? 'MEMBER').trim().toUpperCase();
    if (!VALID_SPACE_ROLES.has(role) || role === 'OWNER') {
      throw new SpacesBotsValidationError(400, 'INVALID_ROLE');
    }
    const status = action === 'revoke'
      ? 'REVOKED'
      : String(body.status ?? 'ACTIVE').trim().toUpperCase();
    if (!VALID_SPACE_MEMBER_STATUSES.has(status)) {
      throw new SpacesBotsValidationError(400, 'INVALID_STATUS');
    }

    const { rows: [member] } = await client.query(
      `INSERT INTO mf_community.subcommunity_member (subcommunity_id, account_id, role, status, invited_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (subcommunity_id, account_id) DO UPDATE
       SET role = EXCLUDED.role,
           status = EXCLUDED.status,
           invited_by = EXCLUDED.invited_by
       RETURNING subcommunity_id, account_id, role, status, invited_by, joined_at`,
      [space.id, targetAccountId, role, status, actorId],
    );

    return [200, {
      ok: true,
      member: {
        subcommunityId: member.subcommunity_id,
        accountId: member.account_id,
        role: member.role,
        status: member.status,
        invitedBy: member.invited_by,
        joinedAt: member.joined_at,
      },
    }];
  }

  // ── 2. Bot Accounts & Scoped Bot Posting ────────────────────────────────────
  if (route === 'bots' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT ${BOT_SELECT_COLS}
       FROM mf_community.bot_account
       WHERE owner_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [actorId],
    );
    return [200, { bots: rows.map(formatBotRow) }];
  }

  if (route === 'bots/create' && method === 'POST') {
    const v = validateBotCreateInput(body);
    const plainBotToken = generateOpaqueToken('mfb_', 24);
    const tokenSha256 = sha256Buffer(plainBotToken);

    const { rows: [row] } = await client.query(
      'SELECT mf_community.create_bot_account($1::uuid, $2::text, $3::text, $4::text, $5::bytea, $6::text[]) AS bot',
      [actorId, v.botHandle, v.displayName, v.description, tokenSha256, v.scopes],
    );
    return [201, { bot: row.bot, botToken: plainBotToken }];
  }

  if (route === 'bots/toggle' && method === 'POST') {
    const botId = asUuid(body.botId ?? body.id, 'bot_id');
    const { rows: [existing] } = await client.query(
      `SELECT ${BOT_SELECT_COLS} FROM mf_community.bot_account WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [botId, actorId],
    );
    if (!existing) throw new SpacesBotsValidationError(404, 'BOT_NOT_FOUND');

    const disable = body.disabled !== undefined
      ? Boolean(body.disabled)
      : (body.enabled !== undefined ? !Boolean(body.enabled) : !existing.disabled_at);

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.bot_account
       SET disabled_at = CASE WHEN $3::boolean THEN pg_catalog.clock_timestamp() ELSE NULL END
       WHERE id = $1 AND owner_id = $2
       RETURNING ${BOT_SELECT_COLS}`,
      [botId, actorId, disable],
    );
    return [200, { bot: formatBotRow(updated) }];
  }

  if (route === 'bots/rotate-token' && method === 'POST') {
    const botId = asUuid(body.botId ?? body.id, 'bot_id');
    const plainBotToken = generateOpaqueToken('mfb_', 24);
    const tokenSha256 = sha256Buffer(plainBotToken);

    const { rows: [updated] } = await client.query(
      `UPDATE mf_community.bot_account
       SET token_sha256 = $3
       WHERE id = $1 AND owner_id = $2
       RETURNING ${BOT_SELECT_COLS}`,
      [botId, actorId, tokenSha256],
    );
    if (!updated) throw new SpacesBotsValidationError(404, 'BOT_NOT_FOUND');
    return [200, { bot: formatBotRow(updated), botToken: plainBotToken }];
  }

  if (route === 'bots/post' && method === 'POST') {
    const tokenHash = sha256Buffer(botToken.trim());
    const { rows: [botRow] } = await client.query(
      'SELECT mf_community.verify_bot_token($1::bytea) AS bot',
      [tokenHash],
    );
    const bot = botRow?.bot ?? null;
    if (!bot || !bot.accountId) {
      throw new SpacesBotsValidationError(401, 'INVALID_BOT_TOKEN');
    }

    const scopes = Array.isArray(bot.scopes) ? bot.scopes : [];
    const channelId = body.channelId ? asUuid(body.channelId, 'channel_id') : null;
    if (channelId) {
      if (!scopes.includes('post:write') && !scopes.includes('channel:write')) {
        throw new SpacesBotsValidationError(403, 'BOT_SCOPE_REQUIRED');
      }
    } else if (!scopes.includes('post:write') && !scopes.includes('feed:write')) {
      throw new SpacesBotsValidationError(403, 'BOT_SCOPE_REQUIRED');
    }

    await client.query("SELECT pg_catalog.set_config('manfund.account_id', $1, true)", [bot.accountId]);

    const rawBody = stripBidiChars(body.body ?? '').trim();
    if (channelId) {
      if (rawBody.length < 1 || rawBody.length > 16000) {
        throw new SpacesBotsValidationError(400, 'INVALID_BODY');
      }
      const { rows: [chan] } = await client.query(
        `SELECT wc.id, wc.archived_at, mf_community.is_channel_member(wc.id, $2) AS is_member
         FROM mf_community.workspace_channel wc
         WHERE wc.id = $1`,
        [channelId, bot.accountId],
      );
      if (!chan) throw new SpacesBotsValidationError(404, 'CHANNEL_NOT_FOUND');
      if (!chan.is_member) throw new SpacesBotsValidationError(403, 'NOT_CHANNEL_MEMBER');
      if (chan.archived_at) throw new SpacesBotsValidationError(400, 'CHANNEL_ARCHIVED');

      const rootPostId = body.rootPostId ? asUuid(body.rootPostId, 'root_post_id') : null;
      const priority = ['standard', 'important', 'urgent'].includes(body.priority) ? body.priority : 'standard';

      const { rows: [created] } = await client.query(
        `INSERT INTO mf_community.channel_post (channel_id, author_id, root_post_id, body, priority)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [channelId, bot.accountId, rootPostId, rawBody, priority],
      );
      return [201, {
        target: 'channel',
        post: {
          id: created.id,
          seq: Number(created.seq ?? 0),
          channelId: created.channel_id,
          authorId: created.author_id,
          authorHandle: bot.botHandle,
          authorStageName: bot.displayName,
          authorIsBot: true,
          rootPostId: created.root_post_id ?? null,
          body: created.body,
          priority: created.priority,
          createdAt: created.created_at,
        },
      }];
    }

    // Feed post as bot
    if (rawBody.length < 3 || rawBody.length > 4000) {
      throw new SpacesBotsValidationError(400, 'INVALID_POST_BODY');
    }
    const visibility = ['PUBLIC', 'UNLISTED', 'FOLLOWERS', 'PRIVATE'].includes(String(body.visibility || 'PUBLIC').toUpperCase())
      ? String(body.visibility || 'PUBLIC').toUpperCase()
      : 'PUBLIC';
    const title = stripBidiChars(body.title ?? '').trim().slice(0, 200);
    let subcommunityId = body.subcommunityId ? asUuid(body.subcommunityId, 'subcommunity_id') : null;
    if (!subcommunityId && body.subcommunitySlug) {
      const slug = stripBidiChars(body.subcommunitySlug).trim().toLowerCase();
      const { rows: [sc] } = await client.query(
        'SELECT id FROM mf_community.subcommunity WHERE slug = $1',
        [slug],
      );
      if (!sc) throw new SpacesBotsValidationError(404, 'SPACE_NOT_FOUND');
      subcommunityId = sc.id;
    }

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.feed_post (
         author_id, post_kind, title, body, visibility, subcommunity_id, moderation_state
       ) VALUES ($1, 'UPDATE', $2, $3, $4, $5, 'VISIBLE')
       RETURNING *`,
      [bot.accountId, title, rawBody, visibility, subcommunityId],
    );
    return [201, {
      target: 'feed',
      post: {
        id: created.id,
        authorId: created.author_id,
        authorHandle: bot.botHandle,
        authorStageName: bot.displayName,
        authorIsBot: true,
        postKind: created.post_kind,
        title: created.title ?? '',
        body: created.body,
        visibility: created.visibility,
        subcommunityId: created.subcommunity_id ?? null,
        createdAt: created.created_at,
      },
    }];
  }

  // ── 3. Slash Commands ───────────────────────────────────────────────────────
  if (route === 'commands' && method === 'GET') {
    const channelId = params.get('channelId') ? asUuid(params.get('channelId'), 'channel_id') : null;
    const subcommunityId = params.get('subcommunityId') ? asUuid(params.get('subcommunityId'), 'subcommunity_id') : null;
    const { rows } = await client.query(
      `SELECT ${SLASH_SELECT_COLS}
       FROM mf_community.slash_command
       WHERE ($1::uuid IS NULL OR channel_id IS NULL OR channel_id = $1)
         AND ($2::uuid IS NULL OR subcommunity_id IS NULL OR subcommunity_id = $2)
       ORDER BY created_at DESC
       LIMIT 100`,
      [channelId, subcommunityId],
    );
    const { rows: execRows } = await client.query(
      `SELECT * FROM mf_community.slash_command_execution
       ORDER BY created_at DESC
       LIMIT 30`,
    );
    return [200, {
      commands: rows.map(formatSlashCommandRow),
      executions: execRows.map(formatSlashExecutionRow),
    }];
  }

  if (route === 'commands/upsert' && method === 'POST') {
    const v = validateSlashCommandInput(body);
    if (v.channelId) {
      const { rows: [mem] } = await client.query(
        'SELECT mf_community.is_channel_member($1::uuid, $2::uuid) AS ok',
        [v.channelId, actorId],
      );
      if (!mem?.ok) throw new SpacesBotsValidationError(403, 'NOT_CHANNEL_MEMBER');
    }
    if (v.subcommunityId) {
      const { rows: [sp] } = await client.query(
        `SELECT 1 FROM mf_community.subcommunity sc
         WHERE sc.id = $1
           AND (sc.owner_id = $2 OR mf_community.is_subcommunity_member(sc.id, $2))`,
        [v.subcommunityId, actorId],
      );
      if (!sp) throw new SpacesBotsValidationError(403, 'SUBCOMMUNITY_MEMBERSHIP_REQUIRED');
    }

    if (v.id) {
      const { rows: [existing] } = await client.query(
        `SELECT ${SLASH_SELECT_COLS} FROM mf_community.slash_command WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
        [v.id, actorId],
      );
      if (!existing) throw new SpacesBotsValidationError(404, 'COMMAND_NOT_FOUND');

      let updated;
      let returnedSecret;
      const rotateSecret = Boolean(body.rotateSecret) || Boolean(v.hmacSecret);
      if (rotateSecret) {
        const plainHmac = v.hmacSecret ?? generateOpaqueToken('mfh_', 24);
        const envelope = encryptSlashHmacSecret(plainHmac, v.id, actorId);
        const hmacSha = sha256Buffer(plainHmac);
        returnedSecret = v.hmacSecret ? undefined : plainHmac;
        const { rows: [row] } = await client.query(
          `UPDATE mf_community.slash_command
           SET trigger_word = $3,
               target_url = $4,
               channel_id = $5,
               subcommunity_id = $6,
               display_name = $7,
               description = $8,
               auto_complete = $9,
               auto_complete_hint = $10,
               enabled = $11,
               hmac_secret_envelope = $12::jsonb,
               hmac_secret_sha256 = $13,
               updated_at = pg_catalog.clock_timestamp()
           WHERE id = $1 AND owner_id = $2
           RETURNING ${SLASH_SELECT_COLS}`,
          [
            v.id,
            actorId,
            v.triggerWord,
            v.targetUrl,
            v.channelId,
            v.subcommunityId,
            v.displayName,
            v.description,
            v.autoComplete,
            v.autoCompleteHint,
            v.enabled,
            JSON.stringify(envelope),
            hmacSha,
          ],
        );
        updated = row;
      } else {
        const { rows: [row] } = await client.query(
          `UPDATE mf_community.slash_command
           SET trigger_word = $3,
               target_url = $4,
               channel_id = $5,
               subcommunity_id = $6,
               display_name = $7,
               description = $8,
               auto_complete = $9,
               auto_complete_hint = $10,
               enabled = $11,
               updated_at = pg_catalog.clock_timestamp()
           WHERE id = $1 AND owner_id = $2
           RETURNING ${SLASH_SELECT_COLS}`,
          [
            v.id,
            actorId,
            v.triggerWord,
            v.targetUrl,
            v.channelId,
            v.subcommunityId,
            v.displayName,
            v.description,
            v.autoComplete,
            v.autoCompleteHint,
            v.enabled,
          ],
        );
        updated = row;
      }
      return [200, {
        command: formatSlashCommandRow(updated),
        ...(returnedSecret ? { hmacSecret: returnedSecret } : {}),
      }];
    }

    const commandId = randomUUID();
    const cmdToken = generateOpaqueToken('mfs_', 24);
    const tokenSha = sha256Buffer(cmdToken);
    const plainHmac = v.hmacSecret ?? generateOpaqueToken('mfh_', 24);
    const hmacEnvelope = encryptSlashHmacSecret(plainHmac, commandId, actorId);
    const hmacSha = sha256Buffer(plainHmac);

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.slash_command (
         id, owner_id, channel_id, subcommunity_id, trigger_word,
         display_name, description, auto_complete, auto_complete_hint,
         target_url, token_sha256, hmac_secret_envelope, hmac_secret_sha256, enabled
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14)
       RETURNING ${SLASH_SELECT_COLS}`,
      [
        commandId,
        actorId,
        v.channelId,
        v.subcommunityId,
        v.triggerWord,
        v.displayName,
        v.description,
        v.autoComplete,
        v.autoCompleteHint,
        v.targetUrl,
        tokenSha,
        JSON.stringify(hmacEnvelope),
        hmacSha,
        v.enabled,
      ],
    );

    return [201, {
      command: formatSlashCommandRow(created),
      token: cmdToken,
      hmacSecret: v.hmacSecret ? undefined : plainHmac,
    }];
  }

  if (route === 'commands/delete' && method === 'POST') {
    const commandId = asUuid(body.commandId ?? body.id, 'command_id');
    const { rows: [deleted] } = await client.query(
      'DELETE FROM mf_community.slash_command WHERE id = $1 AND owner_id = $2 RETURNING id',
      [commandId, actorId],
    );
    if (!deleted) throw new SpacesBotsValidationError(404, 'COMMAND_NOT_FOUND');
    return [200, { deleted: true, commandId: deleted.id }];
  }

  // ── 4. OAuth2 PKCE Apps, Consent & Token Exchange ───────────────────────────
  if (route === 'oauth/apps' && method === 'GET') {
    const { rows: appRows } = await client.query(
      `SELECT ${OAUTH_APP_SELECT_COLS}
       FROM mf_community.oauth_client_app
       WHERE owner_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [actorId],
    );
    const { rows: grantRows } = await client.query(
      `SELECT g.id, g.client_app_id, g.granted_scopes, g.revoked_at, g.created_at, g.updated_at,
              app.client_id, app.display_name, app.homepage_url
       FROM mf_community.oauth_consent_grant g
       JOIN mf_community.oauth_client_app app ON app.id = g.client_app_id
       WHERE g.account_id = $1
       ORDER BY g.updated_at DESC
       LIMIT 100`,
      [actorId],
    );
    return [200, {
      apps: appRows.map(formatOAuthAppRow),
      grants: grantRows.map(g => ({
        id: g.id,
        clientAppId: g.client_app_id,
        clientId: g.client_id,
        displayName: g.display_name,
        homepageUrl: g.homepage_url ?? null,
        grantedScopes: Array.isArray(g.granted_scopes) ? g.granted_scopes : [],
        revokedAt: g.revoked_at ?? null,
        active: !g.revoked_at,
        createdAt: g.created_at,
        updatedAt: g.updated_at,
      })),
    }];
  }

  if (route === 'oauth/apps/upsert' && method === 'POST') {
    const v = validateOAuthAppInput(body);
    if (v.id) {
      const { rows: [existing] } = await client.query(
        `SELECT ${OAUTH_APP_SELECT_COLS} FROM mf_community.oauth_client_app WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
        [v.id, actorId],
      );
      if (!existing) throw new SpacesBotsValidationError(404, 'OAUTH_APP_NOT_FOUND');

      const { rows: [updated] } = await client.query(
        `UPDATE mf_community.oauth_client_app
         SET display_name = $3,
             description = $4,
             homepage_url = $5,
             redirect_uris = $6::text[],
             scopes = $7::text[],
             is_trusted = false,
             is_public = $8,
             require_pkce = true,
             enabled = $9
         WHERE id = $1 AND owner_id = $2
         RETURNING ${OAUTH_APP_SELECT_COLS}`,
        [
          v.id,
          actorId,
          v.displayName,
          v.description,
          v.homepageUrl,
          v.redirectUris,
          v.scopes,
          v.isPublic,
          v.enabled,
        ],
      );
      return [200, { app: formatOAuthAppRow(updated) }];
    }

    const clientId = v.clientId ?? generateOpaqueToken('mfoa_', 12);
    const { rows: [created] } = await client.query(
      `INSERT INTO mf_community.oauth_client_app (
         owner_id, client_id, secret_sha256, display_name, description, homepage_url,
         redirect_uris, scopes, is_trusted, is_public, require_pkce, enabled
       ) VALUES ($1, $2, NULL, $3, $4, $5, $6::text[], $7::text[], false, $8, true, $9)
       RETURNING ${OAUTH_APP_SELECT_COLS}`,
      [
        actorId,
        clientId,
        v.displayName,
        v.description,
        v.homepageUrl,
        v.redirectUris,
        v.scopes,
        v.isPublic,
        v.enabled,
      ],
    );
    return [201, { app: formatOAuthAppRow(created) }];
  }

  if (route === 'oauth/consent/info' && method === 'GET') {
    const clientId = stripBidiChars(params.get('clientId') ?? '').trim();
    if (!clientId) throw new SpacesBotsValidationError(400, 'INVALID_CLIENT_ID');
    const { rows: [appRow] } = await client.query(
      'SELECT mf_community.get_oauth_client_for_consent($1::text) AS app',
      [clientId],
    );
    const app = appRow?.app ?? null;
    if (!app) throw new SpacesBotsValidationError(404, 'OAUTH_APP_NOT_FOUND');

    const { rows: [grant] } = await client.query(
      `SELECT id, granted_scopes, revoked_at, created_at, updated_at
       FROM mf_community.oauth_consent_grant
       WHERE client_app_id = $1 AND account_id = $2`,
      [app.id, actorId],
    );

    return [200, {
      app,
      existingGrant: grant && !grant.revoked_at
        ? {
            id: grant.id,
            grantedScopes: Array.isArray(grant.granted_scopes) ? grant.granted_scopes : [],
            createdAt: grant.created_at,
            updatedAt: grant.updated_at,
          }
        : null,
    }];
  }

  if (route === 'oauth/authorize' && method === 'POST') {
    const v = validateOAuthAuthorizeInput(body);
    const { rows: [appRow] } = await client.query(
      'SELECT mf_community.get_oauth_client_for_consent($1::text) AS app',
      [v.clientId],
    );
    const app = appRow?.app ?? null;
    if (!app || !app.enabled) {
      throw new SpacesBotsValidationError(404, 'OAUTH_APP_NOT_FOUND');
    }

    const redirectUris = Array.isArray(app.redirectUris) ? app.redirectUris : [];
    if (!redirectUris.includes(v.redirectUri)) {
      throw new SpacesBotsValidationError(400, 'INVALID_REDIRECT_URI');
    }

    const appScopes = Array.isArray(app.scopes) ? app.scopes : [];
    if (v.requestedScopes.some(s => !appScopes.includes(s))) {
      throw new SpacesBotsValidationError(400, 'INVALID_OAUTH_SCOPES');
    }

    await client.query(
      `INSERT INTO mf_community.oauth_consent_grant (client_app_id, account_id, granted_scopes, revoked_at, updated_at)
       VALUES ($1, $2, $3::text[], NULL, pg_catalog.clock_timestamp())
       ON CONFLICT (client_app_id, account_id) DO UPDATE
       SET granted_scopes = EXCLUDED.granted_scopes,
           revoked_at = NULL,
           updated_at = pg_catalog.clock_timestamp()`,
      [app.id, actorId, v.requestedScopes],
    );

    const authCode = generateOpaqueToken('mfoc_', 24);
    const codeSha256 = sha256Buffer(authCode);

    await client.query(
      `INSERT INTO mf_community.oauth_auth_code (
         client_app_id, account_id, code_sha256, code_challenge, challenge_method,
         redirect_uri, scopes, state_nonce, expires_at
       ) VALUES ($1, $2, $3, $4, 'S256', $5, $6::text[], $7, pg_catalog.clock_timestamp() + interval '5 minutes')`,
      [app.id, actorId, codeSha256, v.codeChallenge, v.redirectUri, v.requestedScopes, v.stateNonce],
    );

    return [201, {
      code: authCode,
      state: v.stateNonce,
      redirectUri: v.redirectUri,
      scopes: v.requestedScopes,
      clientId: app.clientId,
    }];
  }

  if (route === 'oauth/token' && method === 'POST') {
    const v = validateOAuthTokenExchangeInput(body);
    const accessToken = generateOpaqueToken('mfoat_', 24);
    const { rows: [row] } = await client.query(
      'SELECT mf_community.exchange_oauth_pkce_code($1::text, $2::bytea, $3::text, $4::text, $5::bytea) AS info',
      [
        v.clientId,
        sha256Buffer(v.code),
        v.codeVerifier,
        v.redirectUri,
        sha256Buffer(accessToken),
      ],
    );
    const info = row?.info;
    if (!info) {
      throw new SpacesBotsValidationError(401, 'INVALID_PKCE_GRANT');
    }
    const scopes = Array.isArray(info.scopes) ? info.scopes : [];
    return [200, {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: 3600,
      scope: scopes.join(' '),
      scopes,
      accountId: info.accountId,
      clientId: info.clientId,
      expiresAt: info.expiresAt,
    }];
  }

  if (route === 'oauth/userinfo' && method === 'GET') {
    const tokenSha = sha256Buffer(token.trim());
    const { rows: [row] } = await client.query(
      'SELECT mf_community.verify_oauth_access_token($1::bytea) AS info',
      [tokenSha],
    );
    const info = row?.info ?? null;
    if (!info || !info.accountId) {
      throw new SpacesBotsValidationError(401, 'INVALID_OAUTH_TOKEN');
    }
    const { rows: [prof] } = await client.query(
      'SELECT account_id, handle, stage_name FROM mf_profile.public_search_profiles WHERE account_id = $1 LIMIT 1',
      [info.accountId],
    );
    return [200, {
      accountId: info.accountId,
      handle: prof?.handle ?? null,
      stageName: prof?.stage_name ?? null,
      scopes: Array.isArray(info.scopes) ? info.scopes : [],
      clientId: info.clientId,
      expiresAt: info.expiresAt,
    }];
  }

  if (route === 'oauth/revoke' && method === 'POST') {
    let clientAppId = body.clientAppId ? asUuid(body.clientAppId, 'client_app_id') : null;
    if (!clientAppId && body.clientId) {
      const cleanClientId = stripBidiChars(body.clientId).trim();
      const { rows: [appRow] } = await client.query(
        'SELECT mf_community.get_oauth_client_for_consent($1::text) AS app',
        [cleanClientId],
      );
      clientAppId = appRow?.app?.id ?? null;
    }
    if (!clientAppId) throw new SpacesBotsValidationError(404, 'OAUTH_APP_NOT_FOUND');

    const { rows: [row] } = await client.query(
      'SELECT mf_community.revoke_oauth_consent_and_tokens($1::uuid) AS res',
      [clientAppId],
    );
    return [200, row?.res ?? { ok: true, clientAppId }];
  }

  return [404, { error: 'NOT_FOUND' }];
}
