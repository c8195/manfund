import { createHash, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { validateRelMeUrl } from '../identity/abac.mjs';
import { KeyRing } from '../platform/crypto-envelope.mjs';
import { isPublicIpAddress } from '../profile/rel-me-worker.mjs';

export const M8_MODERATION_ROUTES = new Set([
  'openapi.json',
  'metrics',
  'filters',
  'filters/upsert',
  'filters/delete',
  'labelers',
  'labelers/subscribe',
  'labelers/unsubscribe',
  'mod-lists',
  'mod-lists/upsert',
  'mod-lists/delete',
  'thread-mutes',
  'thread-mutes/toggle',
  'notifications/policy',
  'notifications/requests',
  'notifications/requests/accept',
  'notifications/requests/dismiss',
  'notifications/inbox',
  'notifications/deliver',
  'notifications/read',
  'push/subscriptions',
  'push/subscribe',
  'push/unsubscribe',
  'push/test',
  'email/unsubscribe',
  'classify',
  'flags',
  'flags/create',
  'flags/decide',
  'warnings',
  'warnings/issue',
  'warnings/appeal',
  'warnings/appeal/decide',
  'domain-blocks',
  'domain-blocks/upsert',
  'domain-blocks/delete',
  'domain-blocks/export.csv',
  'domain-blocks/import.csv',
  'retention',
  'retention/upsert',
  'compliance/jobs',
  'compliance/jobs/create',
  'compliance/jobs/download',
  'webhooks',
  'webhooks/upsert',
  'webhooks/delete',
  'webhooks/test',
  'worker/health',
  'worker/dlq',
  'worker/dlq/replay',
  'worker/dlq/discard',
]);

export const NOTIFICATION_POLICY_VALUES = Object.freeze(['accept', 'filter', 'drop']);

export const ALL_NOTIFICATION_EVENT_TYPES = Object.freeze([
  'APPLICATION_STATUS',
  'INTERVIEW_SCHEDULED',
  'INQUIRY_MESSAGE',
  'VAULT_SECURITY',
  'SECURITY_ALERT',
  'SOCIAL_MENTION',
  'SOCIAL_REPLY',
  'SOCIAL_QUOTE',
  'SOCIAL_FOLLOW',
  'SOCIAL_LIKE',
  'SOCIAL_REPOST',
  'ACCOUNT_WARNING',
  'MODERATION_DECISION',
  'COMPLIANCE_EXPORT',
]);

export const MANDATORY_M8_NOTIFICATION_EVENTS = new Set([
  'VAULT_SECURITY',
  'SECURITY_ALERT',
  'ACCOUNT_WARNING',
]);

export const VALID_FLAG_TARGET_TYPES = Object.freeze([
  'POST',
  'ARTICLE',
  'COMMENT',
  'PROFILE',
  'CHANNEL_POST',
]);

export const VALID_FLAG_REASONS = Object.freeze([
  'SPAM',
  'HARASSMENT',
  'IMPERSONATION',
  'SENSITIVE_MEDIA',
  'OFF_TOPIC',
  'MISINFORMATION',
  'SAFETY_CONCERN',
  'OTHER',
]);

export const VALID_WARNING_SEVERITIES = Object.freeze([
  'NONE',
  'FREEZE',
  'LIMITED',
  'TEMPORARY_HOLD',
]);

export const VALID_DOMAIN_BLOCK_SEVERITIES = Object.freeze([
  'silence',
  'suspend',
  'noop',
]);

export const VALID_COMPLIANCE_SCOPES = Object.freeze([
  'account_archive',
  'audit_csv',
  'moderation_report',
]);

export const VALID_COMPLIANCE_FORMATS = Object.freeze(['csv', 'json']);

export const VALID_RETENTION_SCOPES = Object.freeze(['global', 'channel', 'moderation']);

const DOMAIN_RE = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/;
const WEBHOOK_EVENT_RE = /^(?:\*|[a-z][a-z0-9_.*-]{1,63})$/i;

export class ModerationValidationError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.name = 'ModerationValidationError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function isTestLoopbackAllowed(opts = {}) {
  return Boolean(opts?.testLoopbackTransport) || process.env.MANFUND_TEST_LOOPBACK_TARGETS === '1';
}

