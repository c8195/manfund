import { NextRequest, NextResponse } from 'next/server';
import { isProtectedRoutePath } from './lib/onboarding-machine';

const SESSION_COOKIE = 'mf_session';
const OIDC_SESSION_COOKIE = 'mf_oidc_session';

/**
 * Edge route guard (Next.js 16 proxy convention, R26 MIT).
 * Immediately redirects unauthenticated requests to protected workspace URLs
 * BEFORE rendering protected page HTML — matching standard progressive app UX.
 *
 * Security note: cookie presence alone is strictly a UX optimization;
 * PostgreSQL RLS, API bearer validation, and AuthProvider's XState stage gate
 * remain the authoritative security boundary.
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (!isProtectedRoutePath(pathname)) {
    return NextResponse.next();
  }

  const hasSession = Boolean(req.cookies.get(SESSION_COOKIE)?.value);
  const hasOidc = Boolean(req.cookies.get(OIDC_SESSION_COOKIE)?.value);

  if (!hasSession && !hasOidc) {
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.search = `?next=${encodeURIComponent(`${pathname}${search}`)}`;
    return NextResponse.redirect(loginUrl, 307);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/onboarding/:path*',
    '/profile/:path*',
    '/portfolio/:path*',
    '/projects/:path*',
    '/opportunities/:path*',
    '/assessments/:path*',
    '/applications/:path*',
    '/vault/:path*',
    '/search/:path*',
    '/settings/:path*',
    '/admin/:path*',
    '/reviews/:path*',
  ],
};
