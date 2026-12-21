import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const OIDC_TX_COOKIE = 'mf_oidc_tx';
export const OIDC_SESSION_COOKIE = 'mf_oidc_session';

const FALLBACK_KEY = randomBytes(32);

function signingKey(): Buffer {
  const configured = process.env.OIDC_COOKIE_SECRET?.trim();
  const isLive = process.env.MANFUND_MODE === 'live';
  if (configured && configured.length >= (isLive ? 32 : 16)) {
    return Buffer.from(configured, 'utf8');
  }
  if (isLive) {
    throw new Error('OIDC_COOKIE_SECRET (>=32 chars) is required in live mode');
  }
  return FALLBACK_KEY;
}

export function getOidcConfig() {
  const issuer = (process.env.OIDC_ISSUER || 'http://127.0.0.1:18080/realms/manfund').replace(/\/+$/, '');
  const clientId = process.env.OIDC_CLIENT_ID || 'manfund-web';
  return { issuer, clientId };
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
  return safe.size ? path+'?'+safe.toString() : path;
}
