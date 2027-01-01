import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createWebhookKeyRing,
  executePinnedPostRequest,
  isTestLoopbackAllowed,
  validateTargetUrlWithLoopbackPolicy,
} from '../moderation/moderation.mjs';
import { stripBidiChars } from '../platform/markdown-safe.mjs';
import { signWebhookPayload, verifyWebhookSignature } from '../platform/moderation-filters.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUBCOMMUNITY_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,48}$/;
const SUBCOMMUNITY_DOMAIN_RE = /^[a-z0-9][a-z0-9.-]{1,120}$/;
const LOCALE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const BOT_HANDLE_RE = /^[a-z0-9][a-z0-9_-]{2,29}$/;
const SLASH_TRIGGER_RE = /^[a-z0-9_-]{2,32}$/;
const SCOPE_RE = /^[a-z][a-z0-9:_-]{1,47}$/;
const OAUTH_CLIENT_ID_RE = /^[a-zA-Z0-9._-]{8,64}$/;
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;
const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const OAUTH_REDIRECT_URI_RE = /^(https:\/\/[^#@\s]+|http:\/\/(127\.0\.0\.1|localhost)(:[0-9]{1,5})?(\/[^\s#]*)?|manfund:\/\/[^\s#@]+)$/;

export const M9_SPACES_BOTS_ROUTES = new Set([
  'spaces',
  'spaces/detail',
  'spaces/upsert',
  'spaces/join',
  'spaces/leave',
  'spaces/members/manage',
  'bots',
  'bots/create',
  'bots/toggle',
  'bots/rotate-token',
  'bots/post',
  'commands',
  'commands/upsert',
  'commands/delete',
  'commands/execute',
  'oauth/apps',
  'oauth/apps/upsert',
  'oauth/consent/info',
  'oauth/authorize',
  'oauth/token',
  'oauth/userinfo',
  'oauth/revoke',
]);

export const VALID_SPACE_ROLES = new Set(['OWNER', 'MODERATOR', 'MEMBER']);
export const VALID_SPACE_MEMBER_STATUSES = new Set(['PENDING', 'ACTIVE', 'REVOKED']);
export const VALID_BOT_SCOPES = new Set([
  'post:write',
  'channel:write',
  'channel:read',
  'feed:write',
  'command:execute',
]);

export class SpacesBotsValidationError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.name = 'SpacesBotsValidationError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function asUuid(val, field = 'ID') {
  if (typeof val !== 'string' || !UUID_RE.test(val.trim())) {
    throw new SpacesBotsValidationError(400, `INVALID_${field.toUpperCase()}`);
  }
  return val.trim().toLowerCase();
}

export function asOptionalUuid(val, field = 'ID') {
  if (val === undefined || val === null || String(val).trim() === '') return null;
  return asUuid(val, field);
}

export function sha256Buffer(value) {
  return createHash('sha256').update(value).digest();
}

export function generateOpaqueToken(prefix = '', bytes = 24) {
  return `${prefix}${randomBytes(bytes).toString('base64url')}`;
}

export function validateSubcommunityInput(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SpacesBotsValidationError(400, 'INVALID_SUBCOMMUNITY');
  }
  const id = asOptionalUuid(body.id ?? body.subcommunityId, 'subcommunity_id');
  const slug = stripBidiChars(body.slug ?? '').trim().toLowerCase();
  if (!SUBCOMMUNITY_SLUG_RE.test(slug)) {
    throw new SpacesBotsValidationError(400, 'INVALID_SLUG');
  }
  const displayName = stripBidiChars(body.displayName ?? '').trim();
  if (displayName.length < 2 || displayName.length > 80) {
    throw new SpacesBotsValidationError(400, 'INVALID_DISPLAY_NAME');
  }
  const description = stripBidiChars(body.description ?? '').trim().slice(0, 1000);
  const rawDomain = body.domain === undefined || body.domain === null
    ? ''
    : stripBidiChars(body.domain).trim().toLowerCase();
  let domain = null;
  if (rawDomain !== '') {
    if (
      !SUBCOMMUNITY_DOMAIN_RE.test(rawDomain) ||
      rawDomain.includes('..') ||
      rawDomain.endsWith('.') ||
      rawDomain.endsWith('-')
    ) {
      throw new SpacesBotsValidationError(400, 'INVALID_DOMAIN');
    }
    domain = rawDomain;
  }

  const isRoot = body.isRoot === true;
  const defaultLocale = body.defaultLocale === undefined || body.defaultLocale === null || String(body.defaultLocale).trim() === ''
    ? 'en'
    : stripBidiChars(body.defaultLocale).trim();
  if (!LOCALE_RE.test(defaultLocale)) {
    throw new SpacesBotsValidationError(400, 'INVALID_LOCALE');
  }
  const rulesMarkdown = stripBidiChars(body.rulesMarkdown ?? '').slice(0, 10000);
  const discoverable = body.discoverable === undefined ? true : Boolean(body.discoverable);

  return {
    id,
    slug,
    displayName,
    description,
    domain,
    isRoot,
    defaultLocale,
    rulesMarkdown,
    discoverable,
  };
}

