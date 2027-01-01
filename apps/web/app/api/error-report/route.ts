import { NextRequest, NextResponse } from 'next/server';
import {
  createRequestLogger,
  resolveTraceId,
  resolveTrustedRequestOrigin,
} from '../../../../../packages/platform/http-middleware.mjs';
import { sharedErrorTracker } from '../../../../../packages/platform/error-tracking.mjs';
import { evaluateCorsCsrf } from '../../../../../packages/platform/cors-csrf.mjs';
import { readBoundedErrorBody } from '../../../lib/error-report-body.ts';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const traceId = resolveTraceId(req);
  const origin = req.headers.get('origin');
  const secFetchSite = req.headers.get('sec-fetch-site');
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return NextResponse.json({ error: 'CROSS_ORIGIN_FORBIDDEN' }, { status: 403 });
  }
  if (origin) {
    const trusted = resolveTrustedRequestOrigin(req, {
      nextUrlProtocol: req.nextUrl.protocol,
      env: process.env,
    });
    const cors = evaluateCorsCsrf({
      method: 'POST',
      origin,
      allowedOrigins: trusted.origin ? [trusted.origin] : [],
      hasSessionCookie: false,
    });
    if (!cors.allowed) {
      return NextResponse.json({ error: cors.code }, { status: cors.status });
    }
  }

  const bodyResult = await readBoundedErrorBody(req);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: 'PAYLOAD_TOO_LARGE' }, { status: 413 });
  }

  let parsed: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(bodyResult.text || '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      parsed = raw as Record<string, unknown>;
    }
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const name = typeof parsed.name === 'string' ? parsed.name.slice(0, 80) : 'ClientError';
  const message = typeof parsed.message === 'string' ? parsed.message.slice(0, 512) : 'Unhandled UI error';
  const rawRoute = typeof parsed.route === 'string' ? parsed.route : '/';
  const route = rawRoute.replace(/[?#].*$/, '').slice(0, 200) || '/';
  const digest = typeof parsed.digest === 'string' ? parsed.digest.slice(0, 128) : undefined;

  const syntheticErr = new Error(message);
  syntheticErr.name = name;
  const result = await sharedErrorTracker.captureException(syntheticErr, {
    service: 'manfund-web',
    traceId,
    route,
    level: 'error',
    tags: digest ? { digest } : {},
  });

  createRequestLogger({ service: 'manfund-web', traceId }).log('error', 'client.error_boundary', {
    name,
    route,
    digest,
    eventId: result.eventId,
  });

  return NextResponse.json(
    { ok: true, eventId: result.eventId, traceId },
    { status: 202, headers: { 'cache-control': 'no-store' } },
  );
}
