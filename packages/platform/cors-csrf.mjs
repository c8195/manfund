import { timingSafeEqual } from 'node:crypto';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Enforces CORS origin allowlist and anti-forgery CSRF verification independently
 * of session authentication (MF-017).
 */
export function evaluateCorsCsrf({ method, origin, csrfHeader, csrfCookie, allowedOrigins, hasSessionCookie }) {
  const upper = String(method || 'GET').toUpperCase();
  const isAllowedOrigin = typeof origin === 'string' && allowedOrigins.includes(origin);
  const corsHeaders = isAllowedOrigin
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' }
    : {};

  if (!isAllowedOrigin && origin !== undefined) {
    return { allowed: false, status: 403, code: 'ORIGIN_NOT_ALLOWED', corsHeaders };
  }

  if (safeMethods.has(upper)) {
    return { allowed: true, status: 200, code: 'OK', corsHeaders };
  }

  if (hasSessionCookie) {
    if (!isAllowedOrigin) {
      return { allowed: false, status: 403, code: 'ORIGIN_REQUIRED', corsHeaders };
    }
    if (!csrfHeader || !csrfCookie || !safeEqual(csrfHeader, csrfCookie)) {
      return { allowed: false, status: 403, code: 'CSRF_TOKEN_INVALID', corsHeaders };
    }
  }
  return { allowed: true, status: 200, code: 'OK', corsHeaders };
}
