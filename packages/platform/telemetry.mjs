import { randomBytes } from 'node:crypto';
import { redactValue } from './logger.mjs';
import { formatPrometheusMetrics } from './moderation-filters.mjs';
import { validateOutboundEgressUrl } from './egress.mjs';

const TRACEPARENT_RE = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;
const ZERO_TRACE = '00000000000000000000000000000000';
const ZERO_SPAN = '0000000000000000';
const UUID_SEG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMERIC_SEG_RE = /^\d+$/;
const LONG_TOKEN_SEG_RE = /^[A-Za-z0-9_-]{24,}$/;

export const DEFAULT_LATENCY_BUCKETS_SEC = Object.freeze([
  0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 0.8, 1.0, 2.5, 5.0,
]);

/**
 * Parse W3C `traceparent` header (version-traceId-spanId-flags).
 * Returns null if malformed or containing all-zero trace/span IDs.
 */
export function parseTraceparent(header) {
  if (typeof header !== 'string') return null;
  const match = TRACEPARENT_RE.exec(header.trim());
  if (!match) return null;
  const [, version, traceId, spanId, flags] = match;
  if (version.toLowerCase() === 'ff') return null;
  if (traceId === ZERO_TRACE || spanId === ZERO_SPAN) return null;
  return {
    version: version.toLowerCase(),
    traceId: traceId.toLowerCase(),
    spanId: spanId.toLowerCase(),
    flags: flags.toLowerCase(),
    sampled: (Number.parseInt(flags, 16) & 0x01) === 0x01,
  };
}

export function formatTraceparent({ traceId, spanId, sampled = true }) {
  const tid = typeof traceId === 'string' && /^[0-9a-f]{32}$/i.test(traceId) && traceId !== ZERO_TRACE
    ? traceId.toLowerCase()
    : randomBytes(16).toString('hex');
  const sid = typeof spanId === 'string' && /^[0-9a-f]{16}$/i.test(spanId) && spanId !== ZERO_SPAN
    ? spanId.toLowerCase()
    : randomBytes(8).toString('hex');
  return `00-${tid}-${sid}-${sampled ? '01' : '00'}`;
}

export function createTraceContext(headers = {}, { sampled = true } = {}) {
  const raw = typeof headers?.get === 'function'
    ? headers.get('traceparent')
    : headers?.traceparent ?? headers?.TRACEPARENT;
  const headerStr = Array.isArray(raw) ? raw[0] : raw;
  const parsed = parseTraceparent(headerStr);
  const traceId = parsed?.traceId ?? randomBytes(16).toString('hex');
  const parentSpanId = parsed?.spanId ?? null;
  const spanId = randomBytes(8).toString('hex');
  const isSampled = parsed ? parsed.sampled : Boolean(sampled);
  return {
    traceId,
    spanId,
    parentSpanId,
    sampled: isSampled,
    traceparent: formatTraceparent({ traceId, spanId, sampled: isSampled }),
  };
}

/**
 * Normalize request URL path to prevent high-cardinality Prometheus label explosions.
 */
export function normalizeMetricRoute(rawUrl) {
  let pathname = String(rawUrl || '/');
  try {
    pathname = new URL(pathname, 'http://127.0.0.1').pathname;
  } catch {
    pathname = pathname.split('?')[0] || '/';
  }
  const clean = pathname.split('/').map((seg) => {
    if (!seg) return '';
    if (UUID_SEG_RE.test(seg)) return ':id';
    if (NUMERIC_SEG_RE.test(seg)) return ':num';
    if (LONG_TOKEN_SEG_RE.test(seg)) return ':token';
    return seg.slice(0, 48);
  }).join('/');
  return clean.startsWith('/') ? clean : `/${clean}`;
}

export function quantileFromSamples(values = [], q = 0.95) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return Number(sorted[idx].toFixed(4));
}

function seriesKey(method, route, statusClass) {
  return `${method}|${route}|${statusClass}`;
}

/**
 * Clean-room Prometheus histogram & SLO tracker for HTTP request durations.
 * Tracks bounded ring buffers per (method, route, status_class) for fast p50/p95/p99 snapshots
 * plus cumulative Prometheus histogram buckets (`_bucket`, `_sum`, `_count`).
 */
