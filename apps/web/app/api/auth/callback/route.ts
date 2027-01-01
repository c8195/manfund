import { createHash, createPublicKey, randomUUID, verify, type JsonWebKey } from 'node:crypto';
import { providerMfa } from '../../../../../../packages/identity/provider-mfa.mjs';
import { providerRecovery } from '../../../../../../packages/identity/provider-recovery.mjs';
import { NextRequest, NextResponse } from 'next/server';
import {
  createRequestLogger,
  extractClientIp,
  fetchOidcDiscovery,
  fetchOidcJwks,
  getOidcConfig,
  isReleaseServiceMode,
  isTrustedHttpsRequest,
  logAuthFailure,
  maskIpForSession,
  OIDC_SESSION_COOKIE,
  OIDC_TX_COOKIE,
  resolveApiServiceUrl,
  resolveTrustedRequestOrigin,
  resumeScreen,
  sanitizeUserAgentSummary,
  signCookiePayload,
  verifyCookiePayload,
  type OidcSessionUser,
} from '../../../../lib/oidc-server';

export const dynamic = 'force-dynamic';

interface TxCookie {
  next?: string;
  state: string;
  nonce: string;
  codeVerifier: string;
  callbackUrl: string;
  provider: string;
  exp: number;
  purpose?: 'setup-mfa' | 'verify-mfa' | 'setup-recovery';
  expectedSubject?: string;
  sessionHash?: string;
}

const DEVICE_ID_RE = /^[a-z0-9_-]{8,64}$/i;