export function normalizeNotificationPolicyInput(body = {}) {
  const axes = [
    ['forNotFollowing', 'for_not_following', 'filterNotFollowing', 'accept'],
    ['forNotFollowers', 'for_not_followers', 'filterNotFollowers', 'accept'],
    ['forNewAccounts', 'for_new_accounts', 'filterNewAccounts', 'filter'],
    ['forPrivateMentions', 'for_private_mentions', 'filterPrivateMentions', 'filter'],
    ['forLimitedAccounts', 'for_limited_accounts', 'filterLimitedAccounts', 'filter'],
    ['forBots', 'for_bots', 'filterBots', 'accept'],
  ];

  const out = {};
  for (const [camel, snake, v1Bool, fallback] of axes) {
    let val = body[camel] ?? body[snake];
    if (val === undefined && body[v1Bool] !== undefined) {
      val = body[v1Bool] ? 'filter' : 'accept';
    }
    if (val === undefined) {
      val = fallback;
    }
    const clean = String(val).trim().toLowerCase();
    if (!NOTIFICATION_POLICY_VALUES.includes(clean)) {
      throw new ModerationValidationError(400, 'INVALID_NOTIFICATION_POLICY');
    }
    out[camel] = clean;
  }
  return out;
}

export function normalizeDomainBlockDomain(raw) {
  let candidate = String(raw ?? '').trim().toLowerCase();
  if (candidate.startsWith('https://') || candidate.startsWith('http://')) {
    try {
      candidate = new URL(candidate).hostname.toLowerCase();
    } catch {
      throw new ModerationValidationError(400, 'INVALID_DOMAIN');
    }
  }
  candidate = candidate.replace(/\.$/, '').replace(/\/+$/, '');
  if (
    !candidate ||
    candidate.length > 253 ||
    candidate.includes('..') ||
    candidate === 'localhost' ||
    candidate.endsWith('.localhost') ||
    candidate.endsWith('.local') ||
    candidate.endsWith('.internal') ||
    !DOMAIN_RE.test(candidate)
  ) {
    throw new ModerationValidationError(400, 'INVALID_DOMAIN');
  }
  return candidate;
}

export function obfuscateDomain(domain) {
  const clean = String(domain || '');
  const len = clean.length;
  const visibleRatio = Math.floor(len / 4);
  return [...clean]
    .map((ch, idx) => (idx > visibleRatio && idx < len - visibleRatio && ch !== '.' ? '*' : ch))
    .join('');
}

export function validateDomainBlockInput(body = {}) {
  const domain = normalizeDomainBlockDomain(body.domain);
  const severity = String(body.severity ?? 'silence').trim().toLowerCase();
  if (!VALID_DOMAIN_BLOCK_SEVERITIES.includes(severity)) {
    throw new ModerationValidationError(400, 'INVALID_DOMAIN_BLOCK_SEVERITY');
  }
  const reason = String(body.reason ?? '').trim();
  if (!reason || reason.length > 500) {
    throw new ModerationValidationError(400, 'INVALID_DOMAIN_BLOCK_REASON');
  }
  const publicComment = String(body.publicComment ?? body.public_comment ?? '').trim().slice(0, 1000);
  const privateComment = String(body.privateComment ?? body.private_comment ?? '').trim().slice(0, 1000);
  return {
    domain,
    severity,
    reason,
    rejectMedia: Boolean(body.rejectMedia ?? body.reject_media ?? false),
    rejectReports: Boolean(body.rejectReports ?? body.reject_reports ?? false),
    obfuscate: Boolean(body.obfuscate ?? false),
    publicComment,
    privateComment,
  };
}

export function validateTargetUrlWithLoopbackPolicy(rawUrl, { allowLoopbackHttp = false, codePrefix = 'TARGET_URL' } = {}) {
  const trimmed = String(rawUrl ?? '').trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ModerationValidationError(400, `INVALID_${codePrefix}`);
  }
  if (parsed.username || parsed.password) {
    throw new ModerationValidationError(400, 'CREDENTIALS_FORBIDDEN');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (allowLoopbackHttp && isLoopback && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
    return parsed.toString();
  }
  const checked = validateRelMeUrl(trimmed);
  if (!checked.ok) {
    throw new ModerationValidationError(400, checked.reason);
  }
  return checked.url;
}

