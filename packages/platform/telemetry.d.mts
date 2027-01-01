export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  sampled: boolean;
  traceparent: string;
}

export interface SloSummary {
  totalRequests: number;
  totalServerErrors: number;
  errorRate: number;
  readP50Ms: number;
  readP95Ms: number;
  writeP50Ms: number;
  writeP95Ms: number;
  sloTargets: {
    readP95BudgetMs: number;
    writeP95BudgetMs: number;
    maxErrorRate: number;
    readBudgetMet: boolean;
    writeBudgetMet: boolean;
    errorBudgetMet: boolean;
  };
}

export interface PrometheusMetricEntry {
  name: string;
  type: string;
  help: string;
  value?: number;
  samples?: Array<{ labels: Record<string, string>; value: number }>;
}

export const DEFAULT_LATENCY_BUCKETS_SEC: readonly number[];
export function parseTraceparent(header: unknown): { version: string; traceId: string; spanId: string; flags: string; sampled: boolean } | null;
export function formatTraceparent(input: { traceId?: string; spanId?: string; sampled?: boolean }): string;
export function createTraceContext(headers?: Record<string, unknown> | Headers, options?: { sampled?: boolean }): TraceContext;
export function normalizeMetricRoute(rawUrl: unknown): string;
export function quantileFromSamples(values?: number[], q?: number): number;

export class HttpMetricsRegistry {
  constructor(options?: { bucketsSec?: readonly number[]; maxSeries?: number; maxSamplesPerSeries?: number });
  observe(input: { method?: string; route?: string; status?: number; durationMs?: number }): void;
  getSloSummary(): SloSummary;
  toPrometheusMetrics(): PrometheusMetricEntry[];
  formatPrometheus(): string;
}

export const sharedHttpMetrics: HttpMetricsRegistry;

export interface TracerSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  attributes: Record<string, unknown>;
  status: { code: number; message?: string };
  end(result?: { code?: number; message?: string }): TracerSpan;
}

export interface TracerInstance {
  startSpan(name: string, options?: { traceContext?: TraceContext | null; attributes?: Record<string, unknown>; kind?: number }): TracerSpan;
  flush(): Promise<{ exported: number; skipped: boolean; reason?: string; status?: number; bufferedDropped?: number }>;
  getStats(): { buffered: number; droppedSpans: number };
  drainBuffered(): unknown[];
}

export function createTracer(options?: {
  serviceName?: string;
  otlpEndpoint?: string;
  allowedHosts?: string[];
  maxBufferedSpans?: number;
  fetchImpl?: typeof globalThis.fetch;
  knownSecrets?: string[];
}): TracerInstance;

export const sharedTracer: TracerInstance;
