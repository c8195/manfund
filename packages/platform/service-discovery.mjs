import { isNonLocalRuntimeMode } from './http-middleware.mjs';

const RELEASE_MODES = new Set(['staging', 'pilot', 'production', 'live', 'prod']);

const ALLOWED_INTERNAL_SERVICE_HOSTS = new Set([
  'api',
  'realtime',
  'web',
  'oidc',
  'keycloak',
  'valkey',
  'redis',
  'clamd',
  'mailpit',
  'smtp',
  'worker',
  'postgres',
]);

const SERVICE_DEFS = Object.freeze({
  api: {
    protocol: 'http:',
    defaultPort: 3001,
    urlVars: ['API_INTERNAL_URL', 'API_URL', 'API_BASE_URL'],
    legacyUrlVars: ['API_BASE_URL'],
    hostVars: ['API_HOST'],
    portVars: ['API_PORT'],
    allowedProtocols: ['http:', 'https:'],
    defaultPath: '',
  },
  realtime: {
    protocol: 'http:',
    defaultPort: 3002,
    urlVars: ['REALTIME_INTERNAL_URL', 'REALTIME_URL', 'REALTIME_BASE_URL'],
    legacyUrlVars: ['REALTIME_BASE_URL'],
    hostVars: ['REALTIME_HOST'],
    portVars: ['REALTIME_PORT'],
    allowedProtocols: ['http:', 'https:', 'ws:', 'wss:'],
    defaultPath: '',
  },
  web: {
    protocol: 'http:',
    defaultPort: 3000,
    urlVars: ['PUBLIC_APP_ORIGIN', 'WEB_INTERNAL_URL', 'WEB_URL'],
    legacyUrlVars: [],
    hostVars: ['WEB_HOST'],
    portVars: ['WEB_PORT'],
    allowedProtocols: ['http:', 'https:'],
    defaultPath: '',
  },
  oidc: {
    protocol: 'http:',
    defaultPort: 18080,
    urlVars: ['OIDC_ISSUER', 'OIDC_INTERNAL_URL', 'OIDC_URL'],
    legacyUrlVars: [],
    hostVars: ['OIDC_HOST'],
    portVars: ['OIDC_PORT'],
    allowedProtocols: ['http:', 'https:'],
    defaultPath: '/realms/manfund',
  },
  valkey: {
    protocol: 'redis:',
    defaultPort: 6379,
    urlVars: ['VALKEY_URL', 'REDIS_URL'],
    legacyUrlVars: [],
    hostVars: ['VALKEY_HOST', 'REDIS_HOST'],
    portVars: ['VALKEY_PORT', 'REDIS_PORT'],
    allowedProtocols: ['redis:', 'rediss:'],
    defaultPath: '',
  },
  clamd: {
    protocol: 'tcp:',
    defaultPort: 3310,
    urlVars: ['CLAMD_URL'],
    legacyUrlVars: [],
    hostVars: ['CLAMD_HOST'],
    portVars: ['CLAMD_PORT'],
    allowedProtocols: ['tcp:'],
    defaultPath: '',
  },
  smtp: {
    protocol: 'smtp:',
    defaultPort: 1025,
    urlVars: ['WORKER_SMTP_URL', 'SMTP_URL'],
    legacyUrlVars: [],
    hostVars: ['WORKER_SMTP_HOST', 'SMTP_HOST'],
    portVars: ['WORKER_SMTP_PORT', 'SMTP_PORT'],
    allowedProtocols: ['smtp:', 'smtps:'],
    defaultPath: '',
  },
});

/**
 * Returns true when MANFUND_MODE or MANFUND_ENV selects a release profile
 * (`staging`, `pilot`, `production`, `live`, `prod`). `NODE_ENV=production` alone
 * does NOT trigger release mode so local `next start` / disposable builds keep working.
 */
