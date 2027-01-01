import { createHash, randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  createRequestLogger,
  fetchOidcDiscovery,
  getOidcConfig,
  isTrustedHttpsRequest,
  logAuthFailure,
  OIDC_SESSION_COOKIE,
  OIDC_TX_COOKIE,
  resolveTrustedRequestOrigin,
  resumeScreen,
  signCookiePayload,
  verifyCookiePayload,
  type OidcSessionUser,
} from '../../../../../lib/oidc-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const logger = createRequestLogger({ service: 'web-oidc-start', sink: line => console.warn(line) });
  const { origin } = resolveTrustedRequestOrigin(req, { nextUrlProtocol: req.nextUrl.protocol });
  const isHttps = isTrustedHttpsRequest(req, { nextUrlProtocol: req.nextUrl.protocol });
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
    return NextResponse.redirect(`${origin}/login?oidc_error=oidc_misconfigured`);
  }
  const explicitProvider = req.nextUrl.searchParams.get('provider');
  const purpose = req.nextUrl.searchParams.get('purpose');
  const mfaAction = purpose === 'setup-mfa' || purpose === 'verify-mfa' || purpose === 'setup-recovery';
  const activeUser = verifyCookiePayload<OidcSessionUser>(req.cookies.get(OIDC_SESSION_COOKIE)?.value);
  const activeToken = req.cookies.get('mf_session')?.value;
  // Preserve the user's original federated provider (e.g. google) during MFA actions
  // so Google-only accounts are never dropped into a Keycloak password prompt they don't have.
  const provider =
    explicitProvider === 'google'
      ? 'google'
      : explicitProvider === 'keycloak'
        ? 'keycloak'
        : mfaAction && activeUser?.provider === 'google'
          ? 'google'
          : 'keycloak';
  const callbackUrl = `${origin}/api/auth/callback`;
  if (mfaAction && (!activeUser || activeUser.issuer !== issuer || activeUser.expiresAt <= Date.now() || !activeToken)) {
    logAuthFailure(logger, { internalCode: 'session_required', surface: 'recovery', detail: { provider, purpose } });
    return NextResponse.redirect(`${origin}/login?oidc_error=session_required`);
  }

  try {
    const discRes = await fetchOidcDiscovery(issuer);
    if (!discRes.ok) {
      logAuthFailure(logger, { internalCode: 'provider_unavailable', surface: 'login', detail: { provider, status: discRes.status } });
      return NextResponse.redirect(`${origin}/login?oidc_error=provider_unavailable`);
    }
    const disc = (await discRes.json()) as { authorization_endpoint?: string };
    if (!disc.authorization_endpoint) {
      logAuthFailure(logger, { internalCode: 'discovery_invalid', surface: 'login', detail: { provider } });
      return NextResponse.redirect(`${origin}/login?oidc_error=discovery_invalid`);
    }

    const state = randomBytes(16).toString('base64url');
    const nonce = randomBytes(16).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');

    const authUrl = new URL(disc.authorization_endpoint);
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('redirect_uri', callbackUrl);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('nonce', nonce);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    // Do not silently reuse the provider account from a previous app session.
    authUrl.searchParams.set('max_age', '0');
    authUrl.searchParams.set('prompt', provider === 'google' ? 'select_account' : 'login');
    if (provider === 'google') {
      authUrl.searchParams.set('kc_idp_hint', 'google');
    }
    if (mfaAction) authUrl.searchParams.set('prompt', 'login');
    if (purpose === 'setup-mfa') authUrl.searchParams.set('kc_action', 'CONFIGURE_TOTP');
    if (purpose === 'setup-recovery') authUrl.searchParams.set('kc_action', 'CONFIGURE_RECOVERY_AUTHN_CODES');

    const res = NextResponse.redirect(authUrl.href);
    res.cookies.set(
      OIDC_TX_COOKIE,
      signCookiePayload({
        state,
        nonce,
        codeVerifier,
        callbackUrl,
        provider,
        next: mfaAction ? undefined : resumeScreen(req.nextUrl.searchParams.get('next')),
        purpose: mfaAction ? purpose : undefined,
        expectedSubject: mfaAction ? activeUser?.subject : undefined,
        sessionHash: mfaAction ? createHash('sha256').update(activeToken!).digest('hex') : undefined,
        exp: Date.now() + 600_000,
      }),
      { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 600 },
    );
    return res;
  } catch (err) {
    logAuthFailure(logger, {
      internalCode: 'keycloak_unreachable',
      surface: 'login',
      detail: { provider, reason: err instanceof Error ? err.message : 'UNKNOWN' },
    });
    return NextResponse.redirect(`${origin}/login?oidc_error=keycloak_unreachable`);
  }
}
