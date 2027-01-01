import { inspectDiscoverySafeLink, isPrivateOrReservedHost } from './safelink.mjs';

const DEFAULT_EGRESS_TIMEOUT_MS = 5_000;

export function normalizeAllowedHosts(allowedHosts) {
  let rawItems = [];
  if (typeof allowedHosts === 'string') {
    rawItems = allowedHosts.split(',');
  } else if (allowedHosts instanceof Set || Array.isArray(allowedHosts)) {
    rawItems = [...allowedHosts];
  } else if (allowedHosts !== undefined && allowedHosts !== null) {
    throw new Error('INVALID_EGRESS_ALLOWLIST');
  }

  const out = [];
  for (const item of rawItems) {
    const clean = String(item ?? '').trim().toLowerCase().replace(/\.+$/, '');
    if (!clean) continue;
    if (clean === '*' || clean === '*.*') {
      throw new Error('INVALID_EGRESS_ALLOWLIST_WILDCARD');
    }
    if (clean.startsWith('*.')) {
      const base = clean.slice(2);
      if (!base || base.includes('*') || !base.includes('.')) {
        throw new Error('INVALID_EGRESS_ALLOWLIST_WILDCARD');
      }
    } else if (clean.includes('*')) {
      throw new Error('INVALID_EGRESS_ALLOWLIST_WILDCARD');
    }
    if (!out.includes(clean)) {
      out.push(clean);
    }
  }
  return out;
}

function isHostAllowlisted(hostname, allowlist) {
  for (const pattern of allowlist) {
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // '.example.com'
      if (hostname.endsWith(suffix) && hostname.length > suffix.length) {
        return true;
      }
    } else if (hostname === pattern) {
      return true;
    }
  }
  return false;
}

/**
 * Validates an outbound egress URL against SSRF rules (`safelink.mjs`)
 * and an explicit host allowlist (#81, #88). Fails closed.
 */
export function validateOutboundEgressUrl(
  rawUrl,
  { allowedHosts = [], allowHttp = false } = {},
) {
  const raw = rawUrl instanceof URL ? rawUrl.toString() : String(rawUrl ?? '').trim();
  if (!raw) {
    throw new Error('EGRESS_INVALID_URL');
  }

  const safe = inspectDiscoverySafeLink(raw);
  if (safe.reasons.includes('BIDI_CONTROL_CHARS')) {
    throw new Error('EGRESS_BIDI_BLOCKED');
  }
  if (safe.reasons.includes('INVALID_URL')) {
    throw new Error('EGRESS_INVALID_URL');
  }
  if (safe.reasons.includes('UNSUPPORTED_SCHEME')) {
    throw new Error('EGRESS_UNSUPPORTED_SCHEME');
  }

  const parsed = new URL(raw);
  if (parsed.protocol === 'http:') {
    if (!allowHttp) {
      throw new Error('EGRESS_TLS_REQUIRED');
    }
  } else if (parsed.protocol !== 'https:') {
    throw new Error('EGRESS_UNSUPPORTED_SCHEME');
  }

  if (parsed.username || parsed.password) {
    throw new Error('EGRESS_EMBEDDED_CREDENTIALS');
  }

  if (isPrivateOrReservedHost(raw) || !safe.allowed) {
    throw new Error('EGRESS_PRIVATE_HOST_BLOCKED');
  }

  const allowlist = normalizeAllowedHosts(allowedHosts);
  if (allowlist.length === 0) {
    throw new Error('EGRESS_ALLOWLIST_REQUIRED');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!isHostAllowlisted(hostname, allowlist)) {
    throw new Error('EGRESS_HOST_NOT_ALLOWED');
  }

  return {
    ok: true,
    url: parsed.toString(),
    hostname,
  };
}

/**
 * Creates a fail-closed outbound `fetch` wrapper enforcing SSRF checks,
 * explicit host allowlisting, `redirect: 'error'`, and bounded timeouts (#81, #88).
 */
export function createEgressFetch({
  allowedHosts = [],
  allowHttp = false,
  timeoutMs = DEFAULT_EGRESS_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('FETCH_IMPL_REQUIRED');
  }
  const normalizedAllowlist = normalizeAllowedHosts(allowedHosts);

  return async function egressFetch(input, init = {}) {
    const target = input instanceof URL
      ? input.toString()
      : typeof input === 'string'
        ? input
        : typeof input?.url === 'string'
          ? input.url
          : '';
    const validated = validateOutboundEgressUrl(target, {
      allowedHosts: normalizedAllowlist,
      allowHttp,
    });
    const signal = init?.signal ?? AbortSignal.timeout(timeoutMs);
    return fetchImpl(validated.url, {
      ...init,
      redirect: 'error',
      signal,
    });
  };
}
