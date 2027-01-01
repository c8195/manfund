import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import {
  computeServerAgeAssuranceState,
  evaluateAbacPolicies,
  evaluateAbacWithImports,
  evaluateAgeAssurance,
  preserveSystemManagedFields,
  redactPolicyExpressions,
  redactSimulationAttributes,
  validateRelMeUrl,
} from '../identity/abac.mjs';
import {
  decodePermissionsMask,
  PERMISSION_CATEGORIES,
  PERMISSION_KEYS,
  validateRoleMutation,
} from '../identity/rbac.mjs';
import {
  issuePasskeyChallenge,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from '../identity/webauthn.mjs';
import { createFutureDisabledPorts, DisabledPortError } from '../platform/future-ports.mjs';
import { isReleaseServiceMode, resolveTrustedPublicOrigin } from '../platform/service-discovery.mjs';
import { renderSafeMarkdown } from '../platform/markdown-safe.mjs';
import { formatPrometheusMetrics } from '../platform/moderation-filters.mjs';
import { inspectSafeLink } from '../platform/safelink.mjs';
import { collectPrometheusMetricsText } from '../moderation/postgres-moderation.mjs';

const digest = value => createHash('sha256').update(value).digest();
const unavailable = [503, { error: 'SUPERSET_UNAVAILABLE' }];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_RP_IDS = new Set([
  'localhost',
  '127.0.0.1',
  ...String(process.env.ALLOWED_WEBAUTHN_RP_IDS || '').split(',').map(s => s.trim()).filter(Boolean),
]);

const DEFAULT_ALLOWED_ORIGINS = [
  'http://127.0.0.1:3000',
  'http://localhost:3000',
];

function getAllowedOrigins(env = process.env) {
  const release = isReleaseServiceMode(env);
  const dynamic = release ? [] : [...DEFAULT_ALLOWED_ORIGINS];
  try {
    const trusted = resolveTrustedPublicOrigin({ env });
    if (trusted) dynamic.push(trusted);
  } catch {
    // Fail closed in release mode when public origin is missing or invalid.
  }
  for (const raw of [
    ...String(env?.REALTIME_ALLOWED_ORIGINS || '').split(','),
    ...String(env?.ALLOWED_WEBAUTHN_ORIGINS || '').split(','),
  ]) {
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    if (release) {
      try {
        dynamic.push(resolveTrustedPublicOrigin({ env: { ...env, MANFUND_PUBLIC_ORIGIN: trimmed } }));
      } catch {
        // Reject non-HTTPS, loopback, wildcard, and internal origins in release mode.
      }
    } else {
      dynamic.push(trimmed);
    }
  }
  return [...new Set(dynamic)];
}

class Denied extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

function asUuid(val, field = 'id') {
  if (typeof val !== 'string' || !UUID_RE.test(val)) {
    throw new Denied(`INVALID_${field.toUpperCase()}`, 400);
  }
  return val;
}

function escapeLike(str) {
  return String(str).replace(/[\\%_]/g, ch => `\\${ch}`);
}

function normalizeRemoteIp(rawIp) {
  let raw = typeof rawIp === 'string' ? rawIp.trim() : '';
  if (!raw) return '127.0.0.1';
  const zoneIdx = raw.indexOf('%');
  if (zoneIdx !== -1) raw = raw.slice(0, zoneIdx);
  const v4Mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(raw);
  if (v4Mapped) raw = v4Mapped[1];
  return net.isIP(raw) !== 0 ? raw : '127.0.0.1';
}

function getCidrScope(route) {
  if (
    route.startsWith('rbac/schemes') ||
    route === 'rbac/assign' ||
    route.startsWith('abac/policies') ||
    route.startsWith('cidr/rules') ||
    route === 'age-assurance/regions' ||
    route === 'age-assurance/override' ||
    route === 'guests/grant' ||
    route === 'guests/revoke'
  ) {
    return 'admin';
  }
  return 'api';
}

function resolveClientDataRaw(body) {
  if (typeof body.clientDataJsonBase64Url === 'string' && body.clientDataJsonBase64Url.length > 0) {
    return Buffer.from(body.clientDataJsonBase64Url, 'base64url');
  }
  const raw = String(body.clientDataJson || '');
  if (!raw.trimStart().startsWith('{') && /^[A-Za-z0-9_-]+$/.test(raw)) {
    const decoded = Buffer.from(raw, 'base64url');
    if (decoded.length > 0 && decoded[0] === 0x7b) {
      return decoded;
    }
  }
  return raw;
}

function extractChallengeFromClientData(clientDataRaw, fallbackChallenge) {
  let challenge = typeof fallbackChallenge === 'string' && fallbackChallenge ? fallbackChallenge : null;
  try {
    const parsed = JSON.parse(Buffer.isBuffer(clientDataRaw) ? clientDataRaw.toString('utf8') : String(clientDataRaw));
    if (parsed && typeof parsed.challenge === 'string' && parsed.challenge) {
      challenge = parsed.challenge;
    }
  } catch {
    // Let WebAuthn verifier report INVALID_CLIENT_DATA if malformed
  }
  return challenge;
}

function isAllowedWebAuthnRpId(rpId) {
  return typeof rpId === 'string' && ALLOWED_RP_IDS.has(rpId);
}

function isAllowedPkceRedirect(clientKind, redirectUri) {
  if (typeof redirectUri !== 'string' || redirectUri.length < 8 || redirectUri.length > 512) return false;
  if (clientKind === 'web') {
    const publicOrigin = process.env.PUBLIC_WEB_ORIGIN?.trim().replace(/\/+$/, '');
    if (publicOrigin && (redirectUri === publicOrigin || redirectUri.startsWith(`${publicOrigin}/`))) {
      return true;
    }
    return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?(\/.*)?$/.test(redirectUri);
  }
  if (clientKind === 'desktop' || clientKind === 'android') {
    if (/^manfund:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=-]+$/.test(redirectUri)) return true;
    return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?(\/.*)?$/.test(redirectUri);
  }
  return false;
}

function mapPgError(err) {
  const msg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';
  if (code === '28P01' || msg.includes('PKCE_INVALID')) return [401, { error: 'INVALID_PKCE_GRANT' }];
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (
    msg.includes('PRIVILEGED_CAPABILITY_REQUIRED') ||
    msg.includes('MFA_STEP_UP_REQUIRED') ||
    msg.includes('SCOPE_ESCALATION_DENIED') ||
    msg.includes('SYSTEM_SCHEME_PROTECTED') ||
    msg.includes('SELF_OVERRIDE_FORBIDDEN') ||
    msg.includes('DEVICE_GROUP_FORBIDDEN') ||
    msg.includes('TARGET_NOT_LINKED') ||
    msg.includes('TARGET_SESSION_EXPIRED') ||
    msg.includes('EXTERNAL_IDENTITY_EXPIRED') ||
    msg.includes('CREDENTIAL_NOT_FOUND') ||
    msg.includes('ACCOUNT_INACTIVE') ||
    msg.includes('FORBIDDEN') ||
    code === '42501'
  ) {
    const safeMsg = /^[A-Z0-9_]{3,64}$/.test(msg) ? msg : 'FORBIDDEN';
    return [403, { error: safeMsg }];
  }
  if (msg.includes('_NOT_FOUND')) {
    const safeMsg = /^[A-Z0-9_]{3,64}$/.test(msg) ? msg : 'NOT_FOUND';
    return [404, { error: safeMsg }];
  }
  if (code === '23P01' || msg.includes('POLICY_IN_USE')) return [409, { error: 'POLICY_IN_USE' }];
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (code === '23503') return [400, { error: 'REFERENCE_NOT_FOUND' }];
  if (code === '23514' || code === '22023' || code === '22P02') {
    const safeMsg = /^[A-Z0-9_]{3,64}$/.test(msg) ? msg : 'CONSTRAINT_VIOLATION';
    return [400, { error: safeMsg }];
  }
  return null;
}

async function isGovernanceOperator(client, actorId) {
  const { rows: [row] } = await client.query('SELECT mf_identity.is_governance_operator($1) AS ok', [actorId]);
  return Boolean(row?.ok);
}

async function hasFreshMfa(client, bearer) {
  const { rows: [row] } = await client.query(
    `SELECT EXISTS (
       SELECT 1
       FROM mf_identity.session s
       JOIN mf_identity.mfa_assertion m
         ON m.session_id = s.id AND m.account_id = s.account_id
        AND m.issuer = s.issuer AND m.subject = s.subject AND m.audience = s.audience
       WHERE s.token_sha256 = $1
         AND m.revoked_at IS NULL
         AND m.verified_at BETWEEN pg_catalog.clock_timestamp() - interval '5 minutes' AND pg_catalog.clock_timestamp()
         AND m.expires_at > pg_catalog.clock_timestamp()
         AND m.amr && ARRAY['totp', 'otp', 'mfa']
     ) AS ok`,
    [bearer],
  );
  return Boolean(row?.ok);
}