export function validateBotScopes(rawScopes, { fallback = ['post:write', 'channel:read'] } = {}) {
  if (rawScopes === undefined || rawScopes === null) {
    return [...fallback];
  }
  if (!Array.isArray(rawScopes) || rawScopes.length === 0 || rawScopes.length > 16) {
    throw new SpacesBotsValidationError(400, 'INVALID_BOT_SCOPES');
  }
  const out = [];
  const seen = new Set();
  for (const s of rawScopes) {
    const clean = stripBidiChars(s ?? '').trim().toLowerCase();
    if (!SCOPE_RE.test(clean) || !VALID_BOT_SCOPES.has(clean)) {
      throw new SpacesBotsValidationError(400, 'INVALID_BOT_SCOPES');
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  if (out.length === 0) {
    throw new SpacesBotsValidationError(400, 'INVALID_BOT_SCOPES');
  }
  return out;
}

export function validateBotCreateInput(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SpacesBotsValidationError(400, 'INVALID_BOT');
  }
  const botHandle = stripBidiChars(body.botHandle ?? body.handle ?? '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  if (!BOT_HANDLE_RE.test(botHandle)) {
    throw new SpacesBotsValidationError(400, 'INVALID_BOT_HANDLE');
  }
  const displayName = stripBidiChars(body.displayName ?? '').trim();
  if (displayName.length < 2 || displayName.length > 80) {
    throw new SpacesBotsValidationError(400, 'INVALID_DISPLAY_NAME');
  }
  const description = stripBidiChars(body.description ?? '').trim().slice(0, 500);
  const scopes = validateBotScopes(body.scopes);
  return {
    botHandle,
    displayName,
    description,
    scopes,
  };
}

export function validateSlashCommandInput(body = {}, { allowLoopbackHttp = isTestLoopbackAllowed() } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SpacesBotsValidationError(400, 'INVALID_SLASH_COMMAND');
  }
  const id = asOptionalUuid(body.id ?? body.commandId, 'command_id');
  const triggerWord = stripBidiChars(body.triggerWord ?? body.trigger ?? '')
    .trim()
    .replace(/^\/+/, '')
    .toLowerCase();
  if (!SLASH_TRIGGER_RE.test(triggerWord)) {
    throw new SpacesBotsValidationError(400, 'INVALID_TRIGGER_WORD');
  }

  let targetUrl;
  try {
    targetUrl = validateTargetUrlWithLoopbackPolicy(body.targetUrl ?? body.target_url, {
      allowLoopbackHttp,
      codePrefix: 'TARGET_URL',
    });
  } catch (err) {
    throw new SpacesBotsValidationError(400, err?.code || 'INVALID_TARGET_URL');
  }

  const channelId = asOptionalUuid(body.channelId, 'channel_id');
  const subcommunityId = asOptionalUuid(body.subcommunityId, 'subcommunity_id');
  const displayName = stripBidiChars(body.displayName ?? `/${triggerWord}`).trim().slice(0, 80) || `/${triggerWord}`;
  const description = stripBidiChars(body.description ?? '').trim().slice(0, 300);
  const autoComplete = body.autoComplete === undefined ? true : Boolean(body.autoComplete);
  const autoCompleteHint = stripBidiChars(body.autoCompleteHint ?? '').trim().slice(0, 120);

  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    throw new SpacesBotsValidationError(400, 'INVALID_ENABLED_FLAG');
  }
  const enabled = body.enabled !== undefined ? body.enabled : true;

  let hmacSecret = null;
  if (body.hmacSecret !== undefined && body.hmacSecret !== null && String(body.hmacSecret) !== '') {
    const rawSecret = String(body.hmacSecret);
    if (rawSecret.length < 16 || rawSecret.length > 256) {
      throw new SpacesBotsValidationError(400, 'INVALID_HMAC_SECRET');
    }
    hmacSecret = rawSecret;
  }

  return {
    id,
    triggerWord,
    targetUrl,
    channelId,
    subcommunityId,
    displayName,
    description,
    autoComplete,
    autoCompleteHint,
    enabled,
    hmacSecret,
  };
}

