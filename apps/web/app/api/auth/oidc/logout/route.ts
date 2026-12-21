import { NextRequest, NextResponse } from 'next/server';
import { getOidcConfig, OIDC_SESSION_COOKIE, OIDC_TX_COOKIE } from '../../../../../lib/oidc-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin');
  const sameOrigin = origin && (() => {
    try { return new URL(origin).host === req.headers.get('host') && new URL(origin).protocol === req.nextUrl.protocol; } catch { return false; }
  })();
  if (!sameOrigin) {
    return NextResponse.json({ error: 'ORIGIN_DENIED' }, { status: 403 });
  }
  const { issuer, clientId } = getOidcConfig();
  const isHttps = req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
  const logoutUrl = `${issuer}/protocol/openid-connect/logout?client_id=${encodeURIComponent(clientId)}&post_logout_redirect_uri=${encodeURIComponent(`${origin}/login`)}`;
  const res = NextResponse.json({ cleared: true, logoutUrl });
  res.cookies.set(OIDC_TX_COOKIE, '', { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 0 });
  res.cookies.set(OIDC_SESSION_COOKIE, '', { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 0 });
  res.cookies.set('mf_session', '', { httpOnly: true, sameSite: 'lax', secure: isHttps, path: '/', maxAge: 0 });
  return res;
}