export function isReleaseServiceMode(env = process.env) {
  if (isNonLocalRuntimeMode(env)) return true;
  const mode = String(env?.MANFUND_MODE || '').trim().toLowerCase();
  const runtimeEnv = String(env?.MANFUND_ENV || '').trim().toLowerCase();
  return RELEASE_MODES.has(mode) || RELEASE_MODES.has(runtimeEnv);
}

function firstNonEmptyEnvEntry(env, keys) {
  if (!env || typeof env !== 'object') return undefined;
  for (const key of keys) {
    const raw = env[key];
    if (typeof raw === 'string' && raw.trim() !== '') {
      return { key, value: raw.trim() };
    }
  }
  return undefined;
}

function firstNonEmptyEnv(env, keys) {
  return firstNonEmptyEnvEntry(env, keys)?.value;
}

function parsePort(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`INVALID_SERVICE_PORT: ${String(raw)}`);
  }
  return n;
}

const DOCKER_HOST_ALIASES = new Set([
  'host.docker.internal',
  'gateway.docker.internal',
  'kubernetes.docker.internal',
]);

export function isLoopbackHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return false;
  if (
    host === '127.0.0.1' ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  ) {
    return true;
  }
  // IPv4-mapped / IPv4-compatible IPv6 loopback (dotted or URL-canonicalized hex)
  return /^(?:(?:0{1,4}:){5}ffff:|(?:0{1,4}:){6}|::(?:ffff:)?)(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|7f[0-9a-f]{2}:[0-9a-f]{1,4})$/.test(host);
}

function isDockerHostAliasHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return false;
  return DOCKER_HOST_ALIASES.has(host) || host.endsWith('.docker.internal');
}

function isWildcardHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  return host === '0.0.0.0' || host === '::' || host === '0:0:0:0:0:0:0:0';
}

function isInternalServiceHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host || isDockerHostAliasHostname(host)) return false;
  return (
    ALLOWED_INTERNAL_SERVICE_HOSTS.has(host) ||
    host.endsWith('.internal') ||
    host.endsWith('.svc.cluster.local')
  );
}

function getServiceDef(serviceName) {
  const key = String(serviceName || '').trim().toLowerCase();
  const def = SERVICE_DEFS[key];
  if (def) return { key, ...def };
  const upper = key.replace(/[^a-z0-9]+/g, '_').toUpperCase();
  return {
    key,
    protocol: 'http:',
    defaultPort: undefined,
    urlVars: [`${upper}_INTERNAL_URL`, `${upper}_URL`, `${upper}_BASE_URL`],
    legacyUrlVars: [`${upper}_BASE_URL`],
    hostVars: [`${upper}_HOST`],
    portVars: [`${upper}_PORT`],
    allowedProtocols: ['http:', 'https:'],
    defaultPath: '',
  };
}

function validateServiceUrlObject(def, urlObj) {
  if (Array.isArray(def.allowedProtocols) && !def.allowedProtocols.includes(urlObj.protocol)) {
    throw new Error(`INVALID_SERVICE_URL:${def.key}`);
  }
  const isHttpLike =
    urlObj.protocol === 'http:' ||
    urlObj.protocol === 'https:' ||
    urlObj.protocol === 'ws:' ||
    urlObj.protocol === 'wss:';
  if (isHttpLike && (urlObj.username || urlObj.password || urlObj.search || urlObj.hash)) {
    throw new Error(`INVALID_SERVICE_URL:${def.key}`);
  }
  if (urlObj.port === '0') {
    throw new Error(`INVALID_SERVICE_PORT:${def.key}`);
  }
  if (!urlObj.hostname) {
    throw new Error(`INVALID_SERVICE_URL:${def.key}`);
  }
}

function formatHostForUrl(host) {
  const trimmed = String(host || '').trim();
  if (trimmed.includes(':') && !trimmed.startsWith('[')) {
    return `[${trimmed}]`;
  }
  return trimmed;
}

function stripTrailingSlashIfRoot(urlObj) {
  const str = urlObj.toString();
  if (urlObj.pathname === '/' && !urlObj.search && !urlObj.hash && str.endsWith('/')) {
    return str.slice(0, -1);
  }
  return str.replace(/\/+$/, '') || str;
}