export function validatePushSubscriptionInput(body = {}, { allowLoopbackHttp = false } = {}) {
  const endpoint = validateTargetUrlWithLoopbackPolicy(body.endpoint, {
    allowLoopbackHttp,
    codePrefix: 'PUSH_ENDPOINT',
  });
  const keys = body.keys && typeof body.keys === 'object' ? body.keys : {};
  const p256dh = String(body.p256dh ?? keys.p256dh ?? '').trim();
  const authSecret = String(body.authSecret ?? body.auth_secret ?? keys.auth ?? '').trim();
  if (!p256dh || p256dh.length > 512) {
    throw new ModerationValidationError(400, 'INVALID_PUSH_KEY');
  }
  if (!authSecret || authSecret.length > 256) {
    throw new ModerationValidationError(400, 'INVALID_PUSH_AUTH_SECRET');
  }
  const userAgent = String(body.userAgent ?? body.user_agent ?? '').trim().slice(0, 256);
  return { endpoint, p256dh, authSecret, userAgent };
}

export function validateWebhookInput(body = {}, { allowLoopbackHttp = false } = {}) {
  const name = String(body.name ?? 'Webhook').trim();
  if (!name || name.length > 100) {
    throw new ModerationValidationError(400, 'INVALID_WEBHOOK_NAME');
  }
  const targetUrl = validateTargetUrlWithLoopbackPolicy(body.targetUrl ?? body.target_url, {
    allowLoopbackHttp,
    codePrefix: 'WEBHOOK_URL',
  });
  const rawEvents = Array.isArray(body.eventTypes ?? body.event_types)
    ? (body.eventTypes ?? body.event_types)
    : [];
  const eventTypes = [...new Set(rawEvents.map(e => String(e ?? '').trim()).filter(Boolean))];
  if (eventTypes.length === 0 || eventTypes.length > 20 || eventTypes.some(e => !WEBHOOK_EVENT_RE.test(e))) {
    throw new ModerationValidationError(400, 'INVALID_WEBHOOK_EVENTS');
  }
  const rawSecret = body.secret !== undefined && body.secret !== null ? String(body.secret) : undefined;
  if (rawSecret !== undefined && (rawSecret.length < 16 || rawSecret.length > 256)) {
    throw new ModerationValidationError(400, 'INVALID_WEBHOOK_SECRET');
  }
  const enabled = body.enabled !== undefined ? Boolean(body.enabled) : true;
  return { name, targetUrl, eventTypes, secret: rawSecret, enabled };
}

/**
 * Shared AES-256-GCM KeyRing for outbound webhook secrets (SPEC.md §3.1).
 */
export function createWebhookKeyRing() {
  const hex = String(process.env.MANFUND_WEBHOOK_MASTER_KEY_HEX || '').trim();
  const keyBuf = /^[0-9a-f]{64}$/i.test(hex)
    ? Buffer.from(hex, 'hex')
    : createHash('sha256').update('manfund-local-synthetic-webhook-key-v1').digest();
  return new KeyRing('local-v1', keyBuf);
}

export function buildWebhookAad(webhookId, ownerId) {
  return `${String(webhookId || '').toLowerCase()}:${String(ownerId || '').toLowerCase()}`;
}

/**
 * Generates an ephemeral/synthetic EC P-256 keypair for ES256 VAPID JWT signing.
 * Zero static private keys or PEM headers are committed to the repository.
 */
export function generateVapidKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const xBuf = Buffer.from(String(jwk.x), 'base64url');
  const yBuf = Buffer.from(String(jwk.y), 'base64url');
  const rawUncompressed = Buffer.concat([Buffer.from([0x04]), xBuf, yBuf]);
  return {
    publicKey,
    privateKey,
    publicKeyBase64Url: rawUncompressed.toString('base64url'),
  };
}

let cachedRuntimeVapidKeys = null;
export function getRuntimeVapidKeys() {
  if (!cachedRuntimeVapidKeys) {
    cachedRuntimeVapidKeys = generateVapidKeyPair();
  }
  return cachedRuntimeVapidKeys;
}

