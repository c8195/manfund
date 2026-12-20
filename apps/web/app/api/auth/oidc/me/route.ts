import { NextRequest, NextResponse } from 'next/server';
import { OIDC_SESSION_COOKIE, verifyCookiePayload, type OidcSessionUser } from '../../../../../lib/oidc-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const user = verifyCookiePayload<OidcSessionUser>(req.cookies.get(OIDC_SESSION_COOKIE)?.value);
  if (!user || user.expiresAt < Date.now()) {
    return NextResponse.json({ authenticated: false, user: null }, { headers: { 'cache-control': 'no-store' } });
  }
  return NextResponse.json({ authenticated: true, user }, { headers: { 'cache-control': 'no-store' } });
}