function enforceNonLocalTls(serviceKey, urlObj, env, { allowBindHost = false } = {}) {
  if (!isReleaseServiceMode(env)) return;
  const host = urlObj.hostname;
  if (
    isLoopbackHostname(host) ||
    isInternalServiceHostname(host) ||
    (allowBindHost && isWildcardHostname(host))
  ) {
    return;
  }
  if ((urlObj.protocol === 'http:' || urlObj.protocol === 'ws:') && ['api', 'realtime', 'web', 'oidc'].includes(serviceKey)) {
    throw new Error(`NON_LOCAL_TLS_REQUIRED:${serviceKey}`);
  }
  if (urlObj.protocol === 'redis:' && serviceKey === 'valkey') {
    throw new Error('NON_LOCAL_TLS_REQUIRED:valkey');
  }
}

/**
 * Resolves a service URL using precedence:
 * 1) explicit `*_INTERNAL_URL` / `*_URL` / legacy `*_BASE_URL` (for api/realtime)
 * 2) explicit `*_HOST` + `*_PORT`
 * 3) local default `<protocol>//<defaultHost>:<defaultPort>` (forbidden in release profiles)
 */
export function resolveServiceUrl(
  serviceName,
  {
    env = process.env,
    defaultHost = '127.0.0.1',
    defaultPort,
    path,
    allowLoopback = false,
    allowBindHost = false,
  } = {},
) {
  const def = getServiceDef(serviceName);
  const release = isReleaseServiceMode(env);
  const effectiveDefaultPort = defaultPort ?? def.defaultPort;
  const explicitEntry = firstNonEmptyEnvEntry(env, def.urlVars);

  let urlObj;
  if (explicitEntry) {
    try {
      urlObj = new URL(explicitEntry.value);
    } catch {
      throw new Error(`INVALID_SERVICE_URL:${def.key}`);
    }
  } else {
    const rawHost = firstNonEmptyEnv(env, def.hostVars);
    if (!rawHost && release) {
      throw new Error(`MISSING_SERVICE_URL:${def.key}`);
    }
    const effectiveHost = rawHost || defaultHost;
    const rawPort = firstNonEmptyEnv(env, def.portVars);
    const resolvedPort = parsePort(rawPort, effectiveDefaultPort);
    if (!resolvedPort) {
      throw new Error(`MISSING_SERVICE_PORT:${def.key}`);
    }
    const hostPart = formatHostForUrl(effectiveHost);
    try {
      urlObj = new URL(`${def.protocol}//${hostPart}:${resolvedPort}`);
    } catch {
      throw new Error(`INVALID_SERVICE_URL:${def.key}`);
    }
    if (path === undefined && def.defaultPath) {
      urlObj.pathname = def.defaultPath;
    }
  }

  validateServiceUrlObject(def, urlObj);

  if (!allowBindHost && isWildcardHostname(urlObj.hostname)) {
    throw new Error(`INVALID_SERVICE_URL:${def.key}`);
  }
  if (release && !allowLoopback && (isLoopbackHostname(urlObj.hostname) || isDockerHostAliasHostname(urlObj.hostname))) {
    throw new Error(`LOOPBACK_SERVICE_URL_FORBIDDEN:${def.key}`);
  }

  if (typeof path === 'string' && path.trim() !== '') {
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const basePath = urlObj.pathname === '/' ? '' : urlObj.pathname.replace(/\/+$/, '');
    if (!basePath || cleanPath === basePath || cleanPath.startsWith(`${basePath}/`)) {
      urlObj.pathname = cleanPath;
    } else if (!basePath.endsWith(cleanPath)) {
      urlObj.pathname = `${basePath}${cleanPath}`;
    }
  }

  enforceNonLocalTls(def.key, urlObj, env, { allowBindHost });
  return stripTrailingSlashIfRoot(urlObj);
}

/**
 * Inspects both new (`*_INTERNAL_URL` / `*_URL`) and legacy (`*_BASE_URL`)
 * environment variables during rollouts and flags drift between them.
 */