export class HttpMetricsRegistry {
  constructor({
    bucketsSec = DEFAULT_LATENCY_BUCKETS_SEC,
    maxSeries = 256,
    maxSamplesPerSeries = 200,
  } = {}) {
    this.bucketsSec = [...bucketsSec].filter(b => Number.isFinite(b) && b > 0).sort((a, b) => a - b);
    this.maxSeries = Math.max(16, maxSeries);
    this.maxSamplesPerSeries = Math.max(20, maxSamplesPerSeries);
    this.series = new Map();
    this.totalRequests = 0;
    this.totalServerErrors = 0;
  }

  observe({ method = 'GET', route = '/', status = 200, durationMs = 0 }) {
    const m = String(method || 'GET').toUpperCase().slice(0, 12);
    const r = normalizeMetricRoute(route);
    const statusNum = Number(status) || 200;
    const statusClass = `${Math.floor(statusNum / 100)}xx`;
    const durSec = Math.max(0, Number(durationMs) / 1000);
    if (!Number.isFinite(durSec)) return;

    this.totalRequests += 1;
    if (statusNum >= 500) this.totalServerErrors += 1;

    let key = seriesKey(m, r, statusClass);
    let entry = this.series.get(key);
    if (!entry && this.series.size >= this.maxSeries) {
      key = seriesKey(m, '/:other', statusClass);
      entry = this.series.get(key);
    }
    if (!entry) {
      entry = {
        method: m,
        route: key.split('|')[1],
        statusClass,
        count: 0,
        sumSec: 0,
        buckets: new Array(this.bucketsSec.length).fill(0),
        samplesMs: [],
      };
      this.series.set(key, entry);
    }

    entry.count += 1;
    entry.sumSec += durSec;
    for (let i = 0; i < this.bucketsSec.length; i += 1) {
      if (durSec <= this.bucketsSec[i]) {
        entry.buckets[i] += 1;
      }
    }
    if (entry.samplesMs.length >= this.maxSamplesPerSeries) {
      entry.samplesMs.shift();
    }
    entry.samplesMs.push(Number(durationMs) || 0);
  }

  getSloSummary() {
    const readSamples = [];
    const writeSamples = [];
    for (const entry of this.series.values()) {
      if (entry.method === 'GET' || entry.method === 'HEAD') {
        readSamples.push(...entry.samplesMs);
      } else {
        writeSamples.push(...entry.samplesMs);
      }
    }
    const errorRate = this.totalRequests > 0 ? this.totalServerErrors / this.totalRequests : 0;
    const readP95Ms = quantileFromSamples(readSamples, 0.95);
    const writeP95Ms = quantileFromSamples(writeSamples, 0.95);
    return {
      totalRequests: this.totalRequests,
      totalServerErrors: this.totalServerErrors,
      errorRate: Number(errorRate.toFixed(6)),
      readP50Ms: quantileFromSamples(readSamples, 0.5),
      readP95Ms,
      writeP50Ms: quantileFromSamples(writeSamples, 0.5),
      writeP95Ms,
      sloTargets: {
        readP95BudgetMs: 500,
        writeP95BudgetMs: 800,
        maxErrorRate: 0.01,
        readBudgetMet: readSamples.length === 0 || readP95Ms < 500,
        writeBudgetMet: writeSamples.length === 0 || writeP95Ms < 800,
        errorBudgetMet: errorRate < 0.01,
      },
    };
  }

  toPrometheusMetrics() {
    const histogramSamples = [];
    for (const entry of this.series.values()) {
      const baseLabels = { method: entry.method, route: entry.route, status_class: entry.statusClass };
      for (let i = 0; i < this.bucketsSec.length; i += 1) {
        histogramSamples.push({
          name: 'manfund_http_request_duration_seconds_bucket',
          labels: { ...baseLabels, le: String(this.bucketsSec[i]) },
          value: entry.buckets[i],
        });
      }
      histogramSamples.push({
        name: 'manfund_http_request_duration_seconds_bucket',
        labels: { ...baseLabels, le: '+Inf' },
        value: entry.count,
      });
      histogramSamples.push({
        name: 'manfund_http_request_duration_seconds_sum',
        labels: baseLabels,
        value: Number(entry.sumSec.toFixed(6)),
      });
      histogramSamples.push({
        name: 'manfund_http_request_duration_seconds_count',
        labels: baseLabels,
        value: entry.count,
      });
    }
    const slo = this.getSloSummary();
    return [
      { name: 'manfund_http_requests_total', type: 'counter', help: 'Total HTTP requests observed', value: this.totalRequests },
      { name: 'manfund_http_server_errors_total', type: 'counter', help: 'Total HTTP 5xx responses observed', value: this.totalServerErrors },
      { name: 'manfund_http_read_p95_ms', type: 'gauge', help: 'Rolling read HTTP p95 latency in milliseconds', value: slo.readP95Ms },
      { name: 'manfund_http_write_p95_ms', type: 'gauge', help: 'Rolling write HTTP p95 latency in milliseconds', value: slo.writeP95Ms },
      ...(histogramSamples.length
        ? [
            {
              name: 'manfund_http_request_duration_seconds',
              type: 'histogram',
              help: 'HTTP request duration histogram in seconds',
              samples: histogramSamples,
            },
          ]
        : []),
    ];
  }