export function buildSlashCommandAad(commandId, ownerId) {
  return `slash:${String(commandId || '').toLowerCase()}:${String(ownerId || '').toLowerCase()}`;
}

export function encryptSlashHmacSecret(secret, commandId, ownerId, keyRing = createWebhookKeyRing()) {
  return keyRing.encrypt(secret, buildSlashCommandAad(commandId, ownerId));
}

export function decryptSlashHmacSecret(envelope, commandId, ownerId, keyRing = createWebhookKeyRing()) {
  return keyRing.decrypt(envelope, buildSlashCommandAad(commandId, ownerId));
}

export function signSlashCommandPayload(secret, timestampSec, rawBody) {
  return signWebhookPayload(secret, timestampSec, rawBody);
}

export function verifySlashCommandSignature(secret, header, rawBody, opts = {}) {
  return verifyWebhookSignature(secret, header, rawBody, opts);
}

export function sanitizeSlashResponseText(rawText) {
  const clean = stripBidiChars(rawText ?? '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  return clean.slice(0, 4000);
}

export async function executeSlashCommandWebhook({
  commandId,
  ownerId,
  triggerWord,
  targetUrl,
  channelId = null,
  callerId,
  callerHandle = null,
  commandText,
  hmacSecretEnvelope = null,
  hmacSecret = null,
  keyRing = createWebhookKeyRing(),
  nowSec = Math.floor(Date.now() / 1000),
  dnsLookup,
  testLoopbackTransport,
  timeoutMs = 5000,
} = {}) {
  let plainSecret = typeof hmacSecret === 'string' && hmacSecret ? hmacSecret : null;
  if (!plainSecret) {
    if (!hmacSecretEnvelope) {
      return {
        ok: false,
        blockedSsrf: false,
        statusCode: 0,
        signatureHeader: '',
        responseType: 'error',
        responseText: 'Slash command secret unavailable',
        reason: 'MISSING_COMMAND_SECRET',
      };
    }
    try {
      plainSecret = decryptSlashHmacSecret(hmacSecretEnvelope, commandId, ownerId, keyRing);
    } catch {
      return {
        ok: false,
        blockedSsrf: false,
        statusCode: 0,
        signatureHeader: '',
        responseType: 'error',
        responseText: 'Slash command secret decryption failed',
        reason: 'SECRET_DECRYPT_FAILED',
      };
    }
  }

  const payload = JSON.stringify({
    commandId,
    triggerWord,
    channelId,
    callerId,
    callerHandle,
    text: sanitizeSlashResponseText(commandText),
    timestamp: nowSec,
  });
  const signatureHeader = signSlashCommandPayload(plainSecret, nowSec, payload);

  const res = await executePinnedPostRequest({
    url: targetUrl,
    body: payload,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-manfund-signature-256': signatureHeader,
      'x-manfund-command': String(triggerWord || ''),
    },
    dnsLookup,
    testLoopbackTransport,
    timeoutMs,
  });

  if (!res.ok) {
    return {
      ok: false,
      blockedSsrf: Boolean(res.blockedSsrf),
      statusCode: Number(res.statusCode || 0),
      signatureHeader,
      responseType: 'error',
      responseText: sanitizeSlashResponseText(res.reason || `Command failed (${res.statusCode || 0})`),
      reason: res.reason || 'COMMAND_EXECUTION_FAILED',
    };
  }

  let responseType = 'ephemeral';
  let rawResponseText = String(res.body || '');
  try {
    const parsed = JSON.parse(rawResponseText);
    if (parsed && typeof parsed === 'object') {
      if (parsed.responseType === 'in_channel' || parsed.response_type === 'in_channel') {
        responseType = 'in_channel';
      }
      if (typeof (parsed.text ?? parsed.responseText ?? parsed.message) === 'string') {
        rawResponseText = String(parsed.text ?? parsed.responseText ?? parsed.message);
      }
    }
  } catch {
    // Plain-text command responses are valid and bounded below
  }

  const responseText = sanitizeSlashResponseText(rawResponseText || `Executed /${triggerWord}`);
  return {
    ok: true,
    blockedSsrf: false,
    statusCode: Number(res.statusCode || 200),
    signatureHeader,
    responseType,
    responseText,
    reason: null,
  };
}