export function inspectServiceDiscoveryEnv(serviceName, env = process.env) {
  const def = getServiceDef(serviceName);
  const release = isReleaseServiceMode(env);
  const explicitEntry = firstNonEmptyEnvEntry(env, def.urlVars);
  const url = resolveServiceUrl(serviceName, { env });
  const normalizedWinning = stripTrailingSlashIfRoot(new URL(url));
  const legacySet = new Set(def.legacyUrlVars || []);
  const conflictingVars = [];
  for (const varName of def.urlVars) {
    const raw = typeof env?.[varName] === 'string' ? env[varName].trim() : '';
    if (!raw || varName === explicitEntry?.key) continue;
    try {
      const candidate = stripTrailingSlashIfRoot(new URL(raw));
      if (candidate !== normalizedWinning) {
        conflictingVars.push({ varName, url: candidate });
      }
    } catch {
      conflictingVars.push({ varName, url: raw });
    }
  }
  const source = explicitEntry
    ? explicitEntry.key
    : firstNonEmptyEnv(env, def.hostVars)
      ? 'host_port'
      : 'default';
  return {
    key: def.key,
    release,
    source,
    url: normalizedWinning,
    legacyFallbackUsed: Boolean(explicitEntry && legacySet.has(explicitEntry.key)),
    conflictingVars,
  };
}

/**
 * Resolves the distinct trusted public browser origin (`MANFUND_PUBLIC_ORIGIN`
 * or `PUBLIC_APP_ORIGIN`). Never reads internal service URLs or `NEXT_PUBLIC_API_URL`.
 * In release profiles, requires an explicit non-loopback `https:` origin.
 */
export function resolveTrustedPublicOrigin({
  env = process.env,
  defaultHost = '127.0.0.1',
  defaultPort = 3000,
} = {}) {
  const release = isReleaseServiceMode(env);
  const explicit = firstNonEmptyEnv(env, ['MANFUND_PUBLIC_ORIGIN', 'PUBLIC_APP_ORIGIN']);
  if (explicit) {
    let urlObj;
    try {
      urlObj = new URL(explicit);
    } catch {
      throw new Error('INVALID_PUBLIC_ORIGIN');
    }
    if (
      (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') ||
      urlObj.username ||
      urlObj.password ||
      (urlObj.pathname && urlObj.pathname !== '/') ||
      urlObj.search ||
      urlObj.hash ||
      !urlObj.hostname
    ) {
      throw new Error('INVALID_PUBLIC_ORIGIN');
    }
    if (release) {
      if (
        isLoopbackHostname(urlObj.hostname) ||
        isWildcardHostname(urlObj.hostname) ||
        isDockerHostAliasHostname(urlObj.hostname)
      ) {
        throw new Error('LOOPBACK_PUBLIC_ORIGIN_FORBIDDEN');
      }
      if (isInternalServiceHostname(urlObj.hostname)) {
        throw new Error('INVALID_PUBLIC_ORIGIN');
      }
      if (urlObj.protocol !== 'https:') {
        throw new Error('HTTPS_PUBLIC_ORIGIN_REQUIRED');
      }
    }
    return urlObj.origin;
  }

  if (release) {
    throw new Error('MANFUND_PUBLIC_ORIGIN_REQUIRED');
  }
  const rawPort = firstNonEmptyEnv(env, ['WEB_PORT', 'PORT']);
  const safePort = parsePort(rawPort, defaultPort);
  return `http://${formatHostForUrl(defaultHost)}:${safePort}`;
}

/**
 * Resolves the explicit public browser realtime origin (`PUBLIC_REALTIME_ORIGIN`).
 * Normalizes `wss:`/`https:` to `https:` and `ws:`/`http:` to `http:`.
 * In release profiles, requires an explicit non-loopback `https:`/`wss:` origin
 * and forbids internal Compose/cluster hostnames.
 */
export function resolvePublicRealtimeOrigin({ env = process.env } = {}) {
  const release = isReleaseServiceMode(env);
  const raw = firstNonEmptyEnv(env, ['PUBLIC_REALTIME_ORIGIN']);
  if (!raw) {
    if (release) {
      throw new Error('PUBLIC_REALTIME_ORIGIN_REQUIRED');
    }
    return null;
  }
  let urlObj;
  try {
    urlObj = new URL(raw);
  } catch {
    throw new Error('INVALID_PUBLIC_REALTIME_ORIGIN');
  }
  if (
    !['http:', 'https:', 'ws:', 'wss:'].includes(urlObj.protocol) ||
    urlObj.username ||
    urlObj.password ||
    (urlObj.pathname && urlObj.pathname !== '/') ||
    urlObj.search ||
    urlObj.hash ||
    !urlObj.hostname
  ) {
    throw new Error('INVALID_PUBLIC_REALTIME_ORIGIN');
  }
  const normalizedProtocol = urlObj.protocol === 'wss:' || urlObj.protocol === 'https:' ? 'https:' : 'http:';
  if (release) {
    if (
      isLoopbackHostname(urlObj.hostname) ||
      isWildcardHostname(urlObj.hostname) ||
      isDockerHostAliasHostname(urlObj.hostname)
    ) {
      throw new Error('LOOPBACK_PUBLIC_REALTIME_ORIGIN_FORBIDDEN');
    }
    if (isInternalServiceHostname(urlObj.hostname)) {
      throw new Error('INVALID_PUBLIC_REALTIME_ORIGIN');
    }
    if (normalizedProtocol !== 'https:') {
      throw new Error('HTTPS_PUBLIC_REALTIME_ORIGIN_REQUIRED');
    }
  }
  return `${normalizedProtocol}//${urlObj.host}`;
}

function parseListenPort(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    throw new Error(`INVALID_SERVICE_PORT: ${String(raw)}`);
  }
  return n;
}

