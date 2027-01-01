import { NextRequest, NextResponse } from 'next/server';
import { isProtectedRoutePath } from './lib/onboarding-machine';
import {
  applyHstsHeader,
  isTrustedHttpsRequest,
} from '../../packages/platform/http-middleware.mjs';

const SESSION_COOKIE = 'mf_session';
const OIDC_SESSION_COOKIE = 'mf_oidc_session';

function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function buildContentSecurityPolicy(nonce: string, isEmbed: boolean): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    isEmbed ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob: http://127.0.0.1:* http://localhost:* https:",
    "frame-src 'self' blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `script-src 'self' 'nonce-${nonce}'`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "connect-src 'self' ws://127.0.0.1:* ws://localhost:* http://127.0.0.1:* http://localhost:*",
    'report-uri /api/csp-report',
    'report-to csp-endpoint',
  ].join('; ');
}

function applySecurityHeaders(
  res: NextResponse,
  opts: { csp: string; isEmbed: boolean; isSafeLink: boolean; isHttps: boolean },
): NextResponse {
  res.headers.set('Content-Security-Policy', opts.csp);
  res.headers.set('Reporting-Endpoints', 'csp-endpoint="/api/csp-report"');
  res.headers.set('X-Frame-Options', opts.isEmbed ? 'SAMEORIGIN' : 'DENY');
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('Referrer-Policy', opts.isSafeLink ? 'no-referrer' : 'strict-origin-when-cross-origin');
  res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  applyHstsHeader(res.headers, {
    isHttps: opts.isHttps,
    enabled: process.env.MANFUND_ENABLE_HSTS === '1',
  });
  if (opts.isSafeLink) {
    res.headers.set('Cache-Control', 'no-store, max-age=0');
  }
  return res;
}

/**
 * Edge route guard & strict nonce CSP (Next.js 16 proxy convention, R26 MIT).
 * - Immediately redirects unauthenticated requests to protected workspace URLs
 *   BEFORE rendering protected page HTML — matching standard progressive app UX.
 * - Attaches a fresh cryptographic per-request nonce (`x-nonce` & `Content-Security-Policy`)
 *   to every HTML page response with `'unsafe-inline'` removed from `script-src`.
 *
 * Security note: cookie presence alone is strictly a UX optimization;
 * PostgreSQL RLS, API bearer validation, and AuthProvider's XState stage gate
 * remain the authoritative security boundary.
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const nonce = generateCspNonce();
  const isEmbed = pathname === '/embed' || pathname.startsWith('/embed/');
  const isSafeLink = pathname === '/l' || pathname.startsWith('/l/');
  const isHttps = isTrustedHttpsRequest(req, { nextUrlProtocol: req.nextUrl.protocol });
  const csp = buildContentSecurityPolicy(nonce, isEmbed);

  if (isProtectedRoutePath(pathname)) {
    const hasSession = Boolean(req.cookies.get(SESSION_COOKIE)?.value);
    const hasOidc = Boolean(req.cookies.get(OIDC_SESSION_COOKIE)?.value);

    if (!hasSession && !hasOidc) {
      const loginUrl = req.nextUrl.clone();
      loginUrl.pathname = '/login';
      loginUrl.search = `?next=${encodeURIComponent(`${pathname}${search}`)}`;
      return applySecurityHeaders(NextResponse.redirect(loginUrl, 307), {
        csp,
        isEmbed,
        isSafeLink,
        isHttps,
      });
    }
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const res = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  return applySecurityHeaders(res, { csp, isEmbed, isSafeLink, isHttps });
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
    '/offers/:path*',
    '/engagements/:path*',
    '/vault/:path*',
    '/credits/:path*',
    '/prodops/:path*',
    '/sandbox/:path*',
    '/channels/:path*',
    '/messages/:path*',
    '/bookmarks/:path*',
    '/media/:path*',
    '/moderation/:path*',
    '/articles/new/:path*',
    '/bots/:path*',
    '/oauth/:path*',
    '/search/:path*',
    '/settings/:path*',
    '/admin/:path*',
    '/reviews/:path*',
    '/l/:path*',
    '/((?!api|_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.webmanifest|icon\\.svg|oembed|\\.well-known).*)',
  ],
};