/**
 * Builds an RFC 8292 VAPID ES256 JWT signed via Node's built-in crypto.sign.
 */
export function buildVapidJwt({
  audience,
  subject = 'mailto:moderation@manfund.invalid',
  privateKey,
  expiresInSeconds = 43200,
  nowSec = Math.floor(Date.now() / 1000),
} = {}) {
  const audUrl = new URL(String(audience || ''));
  const cleanAud = `${audUrl.protocol}//${audUrl.host}`;
  const headerB64 = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8').toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify({
    aud: cleanAud,
    exp: Math.trunc(nowSec + expiresInSeconds),
    sub: String(subject),
  }), 'utf8').toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const keyToUse = privateKey ?? getRuntimeVapidKeys().privateKey;
  const sig = cryptoSign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: keyToUse,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${sig.toString('base64url')}`;
}

export function verifyVapidJwt(jwt, publicKey) {
  const parts = String(jwt || '').split('.');
  if (parts.length !== 3) return { ok: false, reason: 'MALFORMED_JWT' };
  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    if (header.alg !== 'ES256' || header.typ !== 'JWT') {
      return { ok: false, reason: 'INVALID_JWT_HEADER' };
    }
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const ok = cryptoVerify(
      'sha256',
      Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sigB64, 'base64url'),
    );
    if (!ok) {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload || typeof payload !== 'object' || typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
      return { ok: false, reason: 'VAPID_JWT_EXPIRED' };
    }
    return { ok: true, header, payload };
  } catch {
    return { ok: false, reason: 'INVALID_JWT' };
  }
}

export function sanitizeContentDispositionFilename(filename, fallback = 'export.csv') {
  const cleaned = String(filename ?? fallback)
    .replace(/[\r\n\0]/g, '')
    .replace(/["\\/;]/g, '_')
    .trim();
  return cleaned || fallback;
}

function isStrictLoopbackIp(ip) {
  const trimmed = String(ip || '').trim().toLowerCase();
  return trimmed === '127.0.0.1' || trimmed === '::1';
}

function isAllowedTargetIp(ip, allowLoopback) {
  if (isPublicIpAddress(ip)) return true;
  if (allowLoopback && isStrictLoopbackIp(ip)) return true;
  return false;
}

async function resolveHostAddresses(dnsLookup, hostname) {
  const bareHost = hostname.replace(/^\[|\]$/g, '');
  const family = net.isIP(bareHost);
  if (family !== 0) {
    return [{ address: bareHost, family }];
  }
  const records = await dnsLookup(bareHost, { all: true, verbatim: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw Object.assign(new Error('DNS_NO_RECORDS'), { code: 'DNS_NO_RECORDS' });
  }
  return records.map(r => ({
    address: r.address,
    family: r.family || net.isIP(r.address),
  }));
}

/**
 * Performs an SSRF-safe, DNS-pinned HTTP/HTTPS POST request.
 * Blocks loopback/private/CGNAT/link-local IPs unless explicit test loopback opt-in is enabled
 * (which permits ONLY 127.0.0.1 and ::1, never 169.254.* or RFC1918).
 */
export async function executePinnedPostRequest({
  url,
  body = '',
  headers = {},
  dnsLookup = dns.promises.lookup,
  testLoopbackTransport = null,
  timeoutMs = 5000,
  maxResponseBytes = 64 * 1024,
} = {}) {
  const allowLoopback = isTestLoopbackAllowed({ testLoopbackTransport });
  let normalizedUrl;
  try {
    normalizedUrl = validateTargetUrlWithLoopbackPolicy(url, {
      allowLoopbackHttp: allowLoopback,
      codePrefix: 'TARGET_URL',
    });
  } catch (err) {
    return { ok: false, transient: false, blockedSsrf: true, statusCode: 0, reason: err?.code || 'INVALID_TARGET_URL' };
  }

  const urlObj = new URL(normalizedUrl);
  let records;
  try {
    records = await resolveHostAddresses(dnsLookup, urlObj.hostname);
  } catch (err) {
    return { ok: false, transient: true, blockedSsrf: false, statusCode: 0, reason: err?.code || 'DNS_LOOKUP_FAILED' };
  }

  for (const rec of records) {
    if (!isAllowedTargetIp(rec.address, allowLoopback)) {
      return { ok: false, transient: false, blockedSsrf: true, statusCode: 0, reason: 'SSRF_NON_PUBLIC_IP' };
    }
  }
  const pinned = records[0];

  try {
    let response;
    if (typeof testLoopbackTransport === 'function') {
      response = await testLoopbackTransport({
        url: normalizedUrl,
        method: 'POST',
        headers,
        body,
        pinnedIp: pinned.address,
        family: pinned.family,
        timeoutMs,
      });
    } else if (testLoopbackTransport && typeof testLoopbackTransport.fetch === 'function') {
      response = await testLoopbackTransport.fetch({
        url: normalizedUrl,
        method: 'POST',
        headers,
        body,
        pinnedIp: pinned.address,
        family: pinned.family,
        timeoutMs,
      });
    } else {
      response = await new Promise((resolve, reject) => {
        const isHttps = urlObj.protocol === 'https:';
        const transport = isHttps ? https : http;
        const bareHost = urlObj.hostname.replace(/^\[|\]$/g, '');
        const bodyBuf = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8');

        const pinnedLookup = (hostname, opts, cb) => {
          const callback = typeof opts === 'function' ? opts : cb;
          const allRequested = typeof opts === 'object' && opts !== null && opts.all === true;
          resolveHostAddresses(dnsLookup, hostname)
            .then(rechecked => {
              for (const rec of rechecked) {
                if (!isAllowedTargetIp(rec.address, allowLoopback)) {
                  throw Object.assign(new Error('SSRF_DNS_REBINDING_BLOCKED'), { code: 'SSRF_DNS_REBINDING_BLOCKED' });
                }
              }
              if (allRequested) {
                callback(null, [{ address: pinned.address, family: pinned.family }]);
              } else {
                callback(null, pinned.address, pinned.family);
              }
            })
            .catch(err => callback(err));
        };

        const reqOptions = {
          protocol: urlObj.protocol,
          hostname: bareHost,
          port: urlObj.port || (isHttps ? 443 : 80),
          path: `${urlObj.pathname}${urlObj.search}`,
          method: 'POST',
          timeout: timeoutMs,
          lookup: pinnedLookup,
          headers: {
            'content-length': String(bodyBuf.length),
            ...headers,
          },
        };
        if (isHttps) {
          reqOptions.rejectUnauthorized = testLoopbackTransport?.rejectUnauthorized ?? true;
          if (net.isIP(bareHost) === 0) {
            reqOptions.servername = bareHost;
          }
        }

        const req = transport.request(reqOptions, res => {
          const statusCode = res.statusCode ?? 0;
          const chunks = [];
          let total = 0;
          res.on('data', chunk => {
            total += chunk.length;
            if (total <= maxResponseBytes) chunks.push(chunk);
          });
          res.on('end', () => {
            resolve({
              statusCode,
              headers: res.headers ?? {},
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });
          res.on('error', err => reject(err));
        });

        req.on('timeout', () => {
          req.destroy(Object.assign(new Error('REQUEST_TIMEOUT'), { code: 'REQUEST_TIMEOUT' }));
        });
        req.on('error', err => reject(err));
        req.end(bodyBuf);
      });
    }

    const statusCode = Number(response?.statusCode ?? 0);
    if (statusCode >= 200 && statusCode < 300) {
      return {
        ok: true,
        transient: false,
        blockedSsrf: false,
        statusCode,
        body: response?.body ?? '',
        reason: null,
      };
    }
    const transient = statusCode === 429 || statusCode >= 500 || statusCode === 0;
    return {
      ok: false,
      transient,
      blockedSsrf: false,
      statusCode,
      body: response?.body ?? '',
      reason: `HTTP_${statusCode}`,
    };
  } catch (err) {
    const code = String(err?.code || err?.message || 'DELIVERY_ERROR').slice(0, 64);
    const blockedSsrf = code === 'SSRF_DNS_REBINDING_BLOCKED' || code === 'SSRF_NON_PUBLIC_IP';
    return {
      ok: false,
      transient: !blockedSsrf,
      blockedSsrf,
      statusCode: 0,
      reason: code,
    };
  }
}