export function resolveApiListenPort(env = process.env, explicitPort = undefined) {
  if (explicitPort !== undefined) {
    const n = parseListenPort(explicitPort, 3001);
    return { port: n, source: 'explicit', conflict: false };
  }
  const rawApiPort = firstNonEmptyEnv(env, ['API_PORT']);
  const rawPort = firstNonEmptyEnv(env, ['PORT']);
  const hasConflict = Boolean(rawApiPort && rawPort && rawApiPort !== rawPort);
  if (rawApiPort) {
    const n = parseListenPort(rawApiPort, 3001);
    return { port: n, source: 'API_PORT', conflict: hasConflict };
  }
  if (rawPort) {
    const n = parseListenPort(rawPort, 3001);
    return { port: n, source: 'PORT', conflict: false };
  }
  return { port: 3001, source: 'default', conflict: false };
}

/**
 * Resolves `{ host, port, protocol, url }` for TCP or HTTP services using the same precedence.
 */
export function resolveServiceHostPort(
  serviceName,
  {
    env = process.env,
    defaultHost = '127.0.0.1',
    defaultPort,
    allowLoopback = false,
    allowBindHost = false,
  } = {},
) {
  const def = getServiceDef(serviceName);
  const effectiveDefaultPort = defaultPort ?? def.defaultPort;
  const resolvedUrl = resolveServiceUrl(serviceName, {
    env,
    defaultHost,
    defaultPort: effectiveDefaultPort,
    path: '',
    allowLoopback,
    allowBindHost,
  });
  const parsed = new URL(resolvedUrl);
  const defaultProtocolPort =
    parsed.protocol === 'https:' || parsed.protocol === 'wss:'
      ? 443
      : parsed.protocol === 'http:' || parsed.protocol === 'ws:'
        ? 80
        : effectiveDefaultPort;
  const port = parsed.port ? Number(parsed.port) : defaultProtocolPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`INVALID_SERVICE_PORT:${def.key}`);
  }
  return {
    host: parsed.hostname.replace(/^\[|\]$/g, ''),
    port,
    protocol: parsed.protocol,
    url: resolvedUrl,
  };
}
