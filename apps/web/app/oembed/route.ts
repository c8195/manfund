import { NextRequest, NextResponse } from 'next/server';
import { resolveServiceUrl } from '../../../../packages/platform/service-discovery.mjs';

export async function GET(req: NextRequest) {
  let oembedUrl: string;
  try {
    oembedUrl = resolveServiceUrl('api', { path: '/api/v1/discovery/oembed' });
  } catch {
    return NextResponse.json(
      { error: 'INVALID_API_URL' },
      {
        status: 500,
        headers: {
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      },
    );
  }
  const target = new URL(oembedUrl);
  for (const key of ['url', 'format', 'maxwidth'] as const) {
    const val = req.nextUrl.searchParams.get(key);
    if (val !== null) {
      target.searchParams.set(key, val);
    }
  }

  try {
    // Strictly public oEmbed delegation: never forward cookies or Authorization headers.
    const upstream = await fetch(target.href, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'API_UNAVAILABLE' },
      {
        status: 503,
        headers: {
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      },
    );
  }
}