function validatePropertyValue(valueType, options, val) {
  if (val === undefined) return false;
  switch (valueType) {
    case 'text':
      return typeof val === 'string' && val.trim().length <= 500;
    case 'number':
      return typeof val === 'number' && Number.isFinite(val);
    case 'boolean':
      return typeof val === 'boolean';
    case 'select':
      return typeof val === 'string' && (options.length === 0 || options.includes(val));
    case 'multi_select':
      return Array.isArray(val) && val.length <= 50 && val.every(x => typeof x === 'string' && (options.length === 0 || options.includes(x)));
    case 'url': {
      if (typeof val !== 'string' || val.length > 512) return false;
      try {
        const u = new URL(val);
        return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

export async function postgresSuperset(
  pool,
  { route, method, body = {}, token, params = new URLSearchParams(), remoteIp = '127.0.0.1', deviceGroupId, origin } = {},
) {
  const normalizedIp = normalizeRemoteIp(remoteIp);

  // Public exempt route (no DB/CIDR)
  if (route === 'metrics' && method === 'GET') {
    const text = pool
      ? await collectPrometheusMetricsText(pool)
      : formatPrometheusMetrics([
          { name: 'manfund_up', type: 'gauge', help: 'MAN-FUND API process up', value: 1 },
          { name: 'manfund_adr012_enabled', type: 'gauge', help: 'ADR-012 financial execution disabled', value: 0 },
          { name: 'manfund_federation_enabled', type: 'gauge', help: 'Federation gate disabled', value: 0 },
        ]);
    return [200, text, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' }];
  }

  // Stateless routes when pool is absent (unit tests); when pool is present, CIDR middleware runs first.
  if (!pool) {
    if (route === 'safelink/inspect' && method === 'POST') {
      return [200, inspectSafeLink(body.url)];
    }
    if (route === 'future-ports/probe' && method === 'POST') {
      const portName = String(body.port || 'PaymentEscrowPort');
      const ports = createFutureDisabledPorts();
      const port = Object.hasOwn(ports, portName) ? ports[portName] : ports.PaymentEscrowPort;
      const firstMethod = Object.keys(port)[0];
      try {
        await port[firstMethod]({});
      } catch (err) {
        if (err instanceof DisabledPortError) {
          return [403, { error: err.code, code: err.code, port: err.portName, method: err.methodName }];
        }
        throw err;
      }
    }
    return unavailable;
  }

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '3s'");

    // Enforce CIDR access rules on every non-exempt /api/v1/superset/* route
    if (route !== 'openapi.json') {
      const cidrScope = getCidrScope(route);
      const { rows: [ipCheck] } = await client.query(
        'SELECT mf_identity.is_ip_allowed($1::inet, $2) AS allowed',
        [normalizedIp, cidrScope],
      );
      if (!ipCheck?.allowed) {
        await client.query('ROLLBACK');
        return [403, { error: 'IP_BLOCKED', scope: cidrScope }];
      }
    }

    if (route === 'safelink/inspect' && method === 'POST') {
      await client.query('COMMIT');
      return [200, inspectSafeLink(body.url)];
    }

    if (route === 'future-ports/probe' && method === 'POST') {
      const portName = String(body.port || 'PaymentEscrowPort');
      const ports = createFutureDisabledPorts();
      const port = Object.hasOwn(ports, portName) ? ports[portName] : ports.PaymentEscrowPort;
      const firstMethod = Object.keys(port)[0];
      try {
        await port[firstMethod]({});
      } catch (err) {
        if (err instanceof DisabledPortError) {
          await client.query('COMMIT');
          return [403, { error: err.code, code: err.code, port: err.portName, method: err.methodName }];
        }
        throw err;
      }
    }

    // Public catalog/gate reads (still under mf_auth RLS)
    if (route === 'federation/gates' && method === 'GET') {
      const { rows } = await client.query('SELECT gate_key, enabled, reason FROM mf_platform.federation_gate ORDER BY gate_key');
      await client.query('COMMIT');
      return [200, { gates: rows }];
    }
    if (route === 'podcasts' && method === 'GET') {
      const { rows } = await client.query(
        'SELECT id, slug, title, feed_url, monetization_enabled, published, created_at FROM mf_events.podcast_show WHERE published = true ORDER BY created_at DESC LIMIT 50',
      );
      await client.query('COMMIT');
      return [200, { shows: rows }];
    }
    if (route === 'articles' && method === 'GET') {
      const { rows } = await client.query(
        `SELECT id, author_id, slug, title, summary, body_markdown, ai_disclosure_level, status, published_at
         FROM mf_community.article WHERE status = 'PUBLISHED' ORDER BY published_at DESC NULLS LAST LIMIT 50`,
      );
      await client.query('COMMIT');
      return [200, { articles: rows.map(r => ({ ...r, html: renderSafeMarkdown(r.body_markdown) })) }];
    }

    // Public passkey login challenge & verification (unauthenticated)
    if (route === 'passkeys/login/challenge' && method === 'POST') {
      const rpId = String(body.rpId || 'localhost');
      const origin = String(body.origin || 'http://127.0.0.1:3000');
      let issued;
      try {
        issued = issuePasskeyChallenge({
          rpId,
          origin,
          allowedRpIds: [...ALLOWED_RP_IDS],
          allowedOrigins: getAllowedOrigins(),
        });
      } catch (err) {
        throw new Denied(err.message, 400);
      }
      await client.query(
        'SELECT mf_identity.issue_passkey_login_challenge($1, $2, $3, $4) AS id',
        [issued.challengeSha256, issued.rpId, issued.origin, issued.expiresAt],
      );
      await client.query('COMMIT');
      return [201, { challenge: issued.challenge, rpId: issued.rpId, origin: issued.origin, expiresAt: issued.expiresAt }];
    }

    if (route === 'passkeys/login/verify' && method === 'POST') {
      const credentialId = String(body.credentialId || '');
      if (!credentialId) {
        await client.query('COMMIT');
        return [400, { error: 'CREDENTIAL_ID_REQUIRED' }];
      }
      const clientDataRaw = resolveClientDataRaw(body);
      const clientChallenge = extractChallengeFromClientData(clientDataRaw, body.challenge);
      if (!clientChallenge) {
        await client.query('COMMIT');
        return [400, { error: 'CHALLENGE_MISSING' }];
      }
      const challengeSha256 = digest(clientChallenge);
      // lookup_passkey_for_login atomically consumes the challenge even if verification fails below!
      const { rows: [lookupRow] } = await client.query(
        'SELECT mf_identity.lookup_passkey_for_login($1, $2) AS res',
        [credentialId, challengeSha256],
      );
      const lookup = lookupRow?.res;
      if (!lookup?.found) {
        await client.query('COMMIT');
        return [401, { error: lookup?.reason || 'CREDENTIAL_NOT_FOUND' }];
      }

      const verdict = verifyPasskeyAssertion({
        challenge: typeof body.challenge === 'string' ? body.challenge : undefined,
        expectedChallengeSha256: challengeSha256,
        expectedOrigin: lookup.origin,
        expectedRpId: lookup.rpId,
        clientDataJson: clientDataRaw,
        authenticatorData: body.authenticatorData,
        signatureBase64Url: body.signature ?? body.signatureBase64Url,
        publicKeySpkiPem: lookup.publicKeySpki,
        algorithm: lookup.algorithm,
        previousSignCount: Number(lookup.signCount ?? 0),
        requireUserVerification: true,
      });

      if (!verdict.ok) {
        // Commit challenge consumption so failed assertion challenges cannot be replayed
        await client.query('COMMIT');
        return [verdict.reason === 'SIGN_COUNT_REGRESSION' ? 400 : 401, { error: verdict.reason }];
      }

      const newToken = randomBytes(24).toString('base64url');
      const { rows: [completed] } = await client.query(
        'SELECT mf_identity.complete_passkey_login($1, $2, $3, $4) AS res',
        [
          lookup.credentialUuid,
          verdict.nextSignCount,
          String(body.deviceId || 'passkey-web').slice(0, 80),
          digest(newToken),
        ],
      );
      const loginRes = completed.res;
      await client.query(`SELECT pg_catalog.set_config('manfund.account_id', $1, true)`, [loginRes.accountId]);
      const { rows: [profileInfo] } = await client.query(
        `SELECT h.handle_canonical AS handle, COALESCE(p.stage_name, h.handle_canonical, 'Creator') AS stage_name
         FROM mf_identity.account a
         LEFT JOIN mf_profile.handle_reservation h ON h.account_id = a.id
         LEFT JOIN mf_profile.person_profile p ON p.account_id = a.id
         WHERE a.id = $1`,
        [loginRes.accountId],
      );
      await client.query('COMMIT');
      return [200, {
        account: {
          accountId: loginRes.accountId,
          handle: profileInfo?.handle ?? null,
          stageName: profileInfo?.stage_name ?? 'Creator',
        },
        session: {
          sessionId: loginRes.sessionId,
          token: newToken,
          expiresAt: loginRes.expiresAt,
          epoch: loginRes.epoch,
        },
      }];
    }

    // Public PKCE S256 token exchange (unauthenticated — authorization code + verifier is proof)
    if (route === 'oauth/pkce/token' && method === 'POST') {
      const code = typeof body.code === 'string' ? body.code : '';
      const codeVerifier = typeof body.codeVerifier === 'string' ? body.codeVerifier : '';
      const redirectUri = typeof body.redirectUri === 'string' ? body.redirectUri : '';
      if (!code || !codeVerifier || !redirectUri) {
        await client.query('ROLLBACK');
        return [401, { error: 'INVALID_PKCE_GRANT' }];
      }
      const newToken = randomBytes(24).toString('base64url');
      const { rows: [exchanged] } = await client.query(
        'SELECT mf_identity.exchange_pkce_code($1, $2, $3, $4, $5) AS res',
        [digest(code), codeVerifier, redirectUri, String(body.deviceId || 'pkce-client').slice(0, 80), digest(newToken)],
      );
      const res = exchanged.res;
      await client.query('COMMIT');
      return [200, {
        accountId: res.accountId,
        clientKind: res.clientKind,
        session: {
          sessionId: res.sessionId,
          token: newToken,
          expiresAt: res.expiresAt,
          epoch: res.epoch,
        },
      }];
    }

    // All remaining routes require an active authenticated session bound to RLS manfund.account_id
    if (!token) throw new Denied('SESSION_REQUIRED', 401);
    const bearer = digest(token);
    let actorId;
    try {
      const { rows: [actor] } = await client.query('SELECT mf_engagements.require_active_actor($1) AS id', [bearer]);
      actorId = actor?.id;
    } catch {
      throw new Denied('SESSION_REQUIRED', 401);
    }
    if (!actorId) throw new Denied('SESSION_REQUIRED', 401);
    await client.query(`SELECT pg_catalog.set_config('manfund.account_id', $1, true)`, [actorId]);

    const result = await dispatchAuthed(client, { actorId, bearer, route, method, body, params, deviceGroupId, origin });
    await client.query('COMMIT');
    return result;
  } catch (err) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
    }
    if (err instanceof Denied) return [err.status, { error: err.message }];
    const mapped = mapPgError(err);
    if (mapped) return mapped;
    return unavailable;
  } finally {
    client?.release(discard);
  }
}

async function dispatchAuthed(client, { actorId, bearer, route, method, body, params, deviceGroupId, origin }) {
  // ── R1: Passkeys ────────────────────────────────────────────────────────────
  if (route === 'passkeys' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT id, credential_id, algorithm, sign_count, label, transports, aaguid, device_type, backed_up, created_at, last_used_at, revoked_at
       FROM mf_identity.webauthn_credential
       ORDER BY created_at DESC`,
    );
    return [200, { credentials: rows }];
  }

  if (route === 'passkeys/challenge' && method === 'POST') {
    const purpose = body.purpose === 'assert' ? 'assert' : 'register';
    const rpId = String(body.rpId || 'localhost');
    const origin = String(body.origin || 'http://127.0.0.1:3000');
    let issued;
    try {
      issued = issuePasskeyChallenge({
        rpId,
        origin,
        allowedRpIds: [...ALLOWED_RP_IDS],
        allowedOrigins: getAllowedOrigins(),
      });
    } catch (err) {
      throw new Denied(err.message, 400);
    }
    await client.query(
      `INSERT INTO mf_identity.passkey_challenge (account_id, purpose, challenge_sha256, rp_id, origin, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [actorId, purpose, issued.challengeSha256, issued.rpId, issued.origin, issued.expiresAt],
    );
    return [201, { challenge: issued.challenge, rpId: issued.rpId, origin: issued.origin, expiresAt: issued.expiresAt }];
  }

  if (route === 'passkeys/register' && method === 'POST') {
    const clientDataRaw = resolveClientDataRaw(body);
    const clientChallenge = extractChallengeFromClientData(clientDataRaw, body.challenge);
    if (!clientChallenge) return [400, { error: 'CHALLENGE_MISSING' }];
    const challengeSha256 = digest(clientChallenge);

    const { rows: [chal] } = await client.query(
      `UPDATE mf_identity.passkey_challenge
       SET consumed_at = pg_catalog.clock_timestamp()
       WHERE account_id = $1
         AND purpose = 'register'
         AND challenge_sha256 = $2
         AND consumed_at IS NULL
         AND expires_at > pg_catalog.clock_timestamp()
       RETURNING rp_id, origin, challenge_sha256`,
      [actorId, challengeSha256],
    );
    if (!chal) return [400, { error: 'CHALLENGE_INVALID_OR_EXPIRED' }];
    if (!isAllowedWebAuthnRpId(chal.rp_id)) return [400, { error: 'INVALID_WEBAUTHN_RP_ID' }];

    const verdict = verifyPasskeyRegistration({
      challenge: typeof body.challenge === 'string' ? body.challenge : undefined,
      expectedChallengeSha256: chal.challenge_sha256,
      expectedOrigin: chal.origin,
      expectedRpId: chal.rp_id,
      clientDataJson: clientDataRaw,
      attestationObjectBase64Url: body.attestationObjectBase64Url ?? body.attestationObject,
      requireUserVerification: false,
    });
    if (!verdict.ok) {
      return [400, { error: verdict.reason }];
    }

    const rawLabel = String(body.label || 'Passkey').trim();
    const label = rawLabel.length >= 2 ? rawLabel.slice(0, 80) : 'Passkey';
    const validTransports = new Set(['internal', 'usb', 'nfc', 'ble', 'hybrid']);
    const transports = Array.isArray(body.transports)
      ? body.transports.map(String).filter(t => validTransports.has(t))
      : [];
    const finalTransports = transports.length > 0 ? transports : ['internal'];

    const { rows: [cred] } = await client.query(
      `INSERT INTO mf_identity.webauthn_credential (
         account_id, credential_id, public_key_spki, algorithm, sign_count, label, transports, aaguid, device_type, backed_up
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, credential_id, algorithm, sign_count, label, transports, aaguid, device_type, backed_up, created_at`,
      [
        actorId,
        verdict.credentialId,
        verdict.publicKeySpkiPem,
        verdict.algorithm,
        verdict.signCount,
        label,
        finalTransports,
        verdict.aaguid,
        verdict.deviceType,
        verdict.backedUp,
      ],
    );
    return [201, { credential: cred }];
  }

  if (route === 'passkeys/assert' && method === 'POST') {
    const credentialId = String(body.credentialId || '');
    if (!credentialId) return [400, { error: 'CREDENTIAL_ID_REQUIRED' }];
    const clientDataRaw = resolveClientDataRaw(body);
    const clientChallenge = extractChallengeFromClientData(clientDataRaw, body.challenge);
    if (!clientChallenge) return [400, { error: 'CHALLENGE_MISSING' }];
    const challengeSha256 = digest(clientChallenge);

    const { rows: [chal] } = await client.query(
      `UPDATE mf_identity.passkey_challenge
       SET consumed_at = pg_catalog.clock_timestamp()
       WHERE account_id = $1
         AND purpose = 'assert'
         AND challenge_sha256 = $2
         AND consumed_at IS NULL
         AND expires_at > pg_catalog.clock_timestamp()
       RETURNING rp_id, origin, challenge_sha256`,
      [actorId, challengeSha256],
    );
    if (!chal) return [401, { error: 'CHALLENGE_INVALID_OR_EXPIRED' }];

    const { rows: [cred] } = await client.query(
      `SELECT id, credential_id, public_key_spki, algorithm, sign_count, revoked_at
       FROM mf_identity.webauthn_credential
       WHERE account_id = $1 AND credential_id = $2
       FOR UPDATE`,
      [actorId, credentialId],
    );
    if (!cred || cred.revoked_at) {
      // Commit consumed_at even on missing/revoked credential
      return [401, { error: cred ? 'CREDENTIAL_REVOKED' : 'CREDENTIAL_NOT_FOUND' }];
    }

    const verdict = verifyPasskeyAssertion({
      challenge: typeof body.challenge === 'string' ? body.challenge : undefined,
      expectedChallengeSha256: chal.challenge_sha256,
      expectedOrigin: chal.origin,
      expectedRpId: chal.rp_id,
      clientDataJson: clientDataRaw,
      authenticatorData: body.authenticatorData,
      signatureBase64Url: body.signature ?? body.signatureBase64Url,
      publicKeySpkiPem: cred.public_key_spki,
      algorithm: cred.algorithm,
      previousSignCount: Number(cred.sign_count ?? 0),
      requireUserVerification: true,
    });
    if (!verdict.ok) {
      // Commit consumed_at even when assertion verification fails
      return [verdict.reason === 'SIGN_COUNT_REGRESSION' ? 400 : 401, { error: verdict.reason }];
    }

    const { rows: [updated] } = await client.query(
      `UPDATE mf_identity.webauthn_credential
       SET sign_count = $2, last_used_at = pg_catalog.clock_timestamp()
       WHERE id = $1
       RETURNING id, credential_id, sign_count, last_used_at`,
      [cred.id, verdict.nextSignCount],
    );
    return [200, { verified: true, credential: updated, userVerified: verdict.userVerified }];
  }

  if (route === 'passkeys/revoke' && method === 'POST') {
    const rawId = String(body.credentialId || body.id || '').trim();
    if (!rawId) throw new Denied('CREDENTIAL_ID_REQUIRED', 400);
    const isUuid = UUID_RE.test(rawId);
    const { rows: [revoked] } = await client.query(
      `UPDATE mf_identity.webauthn_credential
       SET revoked_at = pg_catalog.clock_timestamp()
       WHERE account_id = $1
         AND revoked_at IS NULL
         AND (${isUuid ? 'id = $2::uuid OR credential_id = $3' : 'credential_id = $2'})
       RETURNING id, credential_id, revoked_at`,
      isUuid ? [actorId, rawId, rawId] : [actorId, rawId],
    );
    if (!revoked) throw new Denied('CREDENTIAL_NOT_FOUND', 404);
    return [200, { revoked: true, credential: revoked }];
  }

  // ── R1: Multi-Account Switcher ──────────────────────────────────────────────
  if (route === 'sessions/accounts' && method === 'GET') {
    const rawDg = deviceGroupId || params.get('deviceGroupId');
    if (!rawDg) {
      return [200, { deviceGroupId: null, accounts: [] }];
    }
    const dg = asUuid(rawDg, 'device_group_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_identity.list_switchable_accounts($1, $2::uuid) AS accounts',
      [bearer, dg],
    );
    return [200, { deviceGroupId: dg, accounts: row?.accounts || [] }];
  }

  if (route === 'sessions/link' && method === 'POST') {
    const rawDg = body.deviceGroupId ?? deviceGroupId;
    const dg = rawDg ? asUuid(rawDg, 'device_group_id') : null;
    const { rows: [row] } = await client.query(
      'SELECT mf_identity.link_session_to_device_group($1, $2::uuid) AS res',
      [bearer, dg],
    );
    return [200, row.res];
  }

  if (route === 'sessions/switch' && method === 'POST') {
    const dg = asUuid(body.deviceGroupId || deviceGroupId, 'device_group_id');
    const targetAccountId = asUuid(body.targetAccountId, 'target_account_id');
    const newToken = randomBytes(24).toString('base64url');
    const { rows: [row] } = await client.query(
      'SELECT mf_identity.switch_device_account($1, $2::uuid, $3::uuid, $4) AS res',
      [bearer, dg, targetAccountId, digest(newToken)],
    );
    const res = row.res;
    return [200, {
      switched: true,
      deviceGroupId: dg,
      accountId: res.accountId,
      handle: res.handle,
      stageName: res.stageName,
      session: {
        sessionId: res.sessionId,
        token: newToken,
        expiresAt: res.expiresAt,
        epoch: res.epoch,
      },
    }];
  }

  if (route === 'sessions/unlink' && method === 'POST') {
    const rawDg = body.deviceGroupId ?? deviceGroupId;
    const dg = rawDg ? asUuid(rawDg, 'device_group_id') : null;
    const targetAccountId = body.targetAccountId ? asUuid(body.targetAccountId, 'target_account_id') : actorId;
    const { rows: [row] } = await client.query(
      'SELECT mf_identity.unlink_device_account($1, $2::uuid, $3::uuid) AS res',
      [bearer, dg, targetAccountId],
    );
    return [200, { unlinked: true, remainingCount: Number(row?.res?.remainingCount ?? 0) }];
  }

  // ── R1: PKCE S256 (Authenticated) ───────────────────────────────────────────
  if (route === 'oauth/pkce/clients' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT id, client_kind, challenge_method, redirect_uri, expires_at, consumed_at, created_at
       FROM mf_identity.pkce_exchange
       ORDER BY created_at DESC
       LIMIT 50`,
    );
    return [200, { exchanges: rows }];
  }

  if (route === 'oauth/pkce/authorize' && method === 'POST') {
    const clientKind = String(body.clientKind || '');
    if (!['web', 'desktop', 'android'].includes(clientKind)) {
      throw new Denied('INVALID_CLIENT_KIND', 400);
    }
    const challengeMethod = String(body.challengeMethod || 'S256');
    if (challengeMethod !== 'S256') {
      throw new Denied('INVALID_CHALLENGE_METHOD', 400);
    }
    const codeChallenge = String(body.codeChallenge || '');
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
      throw new Denied('INVALID_CODE_CHALLENGE', 400);
    }
    const redirectUri = String(body.redirectUri || '');
    if (!isAllowedPkceRedirect(clientKind, redirectUri)) {
      throw new Denied('INVALID_REDIRECT_URI', 400);
    }
    const code = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const { rows: [row] } = await client.query(
      `INSERT INTO mf_identity.pkce_exchange (
         account_id, client_kind, code_sha256, code_challenge, challenge_method, redirect_uri, expires_at
       ) VALUES ($1, $2, $3, $4, 'S256', $5, $6)
       RETURNING id, client_kind, redirect_uri, expires_at`,
      [actorId, clientKind, digest(code), codeChallenge, redirectUri, expiresAt],
    );
    return [201, {
      id: row.id,
      code,
      clientKind: row.client_kind,
      redirectUri: row.redirect_uri,
      expiresAt: row.expires_at,
    }];
  }

  // ── R2: RBAC Schemes & User Groups ──────────────────────────────────────────
  if (route === 'rbac/schemes' && method === 'GET') {
    const { rows: schemes } = await client.query(
      `SELECT id, slug, display_name, scope, permissions, permission_mask, position, require_2fa, is_system, created_at, updated_at
       FROM mf_identity.rbac_scheme
       ORDER BY position DESC, slug ASC`,
    );
    const { rows: assignments } = await client.query(
      `SELECT id, scheme_id, subject_type, subject_id, scope_type, scope_id, assigned_by, expires_at, revoked_at, created_at
       FROM mf_identity.rbac_assignment
       ORDER BY created_at DESC
       LIMIT 200`,
    );
    return [200, {
      schemes: schemes.map(s => ({
        ...s,
        permission_mask: Number(s.permission_mask ?? 0),
        decodedPermissions: decodePermissionsMask(s.permission_mask ?? 0),
      })),
      assignments,
      flags: PERMISSION_KEYS,
      categories: PERMISSION_CATEGORIES,
    }];
  }

  if (route === 'rbac/schemes' && method === 'POST') {
    const op = String(body.op || (body.id ? 'update' : 'create')).toUpperCase();
    if (!['CREATE', 'UPDATE', 'DELETE'].includes(op)) {
      throw new Denied('INVALID_OP', 400);
    }
    if (op === 'DELETE') {
      const id = asUuid(body.id || body.schemeId, 'scheme_id');
      const { rows: [res] } = await client.query(
        'SELECT mf_identity.manage_rbac_scheme($1, $2, $3::jsonb) AS res',
        [bearer, 'DELETE', JSON.stringify({ id })],
      );
      return [200, res.res];
    }

    const isGov = await isGovernanceOperator(client, actorId);
    const has2fa = await hasFreshMfa(client, bearer);
    if (!isGov) throw new Denied('PRIVILEGED_CAPABILITY_REQUIRED', 403);
    if (!has2fa) throw new Denied('MFA_STEP_UP_REQUIRED', 403);

    let existing = null;
    if (op === 'UPDATE') {
      const id = asUuid(body.id, 'scheme_id');
      const { rows: [found] } = await client.query('SELECT * FROM mf_identity.rbac_scheme WHERE id = $1', [id]);
      if (!found) throw new Denied('SCHEME_NOT_FOUND', 404);
      existing = found;
    }

    const validated = validateRoleMutation({
      isGovernanceRoot: isGov,
      actorHas2fa: has2fa,
      targetRole: body,
      existingTargetRole: existing,
    });
    if (!validated.ok) {
      const status = (
        validated.reason === 'MFA_REQUIRED' ||
        validated.reason === 'DANGEROUS_DEFAULT_PERMISSIONS' ||
        validated.reason.includes('FORBIDDEN') ||
        validated.reason.includes('DENIED')
      ) ? 403 : 400;
      throw new Denied(validated.reason, status);
    }

    const payload = {
      ...body,
      permissionMask: validated.mask,
      permissions: validated.permissions,
      position: validated.position,
      require2fa: validated.require2fa,
    };
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_rbac_scheme($1, $2, $3::jsonb) AS res',
      [bearer, op, JSON.stringify(payload)],
    );
    return [op === 'CREATE' ? 201 : 200, { scheme: res.res }];
  }

  if (route === 'rbac/assign' && method === 'POST') {
    const op = String(body.op || 'assign').toUpperCase();
    if (!['ASSIGN', 'REVOKE'].includes(op)) throw new Denied('INVALID_OP', 400);
    if (op === 'ASSIGN') {
      asUuid(body.schemeId, 'scheme_id');
      asUuid(body.subjectId, 'subject_id');
      if (!['account', 'group'].includes(String(body.subjectType || ''))) {
        throw new Denied('INVALID_SUBJECT_TYPE', 400);
      }
      if (!['system', 'org', 'project', 'channel'].includes(String(body.scopeType || 'system'))) {
        throw new Denied('INVALID_SCOPE_TYPE', 400);
      }
      if (body.scopeId) asUuid(body.scopeId, 'scope_id');
    } else {
      asUuid(body.id || body.assignmentId, 'assignment_id');
    }
    const payload = op === 'REVOKE' ? { id: body.id || body.assignmentId } : body;
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_rbac_assignment($1, $2, $3::jsonb) AS res',
      [bearer, op, JSON.stringify(payload)],
    );
    return [op === 'ASSIGN' ? 201 : 200, { assignment: res.res }];
  }

  if (route === 'groups' && method === 'GET') {
    const { rows: groups } = await client.query(
      'SELECT id, slug, display_name, owner_id, allow_mention, created_at FROM mf_identity.user_group ORDER BY created_at DESC LIMIT 100',
    );
    const { rows: members } = await client.query(
      'SELECT group_id, account_id, added_by, created_at FROM mf_identity.user_group_member ORDER BY created_at DESC LIMIT 500',
    );
    return [200, { groups, members }];
  }

  if (route === 'groups' && method === 'POST') {
    const displayName = String(body.displayName || '').trim();
    if (displayName.length < 2 || displayName.length > 100) throw new Denied('INVALID_DISPLAY_NAME', 400);
    const allowMention = body.allowMention !== undefined ? Boolean(body.allowMention) : true;
    if (body.id) {
      const id = asUuid(body.id, 'group_id');
      const { rows: [existing] } = await client.query('SELECT owner_id FROM mf_identity.user_group WHERE id = $1', [id]);
      if (!existing) throw new Denied('GROUP_NOT_FOUND', 404);
      if (existing.owner_id !== actorId) throw new Denied('FORBIDDEN', 403);
      const { rows: [updated] } = await client.query(
        `UPDATE mf_identity.user_group SET display_name = $2, allow_mention = $3
         WHERE id = $1 AND owner_id = $4
         RETURNING id, slug, display_name, owner_id, allow_mention, created_at`,
        [id, displayName, allowMention, actorId],
      );
      return [200, { group: updated }];
    }
    const slug = String(body.slug || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(slug)) throw new Denied('INVALID_GROUP_SLUG', 400);
    const { rows: [created] } = await client.query(
      `INSERT INTO mf_identity.user_group (slug, display_name, owner_id, allow_mention)
       VALUES ($1, $2, $3, $4)
       RETURNING id, slug, display_name, owner_id, allow_mention, created_at`,
      [slug, displayName, actorId, allowMention],
    );
    return [201, { group: created }];
  }

  if (route === 'groups/members' && method === 'POST') {
    const groupId = asUuid(body.groupId, 'group_id');
    const targetAccountId = asUuid(body.accountId, 'account_id');
    const action = String(body.action || '');
    if (!['add', 'remove'].includes(action)) throw new Denied('INVALID_ACTION', 400);
    const { rows: [grp] } = await client.query('SELECT owner_id FROM mf_identity.user_group WHERE id = $1', [groupId]);
    if (!grp) throw new Denied('GROUP_NOT_FOUND', 404);
    if (grp.owner_id !== actorId) throw new Denied('FORBIDDEN', 403);

    if (action === 'add') {
      await client.query(
        `INSERT INTO mf_identity.user_group_member (group_id, account_id, added_by)
         VALUES ($1, $2, $3) ON CONFLICT (group_id, account_id) DO NOTHING`,
        [groupId, targetAccountId, actorId],
      );
    } else {
      await client.query(
        'DELETE FROM mf_identity.user_group_member WHERE group_id = $1 AND account_id = $2',
        [groupId, targetAccountId],
      );
    }
    return [200, { ok: true, groupId, accountId: targetAccountId, action }];
  }

  if (route === 'groups/delete' && method === 'POST') {
    const groupId = asUuid(body.groupId || body.id, 'group_id');
    const { rows: [grp] } = await client.query('SELECT owner_id FROM mf_identity.user_group WHERE id = $1', [groupId]);
    if (!grp) throw new Denied('GROUP_NOT_FOUND', 404);
    if (grp.owner_id !== actorId) throw new Denied('FORBIDDEN', 403);
    await client.query('DELETE FROM mf_identity.user_group WHERE id = $1 AND owner_id = $2', [groupId, actorId]);
    return [200, { deleted: true, groupId }];
  }

  // ── R2: ABAC Policies & Decisions ───────────────────────────────────────────
  if (route === 'abac/evaluate' && method === 'POST') {
    const resourceType = String(body.resourceType || 'project');
    if (!['project', 'vault', 'channel', 'document', 'admin'].includes(resourceType)) {
      throw new Denied('INVALID_RESOURCE_TYPE', 400);
    }
    const { rows } = await client.query(
      'SELECT name, priority, effect, conditions, enabled FROM mf_identity.abac_policy WHERE resource_type = $1 AND enabled = true',
      [resourceType],
    );
    return [200, evaluateAbacPolicies(rows, body.context && typeof body.context === 'object' ? body.context : {})];
  }

  if (route === 'abac/policies' && method === 'GET') {
    const isGov = await isGovernanceOperator(client, actorId);
    const { rows: policies } = await client.query(
      `SELECT id, name, resource_type, effect, priority, conditions, enabled, created_by,
              policy_type, scope, scope_id, imports, actions, created_at, updated_at
       FROM mf_identity.abac_policy
       ORDER BY priority ASC, created_at DESC`,
    );
    const { rows: assignments } = await client.query(
      `SELECT id, policy_id, resource_type, resource_id, assigned_by, created_at
       FROM mf_identity.abac_policy_assignment
       ORDER BY created_at DESC LIMIT 200`,
    );
    const processed = policies.map(p => (
      isGov ? p : redactPolicyExpressions(p, { isSystemAdmin: false, maskAttributes: true, callerAttrs: {} })
    ));
    return [200, { policies: processed, assignments, isSystemAdmin: isGov }];
  }

  if (route === 'abac/policies' && method === 'POST') {
    const op = body.id && body.op !== 'create' ? 'UPDATE' : 'CREATE';
    let payload = { ...body };
    if (op === 'UPDATE') {
      const id = asUuid(body.id, 'policy_id');
      const { rows: [stored] } = await client.query('SELECT * FROM mf_identity.abac_policy WHERE id = $1', [id]);
      if (!stored) throw new Denied('POLICY_NOT_FOUND', 404);
      payload = preserveSystemManagedFields(stored, payload);
      payload.id = id;
    } else {
      const name = String(body.name || '').trim();
      if (name.length < 3 || name.length > 120) throw new Denied('INVALID_POLICY_NAME', 400);
      if (!['project', 'vault', 'channel', 'document', 'admin'].includes(String(body.resourceType || 'project'))) {
        throw new Denied('INVALID_RESOURCE_TYPE', 400);
      }
      if (!['ALLOW', 'DENY'].includes(String(body.effect || 'DENY'))) {
        throw new Denied('INVALID_POLICY_EFFECT', 400);
      }
    }
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_abac_policy($1, $2, $3::jsonb) AS res',
      [bearer, op, JSON.stringify(payload)],
    );
    return [op === 'CREATE' ? 201 : 200, { policy: res.res }];
  }

  if (route === 'abac/policies/delete' && method === 'POST') {
    const id = asUuid(body.id || body.policyId, 'policy_id');
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_abac_policy($1, $2, $3::jsonb) AS res',
      [bearer, 'DELETE', JSON.stringify({ id })],
    );
    return [200, res.res];
  }

  if (route === 'abac/policies/assign' && method === 'POST') {
    const policyId = asUuid(body.policyId, 'policy_id');
    if (Array.isArray(body.imports)) {
      const imports = body.imports.map(id => asUuid(id, 'import_policy_id'));
      const { rows: [res] } = await client.query(
        'SELECT mf_identity.manage_abac_policy($1, $2, $3::jsonb) AS res',
        [bearer, 'SET_IMPORTS', JSON.stringify({ policyId, imports })],
      );
      return [200, { policy: res.res }];
    }
    const resourceType = String(body.resourceType || '');
    if (!['project', 'vault', 'channel', 'document', 'admin'].includes(resourceType)) {
      throw new Denied('INVALID_RESOURCE_TYPE', 400);
    }
    const resourceId = asUuid(body.resourceId, 'resource_id');
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_abac_policy($1, $2, $3::jsonb) AS res',
      [bearer, 'ASSIGN', JSON.stringify({ policyId, resourceType, resourceId })],
    );
    return [200, { assignment: res.res }];
  }

  if (route === 'abac/policies/unassign' && method === 'POST') {
    const policyId = asUuid(body.policyId, 'policy_id');
    const resourceType = String(body.resourceType || '');
    if (!['project', 'vault', 'channel', 'document', 'admin'].includes(resourceType)) {
      throw new Denied('INVALID_RESOURCE_TYPE', 400);
    }
    const resourceId = asUuid(body.resourceId, 'resource_id');
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_abac_policy($1, $2, $3::jsonb) AS res',
      [bearer, 'UNASSIGN', JSON.stringify({ policyId, resourceType, resourceId })],
    );
    return [200, res.res];
  }

  if (route === 'abac/policies/simulate' && method === 'POST') {
    const isGov = await isGovernanceOperator(client, actorId);
    const { rows: allPolicies } = await client.query(
      `SELECT id, name, resource_type, effect, priority, conditions, enabled, policy_type, scope, scope_id, imports, actions
       FROM mf_identity.abac_policy`,
    );
    const policiesById = new Map(allPolicies.map(p => [p.id, p]));

    let targetPolicy = null;
    if (body.policyId) {
      const pid = asUuid(body.policyId, 'policy_id');
      targetPolicy = policiesById.get(pid) ?? null;
      if (!targetPolicy) throw new Denied('POLICY_NOT_FOUND', 404);
    } else if (body.policy && typeof body.policy === 'object') {
      targetPolicy = body.policy;
    } else {
      throw new Denied('POLICY_REQUIRED', 400);
    }

    const accountIds = Array.isArray(body.accountIds) && body.accountIds.length > 0
      ? body.accountIds.slice(0, 25).map(id => asUuid(id, 'account_id'))
      : [actorId];
    const resourceType = body.resourceType ? String(body.resourceType) : (targetPolicy.resource_type || 'project');
    const resourceId = body.resourceId ? asUuid(body.resourceId, 'resource_id') : null;

    if (!isGov) {
      if (!['project', 'channel'].includes(resourceType) || !resourceId) {
        throw new Denied('SCOPE_ESCALATION_DENIED', 403);
      }
      if (resourceType === 'project') {
        const { rowCount } = await client.query(
          'SELECT 1 FROM mf_opportunities.project WHERE id = $1 AND owner_id = $2',
          [resourceId, actorId],
        );
        if (rowCount === 0) throw new Denied('SCOPE_ESCALATION_DENIED', 403);
      } else {
        const { rows: [adm] } = await client.query(
          'SELECT mf_community.is_channel_admin($1, $2) AS ok',
          [resourceId, actorId],
        );
        if (!adm?.ok) throw new Denied('SCOPE_ESCALATION_DENIED', 403);
      }
      for (const tid of accountIds) {
        if (tid !== actorId) {
          throw new Denied('SCOPE_ESCALATION_DENIED', 403);
        }
      }
    }

    const overrides = body.attributeOverrides && typeof body.attributeOverrides === 'object'
      ? body.attributeOverrides
      : {};

    const uniqueAccountIds = [...new Set(accountIds)];
    const { rows: profileRows } = await client.query(
      'SELECT account_id, handle, stage_name, craft_id, department, region FROM mf_profile.public_search_profiles WHERE account_id = ANY($1::uuid[])',
      [uniqueAccountIds],
    );
    const { rows: roleRowsAll } = await client.query(
      `SELECT ra.subject_id AS account_id, s.slug FROM mf_identity.rbac_assignment ra
       JOIN mf_identity.rbac_scheme s ON s.id = ra.scheme_id
       WHERE ra.subject_type = 'account' AND ra.subject_id = ANY($1::uuid[])
         AND ra.revoked_at IS NULL AND (ra.expires_at IS NULL OR ra.expires_at > pg_catalog.clock_timestamp())`,
      [uniqueAccountIds],
    );
    const { rows: groupRowsAll } = await client.query(
      `SELECT m.account_id, ug.slug FROM mf_identity.user_group_member m
       JOIN mf_identity.user_group ug ON ug.id = m.group_id
       WHERE m.account_id = ANY($1::uuid[])`,
      [uniqueAccountIds],
    );

    const profileByAccount = new Map(profileRows.map(r => [r.account_id, r]));
    const rolesByAccount = new Map();
    for (const r of roleRowsAll) {
      const list = rolesByAccount.get(r.account_id) ?? [];
      list.push(r.slug);
      rolesByAccount.set(r.account_id, list);
    }
    const groupsByAccount = new Map();
    for (const g of groupRowsAll) {
      const list = groupsByAccount.get(g.account_id) ?? [];
      list.push(g.slug);
      groupsByAccount.set(g.account_id, list);
    }

    const results = [];
    for (const tid of accountIds) {
      const pubProfile = profileByAccount.get(tid);
      const roles = rolesByAccount.get(tid) ?? [];
      const groups = groupsByAccount.get(tid) ?? [];
      const userAttrs = {
        id: tid,
        handle: pubProfile?.handle ?? null,
        department: pubProfile?.department ?? null,
        craftId: pubProfile?.craft_id ?? null,
        region: pubProfile?.region ?? null,
        roles,
        role: roles[0] ?? null,
        groups,
        ...(overrides[tid] && typeof overrides[tid] === 'object' ? overrides[tid] : {}),
      };
      const context = {
        user: userAttrs,
        resource: { type: resourceType, id: resourceId },
      };
      const evalRes = evaluateAbacWithImports({ policy: targetPolicy, policiesById, context, maxDepth: 4 });
      results.push({
        accountId: tid,
        handle: pubProfile?.handle ?? null,
        allowed: evalRes.allowed,
        decision: evalRes.decision,
        policy: evalRes.policy,
        attributes: { user: userAttrs },
      });
    }

    return [200, redactSimulationAttributes(
      { policy: targetPolicy, results },
      { isSystemAdmin: isGov, maskAttributes: !isGov, callerAttrs: {} },
    )];
  }

  if (route === 'decisions/actions/search' && method === 'POST') {
    if (body.subjectId !== undefined && body.subjectId !== null && body.subjectId !== actorId) {
      throw new Denied('FORBIDDEN', 403);
    }
    const resource = body.resource;
    if (!resource || typeof resource !== 'object' || Array.isArray(resource)) {
      throw new Denied('INVALID_RESOURCE', 400);
    }
    const resourceType = String(resource.type || '');
    if (!['project', 'vault', 'channel', 'document', 'admin'].includes(resourceType)) {
      throw new Denied('INVALID_RESOURCE_TYPE', 400);
    }
    const resourceId = asUuid(resource.id, 'resource_id');
    if (!Array.isArray(body.actions) || body.actions.length === 0 || body.actions.length > 50) {
      throw new Denied('INVALID_ACTIONS', 400);
    }
    const actions = body.actions.map(a => String(a || '').trim()).filter(Boolean);
    if (actions.length === 0) throw new Denied('INVALID_ACTIONS', 400);

    const { rows: allPolicies } = await client.query(
      `SELECT id, name, resource_type, effect, priority, conditions, enabled, policy_type, scope, scope_id, imports, actions
       FROM mf_identity.abac_policy`,
    );
    const policiesById = new Map(allPolicies.map(p => [p.id, p]));
    const { rows: assignedRows } = await client.query(
      'SELECT policy_id FROM mf_identity.abac_policy_assignment WHERE resource_type = $1 AND resource_id = $2',
      [resourceType, resourceId],
    );
    const assignedIds = new Set(assignedRows.map(r => r.policy_id));

    const { rows: [acct] } = await client.query(
      'SELECT lifecycle_status, age_eligible FROM mf_identity.account WHERE id = $1',
      [actorId],
    );
    const { rows: [aa] } = await client.query(
      'SELECT assurance_status FROM mf_identity.age_assurance_state WHERE account_id = $1',
      [actorId],
    );
    const { rows: roleRows } = await client.query(
      `SELECT s.slug FROM mf_identity.rbac_assignment ra
       JOIN mf_identity.rbac_scheme s ON s.id = ra.scheme_id
       WHERE ra.subject_type = 'account' AND ra.subject_id = $1
         AND ra.revoked_at IS NULL AND (ra.expires_at IS NULL OR ra.expires_at > pg_catalog.clock_timestamp())`,
      [actorId],
    );
    const { rows: groupRows } = await client.query(
      `SELECT ug.slug FROM mf_identity.user_group_member m
       JOIN mf_identity.user_group ug ON ug.id = m.group_id
       WHERE m.account_id = $1`,
      [actorId],
    );

    const applicable = allPolicies.filter(p =>
      p.enabled !== false &&
      (assignedIds.has(p.id) || (p.resource_type === resourceType && (p.scope === '' || p.scope_id === resourceId))),
    );

    const decisions = actions.map(action => {
      const actionPolicies = applicable.filter(p => !Array.isArray(p.actions) || p.actions.length === 0 || p.actions.includes(action));
      const context = {
        user: {
          id: actorId,
          status: acct?.lifecycle_status ?? 'ACTIVE',
          ageEligible: Boolean(acct?.age_eligible),
          ageAssuranceStatus: aa?.assurance_status ?? 'UNKNOWN',
          roles: roleRows.map(r => r.slug),
          role: roleRows[0]?.slug ?? null,
          groups: groupRows.map(g => g.slug),
        },
        resource: { type: resourceType, id: resourceId },
        action,
      };
      let allowed = false;
      let matchedPolicy = null;
      for (const p of actionPolicies) {
        const res = evaluateAbacWithImports({ policy: p, policiesById, context, maxDepth: 4 });
        if (res.decision === 'DENY' || res.cycleDetected || res.depthExceeded || res.decision === 'DENY_MISSING_IMPORT') {
          return { action, allowed: false, decision: res.decision, policy: res.policy };
        }
        if (res.allowed && !allowed) {
          allowed = true;
          matchedPolicy = res.policy;
        }
      }
      return { action, allowed, decision: allowed ? 'ALLOW' : 'DENY_DEFAULT', policy: matchedPolicy };
    });

    return [200, {
      nonAuthoritative: true,
      resource: { type: resourceType, id: resourceId },
      decisions,
    }];
  }

  // ── R2: CIDR Rules ──────────────────────────────────────────────────────────
  if (route === 'cidr/rules' && method === 'GET') {
    const isGov = await isGovernanceOperator(client, actorId);
    if (!isGov) throw new Denied('PRIVILEGED_CAPABILITY_REQUIRED', 403);
    const { rows } = await client.query(
      'SELECT id, cidr_block::text AS cidr_block, action, scope, note, enabled, created_by, created_at FROM mf_identity.cidr_access_rule ORDER BY created_at DESC LIMIT 200',
    );
    return [200, { rules: rows }];
  }

  if (route === 'cidr/rules' && method === 'POST') {
    const op = body.id && body.op !== 'create' ? 'UPDATE' : 'CREATE';
    if (op === 'CREATE') {
      if (!['ALLOW', 'BLOCK'].includes(String(body.action || 'ALLOW'))) throw new Denied('INVALID_CIDR_ACTION', 400);
      if (!['global', 'admin', 'api'].includes(String(body.scope || 'admin'))) throw new Denied('INVALID_CIDR_SCOPE', 400);
      if (!body.cidrBlock) throw new Denied('INVALID_CIDR_BLOCK', 400);
    } else {
      asUuid(body.id, 'rule_id');
      if (body.action !== undefined && !['ALLOW', 'BLOCK'].includes(String(body.action))) throw new Denied('INVALID_CIDR_ACTION', 400);
      if (body.scope !== undefined && !['global', 'admin', 'api'].includes(String(body.scope))) throw new Denied('INVALID_CIDR_SCOPE', 400);
    }
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_cidr_rule($1, $2, $3::jsonb) AS res',
      [bearer, op, JSON.stringify(body)],
    );
    return [op === 'CREATE' ? 201 : 200, { rule: res.res }];
  }

  if (route === 'cidr/rules/delete' && method === 'POST') {
    const id = asUuid(body.id || body.ruleId, 'rule_id');
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_cidr_rule($1, $2, $3::jsonb) AS res',
      [bearer, 'DELETE', JSON.stringify({ id })],
    );
    return [200, res.res];
  }

  // ── R2: Scoped Guest Grants ─────────────────────────────────────────────────
  if (route === 'guests' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT id, account_id, scope_type, scope_id, granted_by, starts_at, expires_at, revoked_at
       FROM mf_identity.guest_grant
       ORDER BY starts_at DESC LIMIT 200`,
    );
    return [200, { grants: rows }];
  }

  if (route === 'guests/grant' && method === 'POST') {
    const targetAccountId = asUuid(body.accountId, 'account_id');
    if (targetAccountId === actorId) throw new Denied('SELF_GRANT_FORBIDDEN', 400);
    const scopeType = String(body.scopeType || '');
    if (!['project', 'channel', 'event'].includes(scopeType)) throw new Denied('INVALID_SCOPE_TYPE', 400);
    const scopeId = asUuid(body.scopeId, 'scope_id');
    const ttlDays = Number(body.ttlDays);
    if (!Number.isFinite(ttlDays) || ttlDays < 1 || ttlDays > 30) {
      throw new Denied('INVALID_TTL_DAYS', 400);
    }

    const isGov = await isGovernanceOperator(client, actorId);
    if (!isGov) {
      let authorized = false;
      if (scopeType === 'project') {
        const { rowCount } = await client.query(
          'SELECT 1 FROM mf_opportunities.project WHERE id = $1 AND owner_id = $2',
          [scopeId, actorId],
        );
        authorized = rowCount > 0;
      } else if (scopeType === 'channel') {
        const { rows: [adm] } = await client.query(
          'SELECT mf_community.is_channel_admin($1, $2) AS ok',
          [scopeId, actorId],
        );
        authorized = Boolean(adm?.ok);
      } else if (scopeType === 'event') {
        const { rowCount } = await client.query(
          'SELECT 1 FROM mf_events.community_event WHERE id = $1 AND organizer_id = $2',
          [scopeId, actorId],
        );
        authorized = rowCount > 0;
      }
      if (!authorized) throw new Denied('FORBIDDEN', 403);
    }

    const { rows: [grant] } = await client.query(
      `INSERT INTO mf_identity.guest_grant (account_id, scope_type, scope_id, granted_by, starts_at, expires_at)
       VALUES ($1, $2, $3, $4, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp() + pg_catalog.make_interval(days => $5::int))
       RETURNING id, account_id, scope_type, scope_id, granted_by, starts_at, expires_at, revoked_at`,
      [targetAccountId, scopeType, scopeId, actorId, Math.floor(ttlDays)],
    );
    return [201, { grant }];
  }

  if (route === 'guests/revoke' && method === 'POST') {
    const grantId = asUuid(body.grantId || body.id, 'grant_id');
    const { rows: [grant] } = await client.query(
      `UPDATE mf_identity.guest_grant
       SET revoked_at = pg_catalog.clock_timestamp()
       WHERE id = $1 AND granted_by = $2 AND revoked_at IS NULL
       RETURNING id, account_id, scope_type, scope_id, granted_by, starts_at, expires_at, revoked_at`,
      [grantId, actorId],
    );
    if (!grant) throw new Denied('GRANT_NOT_FOUND', 404);
    return [200, { revoked: true, grant }];
  }

  if (route === 'guests/verify-access' && method === 'POST') {
    const scopeType = String(body.scopeType || '');
    if (!['project', 'channel', 'event'].includes(scopeType)) throw new Denied('INVALID_SCOPE_TYPE', 400);
    const scopeId = asUuid(body.scopeId, 'scope_id');
    const { rows: [active] } = await client.query(
      'SELECT mf_identity.has_active_guest_grant($1, $2, $3) AS ok',
      [actorId, scopeType, scopeId],
    );
    if (active?.ok) {
      return [200, { allowed: true, scopeType, scopeId }];
    }
    const { rows: [latest] } = await client.query(
      `SELECT revoked_at, expires_at
       FROM mf_identity.guest_grant
       WHERE account_id = $1 AND scope_type = $2 AND scope_id = $3
       ORDER BY starts_at DESC LIMIT 1`,
      [actorId, scopeType, scopeId],
    );
    if (latest?.revoked_at) throw new Denied('GUEST_GRANT_REVOKED', 403);
    if (latest && new Date(latest.expires_at).getTime() <= Date.now()) {
      throw new Denied('GUEST_GRANT_EXPIRED', 403);
    }
    throw new Denied('FORBIDDEN', 403);
  }

  // ── R2: Age Assurance (ADR-014 18+, ADR-019 no biometrics) ──────────────────
  if (route === 'age-assurance' && method === 'GET') {
    const { rows: [stateRow] } = await client.query(
      'SELECT account_id, region_code, assurance_status, source_signal, biometric_collected, verified_at, updated_at FROM mf_identity.age_assurance_state WHERE account_id = $1',
      [actorId],
    );
    const regionCode = stateRow?.region_code || 'IN';
    const { rows: [regionConfig] } = await client.query(
      `SELECT region_code, min_age, aa_required, allows_os_age_range, allows_invite_verified, updated_at
       FROM mf_identity.age_assurance_region_config
       WHERE region_code IN ($1, '*')
       ORDER BY CASE WHEN region_code = $1 THEN 0 ELSE 1 END
       LIMIT 1`,
      [regionCode],
    );
    const computed = computeServerAgeAssuranceState(stateRow, regionConfig || {});
    return [200, { regionCode, regionConfig: regionConfig || null, state: stateRow || null, ...computed }];
  }

  if (route === 'age-assurance' && method === 'POST') {
    if (body.inviteVerified === true || body.osAdultSignal === true) {
      throw new Denied('VERIFIED_SIGNAL_REQUIRED', 403);
    }
    let evaluation;
    try {
      evaluation = evaluateAgeAssurance({
        ageYears: typeof body.ageYears === 'number' ? body.ageYears : undefined,
        osAdultSignal: body.osAdultSignal === false ? false : null,
        inviteVerified: false,
        biometricRequested: Boolean(body.biometricRequested),
      });
    } catch (err) {
      throw new Denied(err.message, 400);
    }
    const regionCode = /^[A-Z]{2}$/.test(String(body.regionCode || 'IN')) ? String(body.regionCode || 'IN') : 'IN';
    const { rows: [existing] } = await client.query(
      'SELECT * FROM mf_identity.age_assurance_state WHERE account_id = $1 FOR UPDATE',
      [actorId],
    );
    const effectiveRc = existing?.region_code || regionCode;
    const { rows: [regionConfig] } = await client.query(
      `SELECT region_code, min_age, aa_required, allows_os_age_range, allows_invite_verified
       FROM mf_identity.age_assurance_region_config
       WHERE region_code IN ($1, '*')
       ORDER BY CASE WHEN region_code = $1 THEN 0 ELSE 1 END
       LIMIT 1`,
      [effectiveRc],
    );
    // Preserve terminal authoritative server state in AA-required regions
    if (
      existing &&
      regionConfig?.aa_required !== false &&
      (existing.assurance_status === 'ASSURED_ADULT' || existing.assurance_status === 'BLOCKED_UNDERAGE')
    ) {
      return [200, {
        regionCode: existing.region_code,
        ...computeServerAgeAssuranceState(existing, regionConfig || {}),
        preserved: true,
      }];
    }

    await client.query(
      `INSERT INTO mf_identity.age_assurance_state (account_id, region_code, assurance_status, source_signal, biometric_collected, verified_at)
       VALUES ($1, $2, $3, $4, false, NULL)
       ON CONFLICT (account_id) DO UPDATE
       SET region_code = EXCLUDED.region_code,
           assurance_status = EXCLUDED.assurance_status,
           source_signal = EXCLUDED.source_signal,
           biometric_collected = false,
           updated_at = pg_catalog.clock_timestamp()`,
      [actorId, regionCode, evaluation.status, evaluation.sourceSignal],
    );
    return [200, { regionCode, ...evaluation }];
  }

  if (route === 'age-assurance/regions' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT region_code, min_age, aa_required, allows_os_age_range, allows_invite_verified, updated_at
       FROM mf_identity.age_assurance_region_config
       ORDER BY CASE WHEN region_code = '*' THEN 0 ELSE 1 END, region_code ASC`,
    );
    return [200, { regions: rows }];
  }

  if (route === 'age-assurance/regions' && method === 'POST') {
    const minAge = body.minAge !== undefined ? Number(body.minAge) : 18;
    if (!Number.isInteger(minAge) || minAge < 18) throw new Denied('ADR_014_MIN_AGE_18', 400);
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_age_assurance($1, $2, $3::jsonb) AS res',
      [bearer, 'UPSERT_REGION', JSON.stringify(body)],
    );
    return [200, { region: res.res }];
  }

  if (route === 'age-assurance/override' && method === 'POST') {
    if (body.biometricRequested || body.biometricCollected) {
      throw new Denied('ADR_019_BIOMETRIC_FORBIDDEN', 400);
    }
    asUuid(body.accountId, 'account_id');
    const { rows: [res] } = await client.query(
      'SELECT mf_identity.manage_age_assurance($1, $2, $3::jsonb) AS res',
      [bearer, 'OVERRIDE', JSON.stringify(body)],
    );
    return [200, { state: res.res }];
  }

  // ── R3: Profile Properties, Verified Links, Pinned Items, Lookups ───────────
  if (route === 'properties' && method === 'GET') {
    const { rows: groups } = await client.query(
      'SELECT id, slug, label, target_type, created_by, created_at FROM mf_profile.property_group ORDER BY created_at ASC',
    );
    const { rows: fields } = await client.query(
      'SELECT id, group_id, field_key, label, value_type, options, visibility FROM mf_profile.property_field ORDER BY field_key ASC',
    );
    const { rows: values } = await client.query(
      'SELECT id, field_id, owner_id, target_id, value_json, updated_at FROM mf_profile.property_value ORDER BY updated_at DESC',
    );
    return [200, { groups, fields, values }];
  }

  if (route === 'properties/groups' && method === 'POST') {
    const op = String(body.op || (body.id ? 'update' : 'create')).toLowerCase();
    if (op === 'delete') {
      const id = asUuid(body.id, 'group_id');
      const { rows: [existing] } = await client.query('SELECT created_by FROM mf_profile.property_group WHERE id = $1', [id]);
      if (!existing) throw new Denied('GROUP_NOT_FOUND', 404);
      if (existing.created_by !== actorId) throw new Denied('FORBIDDEN', 403);
      await client.query('DELETE FROM mf_profile.property_group WHERE id = $1 AND created_by = $2', [id, actorId]);
      return [200, { deleted: true, id }];
    }
    if (op === 'update') {
      const id = asUuid(body.id, 'group_id');
      const label = String(body.label || '').trim();
      if (label.length < 2 || label.length > 80) throw new Denied('INVALID_LABEL', 400);
      const { rows: [existing] } = await client.query('SELECT created_by FROM mf_profile.property_group WHERE id = $1', [id]);
      if (!existing) throw new Denied('GROUP_NOT_FOUND', 404);
      if (existing.created_by !== actorId) throw new Denied('FORBIDDEN', 403);
      const { rows: [updated] } = await client.query(
        'UPDATE mf_profile.property_group SET label = $2 WHERE id = $1 AND created_by = $3 RETURNING id, slug, label, target_type, created_by, created_at',
        [id, label, actorId],
      );
      return [200, { group: updated }];
    }
    const slug = String(body.slug || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(slug)) throw new Denied('INVALID_GROUP_SLUG', 400);
    const label = String(body.label || '').trim();
    if (label.length < 2 || label.length > 80) throw new Denied('INVALID_LABEL', 400);
    const targetType = String(body.targetType || 'profile');
    if (!['profile', 'project', 'org', 'vault_asset'].includes(targetType)) throw new Denied('INVALID_TARGET_TYPE', 400);
    const { rows: [created] } = await client.query(
      `INSERT INTO mf_profile.property_group (slug, label, target_type, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, slug, label, target_type, created_by, created_at`,
      [slug, label, targetType, actorId],
    );
    return [201, { group: created }];
  }

  if (route === 'properties/fields' && method === 'POST') {
    const op = String(body.op || (body.id ? 'update' : 'create')).toLowerCase();
    if (op === 'delete') {
      const id = asUuid(body.id, 'field_id');
      const { rows: [existing] } = await client.query(
        'SELECT pg.created_by FROM mf_profile.property_field pf JOIN mf_profile.property_group pg ON pg.id = pf.group_id WHERE pf.id = $1',
        [id],
      );
      if (!existing) throw new Denied('FIELD_NOT_FOUND', 404);
      if (existing.created_by !== actorId) throw new Denied('FORBIDDEN', 403);
      await client.query('DELETE FROM mf_profile.property_field WHERE id = $1', [id]);
      return [200, { deleted: true, id }];
    }
    if (op === 'update') {
      const id = asUuid(body.id, 'field_id');
      const { rows: [existing] } = await client.query(
        'SELECT pf.*, pg.created_by FROM mf_profile.property_field pf JOIN mf_profile.property_group pg ON pg.id = pf.group_id WHERE pf.id = $1',
        [id],
      );
      if (!existing) throw new Denied('FIELD_NOT_FOUND', 404);
      if (existing.created_by !== actorId) throw new Denied('FORBIDDEN', 403);
      const label = body.label !== undefined ? String(body.label).trim() : existing.label;
      if (label.length < 2 || label.length > 80) throw new Denied('INVALID_LABEL', 400);
      const visibility = body.visibility !== undefined ? String(body.visibility) : existing.visibility;
      if (!['public', 'members', 'private'].includes(visibility)) throw new Denied('INVALID_VISIBILITY', 400);
      const options = Array.isArray(body.options) ? body.options.map(String) : existing.options;
      const { rows: [updated] } = await client.query(
        'UPDATE mf_profile.property_field SET label = $2, visibility = $3, options = $4 WHERE id = $1 RETURNING *',
        [id, label, visibility, options],
      );
      return [200, { field: updated }];
    }
    const groupId = asUuid(body.groupId, 'group_id');
    const { rows: [grp] } = await client.query('SELECT created_by FROM mf_profile.property_group WHERE id = $1', [groupId]);
    if (!grp) throw new Denied('GROUP_NOT_FOUND', 404);
    if (grp.created_by !== actorId) throw new Denied('FORBIDDEN', 403);

    const fieldKey = String(body.fieldKey || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,47}$/.test(fieldKey)) throw new Denied('INVALID_FIELD_KEY', 400);
    const label = String(body.label || '').trim();
    if (label.length < 2 || label.length > 80) throw new Denied('INVALID_LABEL', 400);
    const valueType = String(body.valueType || 'text');
    if (!['text', 'number', 'boolean', 'select', 'multi_select', 'url'].includes(valueType)) {
      throw new Denied('INVALID_VALUE_TYPE', 400);
    }
    const visibility = String(body.visibility || 'members');
    if (!['public', 'members', 'private'].includes(visibility)) throw new Denied('INVALID_VISIBILITY', 400);
    const options = Array.isArray(body.options) ? body.options.map(String).slice(0, 50) : [];
    const { rows: [created] } = await client.query(
      `INSERT INTO mf_profile.property_field (group_id, field_key, label, value_type, options, visibility)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [groupId, fieldKey, label, valueType, options, visibility],
    );
    return [201, { field: created }];
  }

  if (route === 'properties/values' && method === 'POST') {
    const fieldId = asUuid(body.fieldId, 'field_id');
    const targetId = body.targetId ? asUuid(body.targetId, 'target_id') : actorId;
    const op = String(body.op || 'upsert').toLowerCase();
    const { rows: [field] } = await client.query(
      `SELECT pf.id, pf.value_type, pf.options, pg.target_type
       FROM mf_profile.property_field pf
       JOIN mf_profile.property_group pg ON pg.id = pf.group_id
       WHERE pf.id = $1`,
      [fieldId],
    );
    if (!field) throw new Denied('FIELD_NOT_FOUND', 404);

    if (field.target_type === 'profile') {
      if (targetId !== actorId) throw new Denied('FORBIDDEN', 403);
    } else if (field.target_type === 'project') {
      const { rowCount } = await client.query(
        'SELECT 1 FROM mf_opportunities.project WHERE id = $1 AND owner_id = $2',
        [targetId, actorId],
      );
      if (rowCount === 0) throw new Denied('FORBIDDEN', 403);
    } else if (field.target_type === 'org') {
      const { rows: [own] } = await client.query('SELECT mf_orgs.is_org_owner($1, $2) AS ok', [targetId, actorId]);
      if (!own?.ok) throw new Denied('FORBIDDEN', 403);
    } else {
      throw new Denied('FORBIDDEN', 403);
    }

    if (op === 'delete') {
      await client.query(
        'DELETE FROM mf_profile.property_value WHERE field_id = $1 AND target_id = $2 AND owner_id = $3',
        [fieldId, targetId, actorId],
      );
      return [200, { deleted: true, fieldId, targetId }];
    }

    if (!validatePropertyValue(field.value_type, field.options || [], body.valueJson)) {
      throw new Denied('INVALID_PROPERTY_VALUE', 400);
    }

    const { rows: [saved] } = await client.query(
      `INSERT INTO mf_profile.property_value (field_id, owner_id, target_id, value_json, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, pg_catalog.clock_timestamp())
       ON CONFLICT (field_id, target_id) DO UPDATE
       SET value_json = EXCLUDED.value_json,
           updated_at = pg_catalog.clock_timestamp()
       RETURNING id, field_id, owner_id, target_id, value_json, updated_at`,
      [fieldId, actorId, targetId, JSON.stringify(body.valueJson)],
    );
    return [200, { value: saved }];
  }

  if (route === 'links' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT id, url, status, failure_reason, attempts, next_retry_at, matched_rel_me_href, verified_at, last_checked_at, created_at
       FROM mf_profile.verified_link
       ORDER BY created_at DESC`,
    );
    return [200, { links: rows }];
  }

  if (route === 'links/verify' && method === 'POST') {
    const checked = validateRelMeUrl(body.url);
    if (!checked.ok) throw new Denied(checked.reason, 400);
    const { rows: [row] } = await client.query(
      `INSERT INTO mf_profile.verified_link (account_id, url, status, attempts, next_retry_at, failure_reason, verified_at, matched_rel_me_href)
       VALUES ($1, $2, 'PENDING', 0, NULL, NULL, NULL, NULL)
       ON CONFLICT (account_id, url) DO UPDATE
       SET url = EXCLUDED.url,
           status = 'PENDING',
           attempts = 0,
           next_retry_at = NULL,
           failure_reason = NULL,
           verified_at = NULL,
           matched_rel_me_href = NULL
       RETURNING id, url, status, failure_reason, attempts, created_at`,
      [actorId, checked.url],
    );
    return [201, { link: row }];
  }

  if (route === 'links/revoke' && method === 'POST') {
    const linkId = asUuid(body.linkId || body.id, 'link_id');
    const { rows: [row] } = await client.query(
      `UPDATE mf_profile.verified_link
       SET status = 'REVOKED', next_retry_at = NULL
       WHERE id = $1 AND account_id = $2
       RETURNING id, url, status, verified_at, created_at`,
      [linkId, actorId],
    );
    if (!row) throw new Denied('LINK_NOT_FOUND', 404);
    return [200, { revoked: true, link: row }];
  }

  if (route === 'pins' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT pi.id, pi.item_type, pi.item_id, pi.position, pi.created_at,
              CASE pi.item_type
                WHEN 'portfolio' THEN (SELECT p.title FROM mf_profile.portfolio_item p WHERE p.id = pi.item_id AND p.account_id = pi.account_id)
                WHEN 'credit' THEN (SELECT sc.role_title || ' — ' || sc.project_title FROM mf_orgs.screen_credit sc WHERE sc.id = pi.item_id AND sc.account_id = pi.account_id)
                WHEN 'article' THEN (SELECT ar.title FROM mf_community.article ar WHERE ar.id = pi.item_id AND ar.author_id = pi.account_id)
                WHEN 'post' THEN (SELECT COALESCE(NULLIF(btrim(fp.title), ''), NULLIF(btrim(left(fp.body, 80)), ''), 'Public post') FROM mf_community.feed_post fp WHERE fp.id = pi.item_id AND fp.author_id = pi.account_id)
              END AS title
       FROM mf_profile.pinned_item pi
       ORDER BY pi.position ASC, pi.created_at DESC`,
    );
    return [200, { pins: rows }];
  }

  if (route === 'pins' && method === 'POST') {
    const itemType = String(body.itemType || '');
    if (!['portfolio', 'post', 'credit', 'article'].includes(itemType)) throw new Denied('INVALID_ITEM_TYPE', 400);
    const itemId = asUuid(body.itemId, 'item_id');
    const position = body.position !== undefined ? Number(body.position) : 0;
    if (!Number.isInteger(position) || position < 0 || position > 10) throw new Denied('INVALID_POSITION', 400);

    let targetTitle = null;
    if (itemType === 'portfolio') {
      const { rows: [t] } = await client.query('SELECT title FROM mf_profile.portfolio_item WHERE id = $1 AND account_id = $2', [itemId, actorId]);
      targetTitle = t?.title ?? null;
    } else if (itemType === 'credit') {
      const { rows: [t] } = await client.query("SELECT role_title || ' — ' || project_title AS title FROM mf_orgs.screen_credit WHERE id = $1 AND account_id = $2", [itemId, actorId]);
      targetTitle = t?.title ?? null;
    } else if (itemType === 'article') {
      const { rows: [t] } = await client.query('SELECT title FROM mf_community.article WHERE id = $1 AND author_id = $2', [itemId, actorId]);
      targetTitle = t?.title ?? null;
    } else if (itemType === 'post') {
      const { rows: [t] } = await client.query("SELECT COALESCE(NULLIF(btrim(title), ''), NULLIF(btrim(left(body, 80)), ''), 'Public post') AS title FROM mf_community.feed_post WHERE id = $1 AND author_id = $2", [itemId, actorId]);
      targetTitle = t?.title ?? null;
    }
    if (targetTitle === null) throw new Denied('PIN_TARGET_NOT_FOUND', 404);

    const { rows: [pin] } = await client.query(
      `INSERT INTO mf_profile.pinned_item (account_id, item_type, item_id, position)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (account_id, item_type, item_id) DO UPDATE SET position = EXCLUDED.position
       RETURNING id, item_type, item_id, position, created_at`,
      [actorId, itemType, itemId, position],
    );
    return [201, { pin: { ...pin, title: targetTitle } }];
  }

  if (route === 'pins/delete' && method === 'POST') {
    const pinId = asUuid(body.pinId || body.id, 'pin_id');
    const { rows: [deleted] } = await client.query(
      'DELETE FROM mf_profile.pinned_item WHERE id = $1 AND account_id = $2 RETURNING id',
      [pinId, actorId],
    );
    if (!deleted) throw new Denied('PIN_NOT_FOUND', 404);
    return [200, { deleted: true, pinId }];
  }

  if (route === 'accounts/lookup' && method === 'GET') {
    const q = String(params.get('q') || '').trim().toLowerCase().slice(0, 64);
    const pattern = `%${escapeLike(q)}%`;
    const { rows } = await client.query(
      `SELECT account_id AS "accountId", handle, stage_name AS "stageName"
       FROM mf_profile.public_search_profiles
       WHERE ($1 = '' OR handle LIKE $2 ESCAPE '\\' OR lower(stage_name) LIKE $2 ESCAPE '\\')
       ORDER BY handle ASC
       LIMIT 20`,
      [q, pattern],
    );
    return [200, { accounts: rows }];
  }

  if (route === 'resources/lookup' && method === 'GET') {
    const projects = await client.query('SELECT id, title AS label FROM mf_opportunities.project ORDER BY created_at DESC LIMIT 50');
    const channels = await client.query('SELECT id, display_name AS label FROM mf_community.workspace_channel ORDER BY created_at DESC LIMIT 50');
    const events = await client.query('SELECT id, title AS label FROM mf_events.community_event ORDER BY created_at DESC LIMIT 50');
    const opportunities = await client.query('SELECT id, title AS label FROM mf_opportunities.opportunity ORDER BY created_at DESC LIMIT 50');
    return [200, {
      resources: [
        ...projects.rows.map(r => ({ id: r.id, label: r.label, type: 'project' })),
        ...channels.rows.map(r => ({ id: r.id, label: r.label, type: 'channel' })),
        ...events.rows.map(r => ({ id: r.id, label: r.label, type: 'event' })),
        ...opportunities.rows.map(r => ({ id: r.id, label: r.label, type: 'opportunity' })),
      ],
    }];
  }

  // ── Wave S2: Channels & burn-on-read posts ──────────────────────────────────
  if (route === 'channels' && method === 'GET') {
    const { rows } = await client.query(
      'SELECT id, slug, display_name, channel_type, creator_id, purpose, created_at FROM mf_community.workspace_channel ORDER BY created_at DESC LIMIT 50',
    );
    return [200, { channels: rows }];
  }
  if (route === 'channels' && method === 'POST') {
    const slug = String(body.slug || '');
    const displayName = String(body.displayName || '').trim();
    const channelType = ['public', 'private', 'dm', 'group_dm'].includes(body.channelType) ? body.channelType : 'private';
    const { rows: [channel] } = await client.query(
      `INSERT INTO mf_community.workspace_channel (slug, display_name, channel_type, creator_id, purpose)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, slug, display_name, channel_type, creator_id`,
      [slug, displayName, channelType, actorId, String(body.purpose || '').slice(0, 300)],
    );
    await client.query(
      `INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES ($1, $2, 'owner')`,
      [channel.id, actorId],
    );
    return [201, { channel }];
  }
  if (route === 'channels/posts' && method === 'POST') {
    const channelId = asUuid(body.channelId, 'channel_id');
    const text = String(body.body || '').trim();
    if (!text) throw new Denied('EMPTY_BODY', 400);
    const { rows: [mem] } = await client.query(
      'SELECT mf_community.is_channel_member($1, $2) AS ok',
      [channelId, actorId],
    );
    if (!mem?.ok) throw new Denied('NOT_CHANNEL_MEMBER', 403);
    const burnOnRead = Boolean(body.burnOnRead);
    const { rows: [post] } = await client.query(
      `INSERT INTO mf_community.channel_post (channel_id, author_id, body, is_ephemeral, burn_on_read)
       VALUES ($1, $2, $3, $4, $4)
       RETURNING id, seq, channel_id, author_id, burn_on_read, created_at`,
      [channelId, actorId, text, burnOnRead],
    );
    return [201, { post }];
  }
  if (route === 'channels/burn' && method === 'POST') {
    const postId = asUuid(body.postId, 'post_id');
    const { rows: [res] } = await client.query(
      'SELECT mf_community.burn_ephemeral_post($1, $2) AS burned',
      [postId, actorId],
    );
    return [200, { burned: Boolean(res?.burned) }];
  }

  // ── Wave S3: Articles (sanitized Markdown) ──────────────────────────────────
  if (route === 'articles' && method === 'POST') {
    const slug = String(body.slug || '');
    const title = String(body.title || '').trim();
    const bodyMarkdown = String(body.bodyMarkdown || '');
    const status = ['DRAFT', 'PUBLISHED', 'UNLISTED'].includes(body.status) ? body.status : 'DRAFT';
    const { rows: [article] } = await client.query(
      `INSERT INTO mf_community.article (author_id, slug, title, summary, body_markdown, status, published_at)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 = 'PUBLISHED' THEN clock_timestamp() ELSE NULL END)
       RETURNING id, slug, title, status, published_at`,
      [actorId, slug, title, String(body.summary || '').slice(0, 300), bodyMarkdown, status],
    );
    return [201, { article, html: renderSafeMarkdown(bodyMarkdown) }];
  }

  // ── Wave S4: User CustomFilters ─────────────────────────────────────────────
  if (route === 'filters' && method === 'GET') {
    const { rows } = await client.query(
      'SELECT id, phrase, action, contexts, expires_at, created_at FROM mf_governance.custom_filter ORDER BY created_at DESC LIMIT 100',
    );
    return [200, { filters: rows }];
  }
  if (route === 'filters' && method === 'POST') {
    const phrase = String(body.phrase || '').trim();
    const action = ['warn', 'blur', 'hide'].includes(body.action) ? body.action : 'warn';
    if (!phrase) throw new Denied('EMPTY_PHRASE', 400);
    const { rows: [filter] } = await client.query(
      `INSERT INTO mf_governance.custom_filter (account_id, phrase, action)
       VALUES ($1, $2, $3) RETURNING id, phrase, action, contexts`,
      [actorId, phrase, action],
    );
    return [201, { filter }];
  }

  // ── M2: Realtime Ticket & Presence ──────────────────────────────────────────
  if (route === 'realtime/ticket' && method === 'POST') {
    const rawOrigin = typeof body.origin === 'string' && body.origin.trim()
      ? body.origin.trim()
      : (typeof origin === 'string' ? origin.trim() : '');
    const normalizedOrigin = rawOrigin.replace(/\/+$/, '');
    const allowedOrigins = new Set(getAllowedOrigins());
    if (!normalizedOrigin || normalizedOrigin.length > 255 || !allowedOrigins.has(normalizedOrigin)) {
      throw new Denied('ORIGIN_NOT_ALLOWED', 403);
    }
    const ticket = randomBytes(24).toString('base64url');
    const { rows: [row] } = await client.query(
      'SELECT mf_identity.issue_realtime_ticket($1, $2, $3, $4) AS res',
      [bearer, digest(ticket), normalizedOrigin, 30],
    );
    const issued = row?.res;
    if (!issued?.expiresAt) {
      return [503, { error: 'REALTIME_UNAVAILABLE' }];
    }
    return [201, {
      ticket,
      expiresAt: issued.expiresAt,
      ttlSeconds: 30,
      wsPath: '/api/v1/realtime/ws',
      ssePath: '/api/v1/realtime/stream',
    }];
  }

  if (route === 'presence' && method === 'GET') {
    const targetAccountId = params.get('accountId');
    if (targetAccountId) {
      asUuid(targetAccountId, 'account_id');
      const { rows } = await client.query(
        `SELECT account_id AS "accountId", status, custom_text AS "customText", updated_at AS "updatedAt"
         FROM mf_community.account_presence
         WHERE account_id = $1`,
        [targetAccountId],
      );
      return [200, { presence: rows }];
    }
    const { rows } = await client.query(
      `SELECT account_id AS "accountId", status, custom_text AS "customText", updated_at AS "updatedAt"
       FROM mf_community.account_presence
       ORDER BY updated_at DESC
       LIMIT 200`,
    );
    return [200, { presence: rows }];
  }

  if (route === 'presence' && method === 'POST') {
    const status = String(body.status || '').trim();
    if (!['online', 'away', 'dnd', 'offline'].includes(status)) {
      throw new Denied('INVALID_PRESENCE_STATUS', 400);
    }
    const customText = body.customText === undefined || body.customText === null ? '' : String(body.customText);
    if (customText.length > 100) {
      throw new Denied('INVALID_PRESENCE_TEXT', 400);
    }
    const { rows: [row] } = await client.query(
      `INSERT INTO mf_community.account_presence (account_id, status, custom_text, updated_at)
       VALUES ($1, $2, $3, pg_catalog.clock_timestamp())
       ON CONFLICT (account_id) DO UPDATE
       SET status = EXCLUDED.status,
           custom_text = EXCLUDED.custom_text,
           updated_at = pg_catalog.clock_timestamp()
       RETURNING account_id AS "accountId", status, custom_text AS "customText", updated_at AS "updatedAt"`,
      [actorId, status, customText],
    );
    return [200, { presence: row }];
  }

  throw new Denied('NOT_FOUND', 404);
}