export function validateOAuthRedirectUri(rawUri) {
  if (typeof rawUri !== 'string') {
    throw new SpacesBotsValidationError(400, 'INVALID_REDIRECT_URI');
  }
  const trimmed = stripBidiChars(rawUri).trim();
  if (!trimmed || trimmed.length > 1024 || trimmed.includes('#')) {
    throw new SpacesBotsValidationError(400, 'INVALID_REDIRECT_URI');
  }
  if (!OAUTH_REDIRECT_URI_RE.test(trimmed)) {
    throw new SpacesBotsValidationError(400, 'INVALID_REDIRECT_URI');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SpacesBotsValidationError(400, 'INVALID_REDIRECT_URI');
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new SpacesBotsValidationError(400, 'INVALID_REDIRECT_URI');
  }
  if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') {
      throw new SpacesBotsValidationError(400, 'INVALID_REDIRECT_URI');
    }
  } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'manfund:') {
    throw new SpacesBotsValidationError(400, 'INVALID_REDIRECT_URI');
  }
  return trimmed;
}

export function normalizeOAuthScopes(rawScopes, { fallback = ['read'] } = {}) {
  if (rawScopes === undefined || rawScopes === null) {
    return [...fallback];
  }
  const arr = Array.isArray(rawScopes)
    ? rawScopes
    : String(rawScopes).split(/[\s,]+/).filter(Boolean);
  if (arr.length === 0 || arr.length > 20) {
    throw new SpacesBotsValidationError(400, 'INVALID_OAUTH_SCOPES');
  }
  const out = [];
  const seen = new Set();
  for (const s of arr) {
    const clean = stripBidiChars(s ?? '').trim().toLowerCase();
    if (!SCOPE_RE.test(clean)) {
      throw new SpacesBotsValidationError(400, 'INVALID_OAUTH_SCOPES');
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  if (out.length === 0) {
    throw new SpacesBotsValidationError(400, 'INVALID_OAUTH_SCOPES');
  }
  return out;
}

export function validateOAuthAppInput(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SpacesBotsValidationError(400, 'INVALID_OAUTH_APP');
  }
  if (body.isTrusted === true || body.is_trusted === true) {
    throw new SpacesBotsValidationError(400, 'OAUTH_TRUSTED_BYPASS_FORBIDDEN');
  }
  if (body.requirePkce === false || body.require_pkce === false) {
    throw new SpacesBotsValidationError(400, 'OAUTH_PKCE_REQUIRED');
  }

  const id = asOptionalUuid(body.id ?? body.clientAppId, 'client_app_id');
  const displayName = stripBidiChars(body.displayName ?? '').trim();
  if (displayName.length < 2 || displayName.length > 80) {
    throw new SpacesBotsValidationError(400, 'INVALID_DISPLAY_NAME');
  }
  const description = stripBidiChars(body.description ?? '').trim().slice(0, 500);

  let homepageUrl = null;
  if (body.homepageUrl !== undefined && body.homepageUrl !== null && String(body.homepageUrl).trim() !== '') {
    try {
      homepageUrl = validateTargetUrlWithLoopbackPolicy(body.homepageUrl, {
        allowLoopbackHttp: true,
        codePrefix: 'HOMEPAGE_URL',
      });
    } catch {
      throw new SpacesBotsValidationError(400, 'INVALID_HOMEPAGE_URL');
    }
  }

  const rawRedirectUris = body.redirectUris ?? body.redirect_uris;
  if (!Array.isArray(rawRedirectUris) || rawRedirectUris.length === 0 || rawRedirectUris.length > 10) {
    throw new SpacesBotsValidationError(400, 'INVALID_REDIRECT_URI');
  }
  const redirectUris = [...new Set(rawRedirectUris.map(validateOAuthRedirectUri))];

  const scopes = normalizeOAuthScopes(body.scopes);
  const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
  const isPublic = body.isPublic === undefined ? true : Boolean(body.isPublic);

  let clientId = null;
  if (body.clientId !== undefined && body.clientId !== null && String(body.clientId).trim() !== '') {
    const cleanId = stripBidiChars(body.clientId).trim();
    if (!OAUTH_CLIENT_ID_RE.test(cleanId)) {
      throw new SpacesBotsValidationError(400, 'INVALID_CLIENT_ID');
    }
    clientId = cleanId;
  }

  return {
    id,
    clientId,
    displayName,
    description,
    homepageUrl,
    redirectUris,
    scopes,
    isTrusted: false,
    isPublic,
    requirePkce: true,
    enabled,
  };
}

export function validateOAuthAuthorizeInput(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SpacesBotsValidationError(400, 'INVALID_AUTHORIZE_REQUEST');
  }
  const clientId = stripBidiChars(body.clientId ?? body.client_id ?? '').trim();
  if (!OAUTH_CLIENT_ID_RE.test(clientId)) {
    throw new SpacesBotsValidationError(400, 'INVALID_CLIENT_ID');
  }
  const redirectUri = validateOAuthRedirectUri(body.redirectUri ?? body.redirect_uri);
  const challengeMethod = String(body.codeChallengeMethod ?? body.code_challenge_method ?? body.challengeMethod ?? 'S256').trim();
  if (challengeMethod !== 'S256') {
    throw new SpacesBotsValidationError(400, 'INVALID_CODE_CHALLENGE_METHOD');
  }
  const codeChallenge = stripBidiChars(body.codeChallenge ?? body.code_challenge ?? '').trim();
  if (!PKCE_CHALLENGE_RE.test(codeChallenge)) {
    throw new SpacesBotsValidationError(400, 'INVALID_CODE_CHALLENGE');
  }
  const requestedScopes = normalizeOAuthScopes(body.scopes ?? body.scope);
  const stateNonce = stripBidiChars(body.state ?? body.stateNonce ?? '').trim().slice(0, 256);

  return {
    clientId,
    redirectUri,
    codeChallenge,
    challengeMethod: 'S256',
    requestedScopes,
    stateNonce,
  };
}

