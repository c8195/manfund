import { randomUUID } from 'node:crypto';
import { redactValue } from './logger.mjs';
import { validateOutboundEgressUrl } from './egress.mjs';

/**
 * Parse a GlitchTip / Sentry-compatible DSN (`https://<publicKey>@<host>/<projectId>`).
 * Avoids Sentry server FSL (R16) by supporting self-hosted MIT GlitchTip or local sink.
 */
export function parseErrorTrackerDsn(dsn) {
  if (!dsn || typeof dsn !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(dsn.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const publicKey = parsed.username;
  const projectId = parsed.pathname.replace(/^\/+|\/+$/g, '');
  if (!publicKey || !/^\d+$/.test(projectId)) return null;
  const basePath = `${parsed.protocol}//${parsed.host}`;
  return {
    protocol: parsed.protocol,
    host: parsed.host,
    hostname: parsed.hostname,
    publicKey,
    projectId,
    envelopeUrl: `${basePath}/api/${projectId}/envelope/`,
  };
}

function normalizeErrorPayload(error, { service, traceId, level, route, tags, extra, knownSecrets }) {
  const name = error instanceof Error ? error.name : 'Error';
  const rawMessage = error instanceof Error ? error.message : String(error ?? 'UNKNOWN_ERROR');
  const rawStack = error instanceof Error ? String(error.stack || '') : '';
  const scrubbedMessage = String(redactValue(rawMessage, knownSecrets)).slice(0, 512);
  const scrubbedStack = String(redactValue(rawStack, knownSecrets))
    .split('\n')
    .slice(0, 12)
    .join('\n')
    .slice(0, 2048);

  return {
    event_id: randomUUID().replaceAll('-', ''),
    timestamp: new Date().toISOString(),
    level: ['fatal', 'error', 'warning', 'info'].includes(level) ? level : 'error',
    platform: 'node',
    logger: String(service || 'manfund').slice(0, 64),
    tags: redactValue({ service: service || 'manfund', traceId: traceId || '', route: route || '', ...(tags || {}) }, knownSecrets),
    extra: redactValue(extra || {}, knownSecrets),
    exception: {
      values: [{ type: name.slice(0, 80), value: scrubbedMessage, stacktrace_preview: scrubbedStack }],
    },
  };
}

export function formatSentryEnvelope(dsnInfo, event) {
  const header = JSON.stringify({
    event_id: event.event_id,
    sent_at: new Date().toISOString(),
    dsn: `${dsnInfo.protocol}//${dsnInfo.publicKey}@${dsnInfo.host}/${dsnInfo.projectId}`,
  });
  const itemHeader = JSON.stringify({ type: 'event', content_type: 'application/json' });
  return `${header}\n${itemHeader}\n${JSON.stringify(event)}\n`;
}

/**
 * Clean-room GlitchTip-compatible redacted error tracker with deduplication,
 * ring-buffer local sink fallback (zero external calls when DSN unset), and SSRF validation.
 */
export function createErrorTracker({
  service = 'manfund-api',
  dsn = process.env.GLITCHTIP_DSN || '',
  mode = process.env.MANFUND_MODE || process.env.MANFUND_ENV || 'local',
  maxLocalEvents = 100,
  dedupeWindowMs = 10_000,
  allowedHosts = (process.env.ERROR_TRACKER_ALLOWED_HOSTS || '').split(',').map(s => s.trim()).filter(Boolean),
  fetchImpl = globalThis.fetch,
  knownSecrets = [],
  nowFn = () => Date.now(),
} = {}) {
  const dsnInfo = parseErrorTrackerDsn(dsn);
  const localEvents = [];
  const recentFingerprints = new Map();
  let suppressedDuplicates = 0;

  function fingerprint(event) {
    const first = event.exception?.values?.[0];
    return `${event.tags?.service || ''}|${first?.type || ''}|${first?.value || ''}|${event.tags?.route || ''}`;
  }

  function pruneFingerprints(now) {
    for (const [k, exp] of recentFingerprints.entries()) {
      if (exp <= now) recentFingerprints.delete(k);
    }
  }

  async function captureException(error, ctx = {}) {
    const now = nowFn();
    pruneFingerprints(now);
    const event = normalizeErrorPayload(error, {
      service: ctx.service || service,
      traceId: ctx.traceId,
      level: ctx.level || 'error',
      route: ctx.route,
      tags: ctx.tags,
      extra: ctx.extra,
      knownSecrets,
    });
    const fp = fingerprint(event);
    if ((recentFingerprints.get(fp) ?? 0) > now) {
      suppressedDuplicates += 1;
      return { captured: false, deduplicated: true, eventId: event.event_id };
    }
    recentFingerprints.set(fp, now + dedupeWindowMs);

    if (localEvents.length >= maxLocalEvents) localEvents.shift();
    localEvents.push(event);

    if (!dsnInfo) {
      return { captured: true, delivered: 'local-sink', eventId: event.event_id };
    }
    try {
      validateOutboundEgressUrl(dsnInfo.envelopeUrl, {
        allowedHosts: allowedHosts.length ? allowedHosts : [dsnInfo.hostname],
        allowHttp: mode !== 'live',
      });
    } catch (err) {
      return {
        captured: true,
        delivered: 'blocked-egress',
        reason: err instanceof Error ? err.message : 'ERROR_TRACKER_EGRESS_BLOCKED',
        eventId: event.event_id,
      };
    }
    try {
      const res = await fetchImpl(dsnInfo.envelopeUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope' },
        body: formatSentryEnvelope(dsnInfo, event),
        redirect: 'error',
        signal: AbortSignal.timeout(3_000),
      });
      return { captured: true, delivered: res.ok ? 'remote' : 'remote-error', status: res.status, eventId: event.event_id };
    } catch {
      return { captured: true, delivered: 'local-fallback', eventId: event.event_id };
    }
  }

  return {
    captureException,
    getLocalEvents: () => [...localEvents],
    getStats: () => ({ buffered: localEvents.length, suppressedDuplicates, hasRemoteDsn: Boolean(dsnInfo) }),
    clear: () => { localEvents.length = 0; recentFingerprints.clear(); suppressedDuplicates = 0; },
  };
}

export const sharedErrorTracker = createErrorTracker();
