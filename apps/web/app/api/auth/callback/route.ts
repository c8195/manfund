import { createHash, createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import { providerMfa } from '../../../../../../packages/identity/provider-mfa.mjs';
import { providerRecovery } from '../../../../../../packages/identity/provider-recovery.mjs';
import { NextRequest, NextResponse } from 'next/server';
import {
  getOidcConfig, resumeScreen,
  OIDC_SESSION_COOKIE,
  OIDC_TX_COOKIE,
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

export async function GET(req: NextRequest) {
  const requestUrl = new URL(req.url);
  requestUrl.host = req.headers.get('host') ?? requestUrl.host;
  const origin = requestUrl.origin;
  const errParam = req.nextUrl.searchParams.get('error');
  if (errParam) {
    return NextResponse.redirect(`${origin}/login?oidc_error=${encodeURIComponent(errParam)}`);
  }

  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const tx = verifyCookiePayload<TxCookie>(req.cookies.get(OIDC_TX_COOKIE)?.value);

  if (!code || !state || !tx || tx.exp < Date.now() || tx.state !== state) {
    return NextResponse.redirect(`${origin}/login?oidc_error=invalid_state`);
  }

  const { issuer, clientId } = getOidcConfig();
  if(tx.purpose && tx.sessionHash!==createHash('sha256').update(req.cookies.get('mf_session')?.value ?? '').digest('hex')) return NextResponse.redirect(`${origin}/settings/security?mfa_error=session_changed`);
  try {
    const disc = (await (await fetch(`${issuer}/.well-known/openid-configuration`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    })).json()) as { token_endpoint: string; jwks_uri: string };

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
      return NextResponse.redirect(`${origin}/login?oidc_error=token_exchange_failed`);
    }
    const tokens = (await tokRes.json()) as { id_token?: string };
    if (!tokens.id_token) {
      return NextResponse.redirect(`${origin}/login?oidc_error=missing_id_token`);
    }

    const parts = tokens.id_token.split('.');
    if (parts.length !== 3) {
      return NextResponse.redirect(`${origin}/login?oidc_error=invalid_jwt`);
    }
    const [hdrB64, payB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(hdrB64, 'base64url').toString('utf8')) as { kid?: string; alg?: string };
    const payload = JSON.parse(Buffer.from(payB64, 'base64url').toString('utf8')) as {
      iss?: string; azp?: string; aud?: string | string[]; sub?: string; nonce?: string; exp?: number;
      email?: string; email_verified?: boolean; name?: string; preferred_username?: string;
      amr?: unknown; auth_time?: number;
    };

    const jwks = (await (await fetch(disc.jwks_uri, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    })).json()) as { keys: (JsonWebKey & { kid?: string; kty?: string })[] };

    const jwk = jwks.keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk || header.alg !== 'RS256') {
      return NextResponse.redirect(`${origin}/login?oidc_error=jwks_key_missing`);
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
      return NextResponse.redirect(`${origin}/login?oidc_error=token_verification_failed`);
    }

    if (tx.purpose && payload.sub !== tx.expectedSubject) return NextResponse.redirect(`${origin}/settings/security?mfa_error=account_changed`);
    const recovered = providerRecovery(payload);
    const mfa = recovered ? null : providerMfa(payload);
    if (tx.purpose === 'verify-mfa' && !mfa) {
      const hasOtpAmr = Array.isArray(payload.amr) && payload.amr.some((m) => m === 'otp' || m === 'totp');
      const reason = hasOtpAmr ? 'stale_auth_time' : 'missing_amr_otp';
      return NextResponse.redirect(`${origin}/settings/security?mfa_error=verification_required&reason=${reason}`);
    }
    const existingOidc = verifyCookiePayload<OidcSessionUser>(req.cookies.get(OIDC_SESSION_COOKIE)?.value);
    const preservedProvider =
      tx.purpose && existingOidc && existingOidc.subject === payload.sub && existingOidc.provider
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

    // Bridge verified OIDC identity into a real PostgreSQL RLS account + mf_session cookie
    const rawApiPort = Number(process.env.API_PORT ?? '3001');
    const bridgeSecret = process.env.OIDC_BRIDGE_SECRET ?? '';
    let dbSessionToken: string | null = null;
    let redirectPath = '/signup';

    if (bridgeSecret && Number.isInteger(rawApiPort) && rawApiPort >= 1 && rawApiPort <= 65535) {
      const bridgeRes = await fetch(`http://127.0.0.1:${rawApiPort}/api/v1/auth/oidc/local-login`, {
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
          deviceId: tx.provider === 'google' ? 'google-oidc' : 'keycloak-oidc',
        }),
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      if (!bridgeRes.ok) {
        return NextResponse.redirect(`${origin}/login?oidc_error=session_bridge_failed`);
      }
      const bridgeData = (await bridgeRes.json()) as {
        account?: { status?: string; ageEligible?: boolean; stage?: string };
        session?: { token?: string };
      };
      dbSessionToken = bridgeData.session?.token ?? null;
      if (!dbSessionToken) return NextResponse.redirect(`${origin}/login?oidc_error=session_bridge_failed`);
      // Read persisted progress with the new account-scoped session, including
      // when the bridge is an older API revision without stage metadata.
      const accountRes = await fetch(`http://127.0.0.1:${rawApiPort}/api/v1/auth/me`, {
        headers: { authorization: `Bearer ${dbSessionToken}` },
        cache: 'no-store', signal: AbortSignal.timeout(5000),
      });
      if (!accountRes.ok) return NextResponse.redirect(`${origin}/login?oidc_error=account_state_unavailable`);
      const savedAccount = (await accountRes.json()) as { stage?: string };
      const stageRedirect: Record<string, string> = {
        READY: resumeScreen(tx.next) ?? '/',
        NEEDS_PROFILE: '/profile/edit',
        NEEDS_ONBOARDING: '/onboarding',
        NEEDS_CONSENT: '/signup?step=consent',
        NEEDS_PHONE_OTP: '/signup?step=otp',
        NEEDS_EMAIL_VERIFY: '/signup?step=email',
      };
      if (!savedAccount.stage || !Object.hasOwn(stageRedirect,savedAccount.stage)) return NextResponse.redirect(`${origin}/login?oidc_error=account_state_unavailable`);
      redirectPath = stageRedirect[savedAccount.stage];
      if(tx.purpose) redirectPath='/settings/security?mfa='+ (tx.purpose==='setup-recovery'?'recovery_returned':mfa?'verified':'setup_returned');
    } else {
      redirectPath = '/login?oidc_status=connected';
    }

    const res = NextResponse.redirect(`${origin}${redirectPath}`);
    const isHttps = req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
    res.cookies.set(OIDC_TX_COOKIE, '', { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 0 });
    res.cookies.set(
      OIDC_SESSION_COOKIE,
      signCookiePayload(sessionUser),
      { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 3600 },
    );
    if (dbSessionToken) {
      res.cookies.set(
        'mf_session',
        dbSessionToken,
        { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 3600 },
      );
    }
    return res;
  } catch {
    return NextResponse.redirect(`${origin}/login?oidc_error=callback_error`);
  }
}