export function validateOAuthTokenExchangeInput(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SpacesBotsValidationError(400, 'INVALID_TOKEN_REQUEST');
  }
  if (body.grantType !== undefined || body.grant_type !== undefined) {
    const gt = String(body.grantType ?? body.grant_type).trim();
    if (gt !== 'authorization_code') {
      throw new SpacesBotsValidationError(400, 'UNSUPPORTED_GRANT_TYPE');
    }
  }
  if (body.clientSecret !== undefined || body.client_secret !== undefined) {
    // Public PKCE requires valid code_verifier; never bypass via client_secret
    if (!body.codeVerifier && !body.code_verifier) {
      throw new SpacesBotsValidationError(401, 'INVALID_PKCE_GRANT');
    }
  }
  const clientId = stripBidiChars(body.clientId ?? body.client_id ?? '').trim();
  const code = stripBidiChars(body.code ?? '').trim();
  const codeVerifier = stripBidiChars(body.codeVerifier ?? body.code_verifier ?? '').trim();
  const redirectUri = stripBidiChars(body.redirectUri ?? body.redirect_uri ?? '').trim();

  if (!OAUTH_CLIENT_ID_RE.test(clientId) || !code || code.length > 512) {
    throw new SpacesBotsValidationError(401, 'INVALID_PKCE_GRANT');
  }
  if (!PKCE_VERIFIER_RE.test(codeVerifier) || !OAUTH_REDIRECT_URI_RE.test(redirectUri)) {
    throw new SpacesBotsValidationError(401, 'INVALID_PKCE_GRANT');
  }
  return {
    clientId,
    code,
    codeVerifier,
    redirectUri,
  };
}

export function computePkceS256Challenge(verifier) {
  return createHash('sha256').update(String(verifier || ''), 'utf8').digest('base64url');
}

export function verifyPkceS256(verifier, challenge) {
  if (!PKCE_VERIFIER_RE.test(String(verifier || '')) || !PKCE_CHALLENGE_RE.test(String(challenge || ''))) {
    return false;
  }
  const computed = computePkceS256Challenge(verifier);
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(String(challenge), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
