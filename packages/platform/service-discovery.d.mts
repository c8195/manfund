export type KnownServiceName =
  | 'api'
  | 'realtime'
  | 'web'
  | 'oidc'
  | 'valkey'
  | 'clamd'
  | 'smtp'
  | (string & {});

export interface ResolveServiceUrlOptions {
  env?: Record<string, string | undefined>;
  defaultHost?: string;
  defaultPort?: number;
  path?: string;
  allowLoopback?: boolean;
  allowBindHost?: boolean;
}

export interface ServiceHostPort {
  host: string;
  port: number;
  protocol: string;
  url: string;
}

export interface ServiceDiscoveryInspection {
  key: string;
  release: boolean;
  source: string;
  url: string;
  legacyFallbackUsed: boolean;
  conflictingVars: Array<{ varName: string; url: string }>;
}

export interface ResolveTrustedPublicOriginOptions {
  env?: Record<string, string | undefined>;
  defaultHost?: string;
  defaultPort?: number;
}

export function isReleaseServiceMode(env?: Record<string, string | undefined>): boolean;

export function isLoopbackHostname(hostname: string): boolean;

export function resolveServiceUrl(
  serviceName: KnownServiceName,
  options?: ResolveServiceUrlOptions,
): string;

export function inspectServiceDiscoveryEnv(
  serviceName: KnownServiceName,
  env?: Record<string, string | undefined>,
): ServiceDiscoveryInspection;

export function resolveTrustedPublicOrigin(
  options?: ResolveTrustedPublicOriginOptions,
): string;

export function resolvePublicRealtimeOrigin(
  options?: { env?: Record<string, string | undefined> },
): string | null;

export interface ResolvedApiListenPort {
  port: number;
  source: 'explicit' | 'API_PORT' | 'PORT' | 'default';
  conflict: boolean;
}

export function resolveApiListenPort(
  env?: Record<string, string | undefined>,
  explicitPort?: number,
): ResolvedApiListenPort;

export function resolveServiceHostPort(
  serviceName: KnownServiceName,
  options?: Omit<ResolveServiceUrlOptions, 'path'>,
): ServiceHostPort;