export async function GET(req: NextRequest) {
  const logger = createRequestLogger({ service: 'web-oidc-callback', sink: line => console.warn(line) });
  const { origin } = resolveTrustedRequestOrigin(req, { nextUrlProtocol: req.nextUrl.protocol });
  const isHttps = isTrustedHttpsRequest(req, { nextUrlProtocol: req.nextUrl.protocol });
  const redirectWithTxCleanup = (url: string, clearTx = true) => {
    const res = NextResponse.redirect(url);
    if (clearTx) {
      res.cookies.set(OIDC_TX_COOKIE, '', { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 0 });
    }
    return res;
  };
  const revokeOrphanSession = async (sessionToken: string | null) => {
    if (!sessionToken) return;
    try {
      const revokeUrl = resolveApiServiceUrl('/api/v1/auth/session/revoke');
      const revokeRes = await fetch(revokeUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ current: true }),
        cache: 'no-store',
        signal: AbortSignal.timeout(2000),
      });
      if (!revokeRes.ok && revokeRes.status !== 401) {
        logAuthFailure(logger, {
          internalCode: 'orphan_session_revoke_failed',
          surface: 'login',
          detail: { status: revokeRes.status },
        });
      }
    } catch (err) {
      logAuthFailure(logger, {
        internalCode: 'orphan_session_revoke_failed',
        surface: 'login',
        detail: { reason: err instanceof Error ? err.message : 'UNKNOWN' },
      });
    }
  };
  const tx = verifyCookiePayload<TxCookie>(req.cookies.get(OIDC_TX_COOKIE)?.value);
  const state = req.nextUrl.searchParams.get('state');
  const errParam = req.nextUrl.searchParams.get('error');
  if (errParam) {
    logAuthFailure(logger, { internalCode: errParam, surface: 'login' });
    const shouldClearTx = !tx || tx.exp < Date.now() || (Boolean(state) && tx.state === state);
    return redirectWithTxCleanup(`${origin}/login?oidc_error=${encodeURIComponent(errParam)}`, shouldClearTx);
  }

  const code = req.nextUrl.searchParams.get('code');

  if (!code || !state || !tx || tx.exp < Date.now() || tx.state !== state) {
    logAuthFailure(logger, { internalCode: 'invalid_state', surface: 'login' });
    const shouldClearTx = !tx || tx.exp < Date.now() || tx.state === state;
    return redirectWithTxCleanup(`${origin}/login?oidc_error=invalid_state`, shouldClearTx);
  }

  let issuer: string;
  let clientId: string;
  try {
    ({ issuer, clientId } = getOidcConfig());
  } catch (err) {
    logAuthFailure(logger, {
      internalCode: 'oidc_misconfigured',
      surface: 'login',
      detail: { reason: err instanceof Error ? err.message : 'UNKNOWN' },
    });
    return redirectWithTxCleanup(`${origin}/login?oidc_error=oidc_misconfigured`);
  }
  if (tx.purpose && tx.sessionHash !== createHash('sha256').update(req.cookies.get('mf_session')?.value ?? '').digest('hex')) {
    logAuthFailure(logger, { internalCode: 'session_changed', surface: 'recovery', detail: { purpose: tx.purpose } });
    return redirectWithTxCleanup(`${origin}/settings/security?mfa_error=session_changed`);
  }

  let dbSessionToken: string | null = null;
  try {
    const discRes = await fetchOidcDiscovery(issuer);
    if (!discRes.ok) {
      logAuthFailure(logger, { internalCode: 'provider_unavailable', surface: 'login', detail: { status: discRes.status, provider: tx.provider } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=provider_unavailable`);
    }
    const disc = (await discRes.json()) as { token_endpoint: string; jwks_uri: string };

    // Never retry token_endpoint after authorization code consumption.
    const tokRes = await fetch(disc.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: tx.callbackUrl,
        code_verifier: tx.codeVerifier,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (!tokRes.ok) {
      logAuthFailure(logger, { internalCode: 'token_exchange_failed', surface: 'login', detail: { status: tokRes.status, provider: tx.provider } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=token_exchange_failed`);
    }
    const tokens = (await tokRes.json()) as { id_token?: string };
    if (!tokens.id_token) {
      logAuthFailure(logger, { internalCode: 'missing_id_token', surface: 'login', detail: { provider: tx.provider } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=missing_id_token`);
    }

    const parts = tokens.id_token.split('.');
    if (parts.length !== 3) {
      logAuthFailure(logger, { internalCode: 'invalid_jwt', surface: 'login', detail: { provider: tx.provider } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=invalid_jwt`);
    }
    const [hdrB64, payB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(hdrB64, 'base64url').toString('utf8')) as { kid?: string; alg?: string };
    const payload = JSON.parse(Buffer.from(payB64, 'base64url').toString('utf8')) as {
      iss?: string; azp?: string; aud?: string | string[]; sub?: string; nonce?: string; exp?: number;
      email?: string; email_verified?: boolean; name?: string; preferred_username?: string;
      amr?: unknown; auth_time?: number;
    };

    const jwksRes = await fetchOidcJwks(disc.jwks_uri);
    if (!jwksRes.ok) {
      logAuthFailure(logger, { internalCode: 'jwks_unavailable', surface: 'login', detail: { status: jwksRes.status, provider: tx.provider } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=provider_unavailable`);
    }
    const jwks = (await jwksRes.json()) as { keys: (JsonWebKey & { kid?: string; kty?: string })[] };

    const jwk = jwks.keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk || header.alg !== 'RS256') {
      logAuthFailure(logger, { internalCode: 'jwks_key_missing', surface: 'login', detail: { provider: tx.provider } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=jwks_key_missing`);
    }
    const pubKey = createPublicKey({ key: jwk, format: 'jwk' });
    const sigOk = verify('RSA-SHA256', Buffer.from(`${hdrB64}.${payB64}`), pubKey, Buffer.from(sigB64, 'base64url'));
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (
      !sigOk ||
      payload.iss !== issuer ||
      !audList.includes(clientId) ||
      audList.some(aud => typeof aud !== 'string' || !aud) ||
      ((audList.length > 1 || payload.azp !== undefined) && payload.azp !== clientId) ||
      payload.nonce !== tx.nonce ||
      typeof payload.sub !== 'string' || !payload.sub.trim() ||
      typeof payload.exp !== 'number' || !Number.isSafeInteger(payload.exp) || payload.exp <= Date.now() / 1000
    ) {
      logAuthFailure(logger, { internalCode: 'token_verification_failed', surface: 'login', detail: { provider: tx.provider } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=token_verification_failed`);
    }

    if (tx.purpose && payload.sub !== tx.expectedSubject) {
      logAuthFailure(logger, { internalCode: 'account_changed', surface: 'recovery', detail: { purpose: tx.purpose } });
      return redirectWithTxCleanup(`${origin}/settings/security?mfa_error=account_changed`);
    }
    const recovered = providerRecovery(payload);
    const mfa = recovered ? null : providerMfa(payload);
    if (tx.purpose === 'verify-mfa' && !mfa) {
      const hasOtpAmr = Array.isArray(payload.amr) && payload.amr.some((m) => m === 'otp' || m === 'totp');
      const reason = hasOtpAmr ? 'stale_auth_time' : 'missing_amr_otp';
      logAuthFailure(logger, { internalCode: 'verification_required', surface: 'recovery', detail: { reason } });
      return redirectWithTxCleanup(`${origin}/settings/security?mfa_error=verification_required&reason=${reason}`);
    }
    const existingOidc = verifyCookiePayload<OidcSessionUser>(req.cookies.get(OIDC_SESSION_COOKIE)?.value);
    const preservedProvider =
      tx.purpose && existingOidc && existingOidc.issuer === issuer && existingOidc.subject === payload.sub && existingOidc.provider
        ? existingOidc.provider
        : tx.provider;
    const sessionUser: OidcSessionUser = {
      issuer,
      subject: payload.sub,
      email: payload.email ?? payload.preferred_username ?? payload.sub,
      name: payload.name ?? payload.preferred_username ?? payload.email ?? 'MAN-FUND Creator',
      emailVerified: Boolean(payload.email_verified),
      provider: preservedProvider,
      authenticatedAt: Date.now(),
      expiresAt: Date.now() + 3600_000,
    };

    const existingDeviceId = req.cookies.get('mf_oidc_device_id')?.value ?? '';
    const devicePrefix = tx.provider === 'google' ? 'google' : 'keycloak';
    const deviceId = DEVICE_ID_RE.test(existingDeviceId)
      ? existingDeviceId
      : `${devicePrefix}-${randomUUID().slice(0, 12)}`;
    const ipMasked = maskIpForSession(extractClientIp(req));
    const userAgentSummary = sanitizeUserAgentSummary(req.headers.get('user-agent'));

    // Bridge verified OIDC identity into a real PostgreSQL RLS account + mf_session cookie
    let apiLocalLoginUrl: string | null = null;
    let apiMeUrl: string | null = null;
    try {
      apiLocalLoginUrl = resolveApiServiceUrl('/api/v1/auth/oidc/local-login');
      apiMeUrl = resolveApiServiceUrl('/api/v1/auth/me');
    } catch {
      apiLocalLoginUrl = null;
      apiMeUrl = null;
    }
    const bridgeSecret = process.env.OIDC_BRIDGE_SECRET?.trim() ?? '';
    const hasBridgeSecret = isReleaseServiceMode() ? bridgeSecret.length >= 32 : Boolean(bridgeSecret);
    let dbSessionExpiresAt = Date.now() + 8 * 3600_000;
    let redirectPath = '/signup';

    if (!hasBridgeSecret || !apiLocalLoginUrl || !apiMeUrl) {
      logAuthFailure(logger, {
        internalCode: 'session_bridge_unavailable',
        surface: 'login',
        detail: { provider: tx.provider },
      });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=session_bridge_unavailable`);
    }

    const bridgeRes = await fetch(apiLocalLoginUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-mf-bridge-secret': bridgeSecret,
      },
      body: JSON.stringify({
        issuer,
        audience: clientId,
        subject: payload.sub,
        email: sessionUser.email,
        emailVerified: sessionUser.emailVerified,
        subjectExpiresAt: (payload.exp ?? 0) * 1000,
        mfa,
        recovered,
        deviceId,
        ipMasked,
        userAgentSummary,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!bridgeRes.ok) {
      logAuthFailure(logger, { internalCode: 'session_bridge_failed', surface: 'login', detail: { status: bridgeRes.status } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=session_bridge_failed`);
    }
    const bridgeData = (await bridgeRes.json()) as {
      account?: { status?: string; ageEligible?: boolean; stage?: string };
      session?: { token?: string; expiresAt?: number };
    };
    dbSessionToken = bridgeData.session?.token ?? null;
    if (typeof bridgeData.session?.expiresAt === 'number' && Number.isFinite(bridgeData.session.expiresAt) && bridgeData.session.expiresAt > Date.now()) {
      dbSessionExpiresAt = bridgeData.session.expiresAt;
    }
    if (!dbSessionToken) {
      logAuthFailure(logger, { internalCode: 'session_bridge_failed', surface: 'login', detail: { reason: 'missing_token' } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=session_bridge_failed`);
    }
    // Read persisted progress with the new account-scoped session, including
    // when the bridge is an older API revision without stage metadata.
    const accountRes = await fetch(apiMeUrl, {
      headers: { authorization: `Bearer ${dbSessionToken}` },
      cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    if (!accountRes.ok) {
      await revokeOrphanSession(dbSessionToken);
      logAuthFailure(logger, { internalCode: 'account_state_unavailable', surface: 'login', detail: { status: accountRes.status } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=account_state_unavailable`);
    }
    const savedAccount = (await accountRes.json()) as { stage?: string };
    const stageRedirect: Record<string, string> = {
      READY: resumeScreen(tx.next) ?? '/',
      NEEDS_PROFILE: '/profile/edit',
      NEEDS_ONBOARDING: '/onboarding',
      NEEDS_CONSENT: '/signup?step=consent',
      NEEDS_PHONE_OTP: '/signup?step=otp',
      NEEDS_EMAIL_VERIFY: '/signup?step=email',
    };
    if (!savedAccount.stage || !Object.hasOwn(stageRedirect, savedAccount.stage)) {
      await revokeOrphanSession(dbSessionToken);
      logAuthFailure(logger, { internalCode: 'account_state_unavailable', surface: 'login', detail: { reason: 'invalid_stage' } });
      return redirectWithTxCleanup(`${origin}/login?oidc_error=account_state_unavailable`);
    }
    redirectPath = stageRedirect[savedAccount.stage];
    if (tx.purpose) {
      redirectPath = '/settings/security?mfa=' + (tx.purpose === 'setup-recovery' ? 'recovery_returned' : mfa ? 'verified' : 'setup_returned');
    }

    const sessionMaxAge = Math.max(60, Math.min(86400, Math.floor((dbSessionExpiresAt - Date.now()) / 1000)));
    sessionUser.expiresAt = Date.now() + sessionMaxAge * 1000;
    const res = NextResponse.redirect(`${origin}${redirectPath}`);
    res.cookies.set(OIDC_TX_COOKIE, '', { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 0 });
    res.cookies.set(
      OIDC_SESSION_COOKIE,
      signCookiePayload(sessionUser),
      { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: sessionMaxAge },
    );
    res.cookies.set(
      'mf_oidc_device_id',
      deviceId,
      { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 365 * 24 * 60 * 60 },
    );
    if (dbSessionToken) {
      res.cookies.set(
        'mf_session',
        dbSessionToken,
        { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: sessionMaxAge },
      );
    }
    return res;
  } catch (err) {
    await revokeOrphanSession(dbSessionToken);
    logAuthFailure(logger, {
      internalCode: 'callback_error',
      surface: 'login',
      detail: { reason: err instanceof Error ? err.message : 'UNKNOWN' },
    });
    return redirectWithTxCleanup(`${origin}/login?oidc_error=callback_error`);
  }
}
