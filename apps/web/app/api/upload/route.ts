import { NextRequest, NextResponse } from 'next/server';
import { resolveServiceUrl } from '../../../../../packages/platform/service-discovery.mjs';

const SESSION_COOKIE = 'mf_session';
const MAX_PNG_BYTES = 40960;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isSameOrigin(req: NextRequest): boolean {
  const secFetchSite = req.headers.get('sec-fetch-site');
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  // Never let x-mf-csrf bypass a mismatched Origin header (DEF-006).
  if (origin) {
    if (!host) return false;
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return req.headers.get('x-mf-csrf') === '1';
}

/**
 * Multipart upload adapter for Uppy portfolio uploads.
 * Validates CSRF, size, and PNG magic bytes before forwarding base64 payload
 * to the PostgreSQL-backed quarantine route with HttpOnly session auth.
 */
export async function POST(req: NextRequest) {
  const explicitAuth = req.headers.get('authorization');
  const cookieToken = req.cookies.get(SESSION_COOKIE)?.value;

  if (!explicitAuth && cookieToken && !isSameOrigin(req)) {
    return NextResponse.json({ error: 'CSRF_DENIED' }, { status: 403 });
  }
  const token = explicitAuth
    ? explicitAuth
    : cookieToken && /^[A-Za-z0-9_-]{16,128}$/.test(cookieToken)
      ? `Bearer ${cookieToken}`
      : null;

  if (!token) {
    return NextResponse.json({ error: 'SESSION_REQUIRED' }, { status: 401 });
  }

  let portfolioUrl: string;
  try {
    portfolioUrl = resolveServiceUrl('api', { path: '/api/v1/profile/portfolio' });
  } catch {
    return NextResponse.json({ error: 'INVALID_API_PORT' }, { status: 500 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'INVALID_UPLOAD' }, { status: 400 });
  }

  const title = String(form.get('title') ?? '').trim();
  const rightsDeclared = form.get('rightsDeclared') === 'true';
  if (!title) {
    return NextResponse.json({ error: 'TITLE_REQUIRED' }, { status: 400 });
  }
  if (!rightsDeclared) {
    return NextResponse.json({ error: 'RIGHTS_DECLARATION_REQUIRED' }, { status: 400 });
  }

  let pngBase64: string | undefined;
  const entry = form.get('file');
  if (entry instanceof File) {
    if (entry.size === 0 || entry.size > MAX_PNG_BYTES) {
      return NextResponse.json({ error: 'INVALID_IMAGE' }, { status: 400 });
    }
    if (entry.type && entry.type !== 'image/png') {
      return NextResponse.json({ error: 'INVALID_IMAGE' }, { status: 400 });
    }
    const bytes = new Uint8Array(await entry.arrayBuffer());
    const validMagic = bytes.length >= 24 && PNG_MAGIC.every((b, i) => bytes[i] === b);
    if (!validMagic) {
      return NextResponse.json({ error: 'INVALID_IMAGE' }, { status: 400 });
    }
    pngBase64 = Buffer.from(bytes).toString('base64');
  }

  try {
    const upstream = await fetch(portfolioUrl, {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        title,
        rightsDeclared,
        ...(pngBase64 ? { png: pngBase64 } : {}),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json({ error: 'API_UNAVAILABLE' }, { status: 503 });
  }
}
