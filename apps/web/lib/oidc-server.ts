import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { CircuitBreaker } from '../../../packages/platform/circuit-breaker.mjs';
import { retryWithBackoff } from '../../../packages/platform/retry.mjs';
import { isReleaseServiceMode, resolveServiceUrl } from '../../../packages/platform/service-discovery.mjs';
import {
  createRequestLogger,
  extractClientIp,
  isNonLocalRuntimeMode,
  isTrustedHttpsRequest,
  maskIpForRateLimit,
  resolveTrustedRequestOrigin,
} from '../../../packages/platform/http-middleware.mjs';
import {
  GENERIC_LOGIN_ERROR,
  GENERIC_RECOVERY_ERROR,
  logAuthFailure,
  normalizeAuthUserError,
} from '../../../packages/identity/auth-errors.mjs';

export {
  createRequestLogger,
  extractClientIp,
  isNonLocalRuntimeMode,
  isReleaseServiceMode,
  isTrustedHttpsRequest,
  maskIpForRateLimit,
  resolveTrustedRequestOrigin,
  resolveServiceUrl,
  retryWithBackoff,
  CircuitBreaker,
  GENERIC_LOGIN_ERROR,
  GENERIC_RECOVERY_ERROR,
  logAuthFailure,
  normalizeAuthUserError,
};

export const OIDC_TX_COOKIE = 'mf_oidc_tx';
export const OIDC_SESSION_COOKIE = 'mf_oidc_session';

const FALLBACK_KEY = randomBytes(32);

export function resolveCookieSigningKey(
  env: Record<string, string | undefined> = process.env,
): Buffer {
  const configured = env?.OIDC_COOKIE_SECRET?.trim();
  const nonLocal = isReleaseServiceMode(env);
  if (nonLocal) {
    if (!configured || configured.length < 32) {
      throw new Error('OIDC_COOKIE_SECRET_REQUIRED');
    }
    return Buffer.from(configured, 'utf8');
  }
  if (configured && configured.length >= 16) {
    return Buffer.from(configured, 'utf8');
  }
  const bridgeSecret = env?.OIDC_BRIDGE_SECRET?.trim();
  if (bridgeSecret && bridgeSecret.length >= 16) {
    return createHmac('sha256', bridgeSecret).update('manfund-local-oidc-cookie-v1', 'utf8').digest();
  }
  return FALLBACK_KEY;
}

function signingKey(): Buffer {
  return resolveCookieSigningKey(process.env);
}

export function getOidcConfig(env: Record<string, string | undefined> = process.env) {
  const issuer = resolveServiceUrl('oidc', { env }).replace(/\/+$/, '');
  const clientId = env.OIDC_CLIENT_ID || 'manfund-web';
  return { issuer, clientId };
}

export function resolveApiServiceUrl(
  path = '',
  env: Record<string, string | undefined> = process.env,
): string {
  return resolveServiceUrl('api', { env, path });
}

const oidcDiscoveryBreaker = new CircuitBreaker({
  name: 'oidc-discovery',
  timeoutMs: 4_500,
  resetTimeoutMs: 15_000,
  failureThreshold: 5,
  volumeThreshold: 5,
  errorThresholdPercentage: 50,
});

const oidcJwksBreaker = new CircuitBreaker({
  name: 'oidc-jwks',
  timeoutMs: 4_500,
  resetTimeoutMs: 15_000,
  failureThreshold: 5,
  volumeThreshold: 5,
  errorThresholdPercentage: 50,
});

const oidcRevokeBreaker = new CircuitBreaker({
  name: 'oidc-session-revoke',
  timeoutMs: 4_500,
  resetTimeoutMs: 15_000,
  failureThreshold: 5,
  volumeThreshold: 5,
  errorThresholdPercentage: 50,
});

export function resetOidcCircuitBreakers(): void {
  oidcDiscoveryBreaker.reset();
  oidcJwksBreaker.reset();
  oidcRevokeBreaker.reset();
}

export function getOidcCircuitBreakers() {
  return {
    discovery: oidcDiscoveryBreaker,
    jwks: oidcJwksBreaker,
    revoke: oidcRevokeBreaker,
  };
}

