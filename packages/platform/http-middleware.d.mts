import type { IncomingMessage, ServerResponse } from 'node:http';

export type HttpRequestLike =
  | IncomingMessage
  | {
      url?: string;
      method?: string;
      headers?: Headers | Record<string, string | string[] | undefined>;
      socket?: { remoteAddress?: string; encrypted?: boolean } | null;
    };

export interface ParsedTrustedCidr {
  cidr: string;
  family: 4 | 6;
  prefixLen: number;
  network: bigint;
  mask: bigint;
}

export const DENIED_CACHEABLE_PREFIXES: string[];
export const PUBLIC_CACHEABLE_GET_PREFIXES: string[];

export function runWithHttpContext<T>(req: IncomingMessage | null | undefined, fn: () => T): T;
export function getCurrentHttpRequest(): IncomingMessage | null;
export function isNonLocalRuntimeMode(env?: Record<string, string | undefined>): boolean;
export function isPublicCacheablePath(rawUrl: string): boolean;
export function getHeaderCaseInsensitive(
  headers: Headers | Record<string, string | string[] | undefined> | null | undefined,
  name: string,
): string | string[] | undefined;

export function parseTrustedProxyCidrs(rawEnv?: string | string[]): ParsedTrustedCidr[];
export function isIpInTrustedCidrs(ip: string, cidrs: ParsedTrustedCidr[] | string | string[]): boolean;
export function isTrustedProxyPeer(
  req: HttpRequestLike | null | undefined,
  options?: { trustedProxies?: ParsedTrustedCidr[] | string | string[]; env?: Record<string, string | undefined> },
): boolean;
export function maskIpv6To64(ip: string): string;
export function maskIpForRateLimit(ip: string): string;

export function resolveTraceId(req: HttpRequestLike): string;
export function extractClientIp(
  req: HttpRequestLike | null | undefined,
  options?: { trustedProxies?: ParsedTrustedCidr[] | string | string[]; env?: Record<string, string | undefined> },
): string;
export function isTrustedHttpsRequest(
  req: HttpRequestLike | null | undefined,
  options?: {
    trustedProxies?: ParsedTrustedCidr[] | string | string[];
    nextUrlProtocol?: string;
    env?: Record<string, string | undefined>;
  },
): boolean;
export function resolveTrustedRequestOrigin(
  req: HttpRequestLike | null | undefined,
  options?: {
    trustedProxies?: ParsedTrustedCidr[] | string | string[];
    nextUrlProtocol?: string;
    env?: Record<string, string | undefined>;
  },
): { protocol: 'http:' | 'https:'; host: string; origin: string; isHttps: boolean };
export function authorizeMetricsRequest(
  req: HttpRequestLike | null | undefined,
  env?: Record<string, string | undefined>,
): { allowed: boolean; status: number; code: string };
export function applyHstsHeader(
  headers: Headers | Record<string, string>,
  options?: { isHttps?: boolean; enabled?: boolean; maxAge?: number; includeSubDomains?: boolean },
): boolean;

export function normalizeErrorCode(raw: unknown, fallback?: string): string;
export function sendPublicCacheableResponse(
  res: ServerResponse,
  options?: {
    status?: number;
    body?: string | Buffer | Uint8Array;
    contentType?: string;
    traceId?: string;
    req?: IncomingMessage | null;
    extraHeaders?: Record<string, string>;
    maxAge?: number;
    swr?: number;
  },
): void;
export function sendApiResponse(
  res: ServerResponse,
  status: number,
  data: unknown,
  options?: { traceId?: string; extraHeaders?: Record<string, string>; req?: IncomingMessage | null },
): void;
export function sendProblem(
  res: ServerResponse,
  options: {
    status?: number;
    code?: string;
    title?: string;
    traceId?: string;
    errors?: Array<{ field: string; reason: string }>;
    extraHeaders?: Record<string, string>;
  },
): void;
export function createRequestLogger(options: {
  service: string;
  traceId?: string;
  sink?: (line: string) => void;
}): {
  traceId: string;
  log(level: string, event: string, data?: Record<string, unknown>): Record<string, unknown>;
};
export function checkBrowserCorsCsrf(
  req: IncomingMessage,
  options?: { allowedOrigins?: string[] },
): { allowed: boolean; status: number; code: string; corsHeaders: Record<string, string> };
export function runWithPgIdempotency(
  pool: { query(sql: string, params?: unknown[]): Promise<{ rowCount: number; rows: Array<Record<string, unknown>> }> },
  options: { actorId: string; route: string; key: string; body: unknown; run: () => Promise<{ status: number; body: unknown }> },
): Promise<{ status: number; body: unknown; replayed?: boolean }>;
export function readJsonBody(req: IncomingMessage, maxBytes?: number): Promise<unknown>;
