import { NextRequest, NextResponse } from 'next/server';
import {
  createRequestLogger,
  resolveTraceId,
} from '../../../../../packages/platform/http-middleware.mjs';
import {
  CspReportSchema,
  parseWithSchema,
} from '../../../../../packages/platform/validation.mjs';

export const dynamic = 'force-dynamic';

const MAX_CSP_REPORT_BYTES = 16 * 1024;
const CSP_KEYWORD_RE = /^(?:inline|eval|self|wasm-eval|wasm-unsafe-eval|unsafe-inline|unsafe-eval|trusted-types-eval|none|report-sample)$/i;

function sanitizeCspUri(rawUri: unknown): string | undefined {
  if (typeof rawUri !== 'string') return undefined;
  const trimmed = rawUri.trim();
  if (!trimmed) return undefined;
  if (CSP_KEYWORD_RE.test(trimmed)) return trimmed.toLowerCase();

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:')) return 'data:';
  if (lower.startsWith('blob:')) return 'blob:';
  if (lower.startsWith('about:')) return 'about:';
  if (lower.startsWith('javascript:')) return 'javascript:';

  try {
    const isAbsolute = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
    const parsed = isAbsolute
      ? new URL(trimmed)
      : new URL(trimmed, 'https://placeholder.invalid');
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    if (!isAbsolute) {
      return parsed.pathname || '/';
    }
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return trimmed
      .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/i, '$1')
      .replace(/[?#].*$/, '')
      .slice(0, 512);
  }
}

async function readBoundedCspBytes(req: NextRequest): Promise<{ ok: true; text: string } | { ok: false }> {
  const rawLength = req.headers.get('content-length');
  if (rawLength !== null && rawLength.trim() !== '') {
    const parsedLength = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_CSP_REPORT_BYTES) {
      if (req.body) {
        await req.body.cancel().catch(() => {});
      }
      return { ok: false };
    }
  }

  if (!req.body) {
    return { ok: true, text: '' };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > MAX_CSP_REPORT_BYTES) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return { ok: true, text: '' };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

function normalizeSanitizedReports(payload: unknown) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && 'csp-report' in payload) {
    const rep = (payload as { 'csp-report': Record<string, unknown> })['csp-report'];
    return [{
      format: 'csp-report',
      documentUri: sanitizeCspUri(rep['document-uri']),
      blockedUri: sanitizeCspUri(rep['blocked-uri']),
      referrer: sanitizeCspUri(rep.referrer),
      sourceFile: sanitizeCspUri(rep['source-file']),
      effectiveDirective: typeof rep['effective-directive'] === 'string'
        ? rep['effective-directive']
        : (typeof rep['violated-directive'] === 'string' ? rep['violated-directive'] : undefined),
      disposition: rep.disposition,
      lineNumber: rep['line-number'],
      columnNumber: rep['column-number'],
      statusCode: rep['status-code'],
    }];
  }

  const items = Array.isArray(payload) ? payload : [payload];
  return items.map((entry) => {
    const item = entry as { url?: unknown; body?: Record<string, unknown> };
    const body = item.body ?? {};
    return {
      format: 'reports+json',
      url: sanitizeCspUri(item.url),
      documentUri: sanitizeCspUri(body.documentURL),
      blockedUri: sanitizeCspUri(body.blockedURL),
      referrer: sanitizeCspUri(body.referrer),
      sourceFile: sanitizeCspUri(body.sourceFile),
      effectiveDirective: typeof body.effectiveDirective === 'string' ? body.effectiveDirective : undefined,
      disposition: body.disposition,
      lineNumber: body.lineNumber,
      columnNumber: body.columnNumber,
      statusCode: body.statusCode,
    };
  });
}

export async function POST(req: NextRequest) {
  const traceId = resolveTraceId(req);
  const bounded = await readBoundedCspBytes(req);
  if (!bounded.ok) {
    return NextResponse.json(
      { error: 'PAYLOAD_TOO_LARGE' },
      {
        status: 413,
        headers: {
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-correlation-id': traceId,
        },
      },
    );
  }

  if (!bounded.text.trim()) {
    return NextResponse.json(
      { error: 'INVALID_CSP_REPORT' },
      {
        status: 400,
        headers: {
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-correlation-id': traceId,
        },
      },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bounded.text);
  } catch {
    return NextResponse.json(
      { error: 'INVALID_JSON' },
      {
        status: 400,
        headers: {
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-correlation-id': traceId,
        },
      },
    );
  }

  const validated = parseWithSchema(CspReportSchema, parsed, { code: 'INVALID_CSP_REPORT' });
  if (!validated.ok) {
    return NextResponse.json(
      { error: validated.code, errors: validated.errors },
      {
        status: 400,
        headers: {
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-correlation-id': traceId,
        },
      },
    );
  }

  const reports = normalizeSanitizedReports(validated.data);
  const logger = createRequestLogger({ service: 'manfund-web-csp', traceId });
  logger.log('warn', 'csp.violation', { count: reports.length, reports });

  return new NextResponse(null, {
    status: 204,
    headers: {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-correlation-id': traceId,
    },
  });
}