  formatPrometheus() {
    return formatPrometheusMetrics(this.toPrometheusMetrics());
  }
}

export const sharedHttpMetrics = new HttpMetricsRegistry();

/**
 * Clean-room OTLP/HTTP JSON tracer (R59 compatible without mandatory network deps).
 * Drops spans cleanly when OTEL_EXPORTER_OTLP_ENDPOINT is unset.
 */
export function createTracer({
  serviceName = 'manfund-api',
  otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT || '',
  allowedHosts = (process.env.OTEL_ALLOWED_HOSTS || '').split(',').map(s => s.trim()).filter(Boolean),
  maxBufferedSpans = 256,
  fetchImpl = globalThis.fetch,
  knownSecrets = [],
} = {}) {
  const buffer = [];
  let droppedSpans = 0;

  function startSpan(name, { traceContext = null, attributes = {}, kind = 1 } = {}) {
    const ctx = traceContext ?? createTraceContext({});
    const startTimeUnixNano = BigInt(Date.now()) * 1_000_000n;
    const span = {
      name: String(name || 'operation').slice(0, 128),
      traceId: ctx.traceId,
      spanId: ctx.spanId,
      parentSpanId: ctx.parentSpanId ?? undefined,
      kind,
      startTimeUnixNano: String(startTimeUnixNano),
      attributes: redactValue(attributes, knownSecrets),
      status: { code: 0 },
      ended: false,
      end({ code = 1, message = '' } = {}) {
        if (this.ended) return this;
        this.ended = true;
        this.endTimeUnixNano = String(BigInt(Date.now()) * 1_000_000n);
        this.status = message ? { code, message: String(redactValue(message, knownSecrets)) } : { code };
        if (ctx.sampled) {
          if (buffer.length >= maxBufferedSpans) {
            buffer.shift();
            droppedSpans += 1;
          }
          buffer.push({
            traceId: this.traceId,
            spanId: this.spanId,
            parentSpanId: this.parentSpanId,
            name: this.name,
            kind: this.kind,
            startTimeUnixNano: this.startTimeUnixNano,
            endTimeUnixNano: this.endTimeUnixNano,
            attributes: Object.entries(this.attributes || {}).map(([key, value]) => ({
              key,
              value: { stringValue: String(value) },
            })),
            status: this.status,
          });
        }
        return this;
      },
    };
    return span;
  }

  async function flush() {
    if (buffer.length === 0) return { exported: 0, skipped: true, reason: 'EMPTY' };
    const batch = buffer.splice(0, buffer.length);
    if (!otlpEndpoint) {
      return { exported: 0, skipped: true, reason: 'OTLP_ENDPOINT_UNSET', bufferedDropped: batch.length };
    }
    const mode = process.env.MANFUND_MODE || process.env.MANFUND_ENV || 'local';
    try {
      validateOutboundEgressUrl(otlpEndpoint, {
        allowedHosts,
        allowHttp: mode !== 'live',
      });
    } catch (err) {
      return {
        exported: 0,
        skipped: true,
        reason: err instanceof Error ? err.message : 'OTLP_EGRESS_BLOCKED',
      };
    }
    const payload = {
      resourceSpans: [{
        resource: { attributes: [{ key: 'service.name', value: { stringValue: serviceName } }] },
        scopeSpans: [{ scope: { name: 'manfund.telemetry' }, spans: batch }],
      }],
    };
    try {
      const res = await fetchImpl(otlpEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(3_000),
      });
      return { exported: res.ok ? batch.length : 0, status: res.status, skipped: false };
    } catch {
      return { exported: 0, skipped: true, reason: 'OTLP_EXPORT_FAILED' };
    }
  }

  return {
    startSpan,
    flush,
    getStats: () => ({ buffered: buffer.length, droppedSpans }),
    drainBuffered: () => buffer.splice(0, buffer.length),
  };
}

export const sharedTracer = createTracer({
  serviceName: process.env.MANFUND_SERVICE_NAME || 'manfund-api',
});