export async function fetchWithOidcResilience(
  url: string,
  init: RequestInit = {},
  {
    breaker = oidcDiscoveryBreaker,
    fetchImpl = globalThis.fetch,
    timeoutMs = 4_000,
    maxAttempts = 3,
    baseDelayMs = 50,
    maxDelayMs = 500,
  }: {
    breaker?: CircuitBreaker;
    fetchImpl?: typeof globalThis.fetch;
    timeoutMs?: number;
    maxAttempts?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
  } = {},
): Promise<Response> {
  try {
    return await retryWithBackoff(
      async () => {
        return await breaker.execute(async () => {
          const res = await fetchImpl(url, {
            ...init,
            cache: 'no-store',
            signal: init.signal ?? AbortSignal.timeout(timeoutMs),
          });
          if (res.status === 429 || res.status >= 500) {
            const err = new Error(`HTTP_${res.status}`) as Error & {
              status: number;
              response: Response;
            };
            err.status = res.status;
            err.response = res;
            throw err;
          }
          return res;
        });
      },
      { maxAttempts, baseDelayMs, maxDelayMs },
    );
  } catch (err) {
    const withResp = err as { response?: Response } | null;
    if (withResp?.response) {
      return withResp.response;
    }
    throw err;
  }
}

export async function fetchOidcDiscovery(
  issuer: string,
  options: {
    fetchImpl?: typeof globalThis.fetch;
    timeoutMs?: number;
    maxAttempts?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
  } = {},
): Promise<Response> {
  const cleanIssuer = issuer.replace(/\/+$/, '');
  return await fetchWithOidcResilience(
    `${cleanIssuer}/.well-known/openid-configuration`,
    {},
    { breaker: oidcDiscoveryBreaker, ...options },
  );
}

export async function fetchOidcJwks(
  jwksUri: string,
  options: {
    fetchImpl?: typeof globalThis.fetch;
    timeoutMs?: number;
    maxAttempts?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
  } = {},
): Promise<Response> {
  return await fetchWithOidcResilience(
    jwksUri,
    {},
    { breaker: oidcJwksBreaker, ...options },
  );
}

export function signCookiePayload(payload: object): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', signingKey()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyCookiePayload<T>(raw: string | undefined): T | null {
  if (!raw || !raw.includes('.')) return null;
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = createHmac('sha256', signingKey()).update(data).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export interface OidcSessionUser {
  issuer: string;
  subject: string;
  email: string;
  name: string;
  emailVerified: boolean;
  provider: string;
  authenticatedAt: number;
  expiresAt: number;
}

export function maskIpForSession(ip: string): string {
  const masked = maskIpForRateLimit(ip);
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(masked);
  if (v4) {
    return `${v4[1]}.${v4[2]}.${v4[3]}.0`;
  }
  return masked;
}

export function sanitizeUserAgentSummary(rawUa: string | null | undefined): string | null {
  if (typeof rawUa !== 'string') return null;
  const cleaned = rawUa
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 128);
  return cleaned || null;
}

export interface OidcLogoutResult {
  status: number;
  body: { error?: string; cleared?: boolean; dbRevoked?: boolean; logoutUrl?: string };
  isHttps: boolean;
  clearCookies: string[];
}

export async function executeOidcLogout(
  req: {
    url?: string;
    headers: Headers | Record<string, string | string[] | undefined>;
    cookies?: { get(name: string): { value: string } | undefined };
    nextUrl?: { protocol?: string };
  },
  {
    fetchImpl = globalThis.fetch,
    apiPort,
    env = process.env,
  }: {
    fetchImpl?: typeof globalThis.fetch;
    apiPort?: string | number;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<OidcLogoutResult> {
  const trusted = resolveTrustedRequestOrigin(req, {
    nextUrlProtocol: req.nextUrl?.protocol,
    env,
  });
  const originHeader =
    typeof (req.headers as Headers)?.get === 'function'
      ? (req.headers as Headers).get('origin')
      : (req.headers as Record<string, string | undefined>)?.origin;
  let sameOrigin = false;
  if (originHeader) {
    try {
      const parsedOrigin = new URL(originHeader);
      sameOrigin = parsedOrigin.host === trusted.host && parsedOrigin.protocol === trusted.protocol;
    } catch {
      sameOrigin = false;
    }
  }
  if (!sameOrigin) {
    return {
      status: 403,
      body: { error: 'ORIGIN_DENIED' },
      isHttps: trusted.isHttps,
      clearCookies: [],
    };
  }

  const mfSession = req.cookies?.get('mf_session')?.value ?? '';
  const hasValidSession = /^[A-Za-z0-9_-]{16,128}$/.test(mfSession);
  let revokeUrl: string | null = null;
  try {
    const effectiveEnv = apiPort !== undefined ? { ...env, API_PORT: String(apiPort) } : env;
    revokeUrl = resolveServiceUrl('api', {
      env: effectiveEnv,
      path: '/api/v1/auth/session/revoke',
    });
  } catch {
    revokeUrl = null;
  }
  let dbRevoked = false;
  if (hasValidSession && revokeUrl) {
    try {
      const revokeRes = await fetchWithOidcResilience(
        revokeUrl,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${mfSession}`,
          },
          body: JSON.stringify({ current: true }),
        },
        {
          breaker: oidcRevokeBreaker,
          fetchImpl,
          timeoutMs: 4_000,
        },
      );
      // 401 means the server session is already revoked or expired.
      dbRevoked = revokeRes.ok || revokeRes.status === 401;
    } catch {
      dbRevoked = false;
    }
  }

  let logoutUrl = `${trusted.origin}/login`;
  try {
    const { issuer, clientId } = getOidcConfig(env);
    logoutUrl = `${issuer}/protocol/openid-connect/logout?client_id=${encodeURIComponent(clientId)}&post_logout_redirect_uri=${encodeURIComponent(`${trusted.origin}/login`)}`;
  } catch {
    // Keep cookie clearing and DB revocation outcome even if OIDC issuer config is unavailable.
  }
  if (hasValidSession && !dbRevoked) {
    // Keep mf_session and mf_oidc_session cookies so the client can safely retry revocation.
    return {
      status: 503,
      body: { cleared: false, dbRevoked: false, error: 'SESSION_REVOKE_FAILED', logoutUrl },
      isHttps: trusted.isHttps,
      clearCookies: [OIDC_TX_COOKIE],
    };
  }
  return {
    status: 200,
    body: { cleared: true, dbRevoked, logoutUrl },
    isHttps: trusted.isHttps,
    clearCookies: [OIDC_TX_COOKIE, OIDC_SESSION_COOKIE, 'mf_session'],
  };
}

// Retain only known read-only screens. Never put arbitrary query data in a transaction cookie.
export function resumeScreen(input?: string | null): string | undefined {
  if (!input || input.length > 512) return;
  const [path, search] = input.split('?');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!['/applications','/projects','/opportunities','/assessments','/portfolio','/vault','/search',
    '/settings/security','/settings/notifications','/profile/edit','/reviews','/reviews/profile'].includes(path)
    && !(path.startsWith('/opportunities/') && uuid.test(path.slice('/opportunities/'.length)))) return;
  const params = new URLSearchParams(search);
  const safe = new URLSearchParams();
  if (path === '/applications') {
    const tab = params.get('tab');
    if (tab === 'owner' || tab === 'candidate') safe.set('tab', tab);
    const id = params.get('app');
    if (id && uuid.test(id)) safe.set('app', id);
    const step = params.get('step');
    if (step && ['review','interviews','messages'].includes(step)) safe.set('step', step);
  }
  if (path === '/vault') {
    const project = params.get('project');
    if (project && uuid.test(project)) safe.set('project', project);
    const seb = params.get('seb');
    if (seb === '1') safe.set('seb', '1');
    const step = params.get('step');
    if (step && ['create','manage','grants'].includes(step)) safe.set('step', step);
  }
  return safe.size ? path+'?'+safe.toString() : path;
}
