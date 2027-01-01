import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { validateRelMeUrl } from '../identity/abac.mjs';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';

const DEFAULT_MAX_REDIRECTS = 3;
const DEFAULT_MAX_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_ATTEMPTS = 5;

function parseIpv4Octets(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    octets.push(n);
  }
  return octets;
}

function isPublicIpv4Octets([a, b, c]) {
  if (a === 0) return false; // 0.0.0.0/8
  if (a === 10) return false; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 CGNAT
  if (a === 127) return false; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return false; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return false; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return false; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 192.88.99.0/24 6to4 relay
  if (a === 192 && b === 168) return false; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return false; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return false; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return true;
}

function parseIpv6Groups(ip) {
  if (ip.includes('%')) return null; // Reject zone IDs
  const dblIdx = ip.indexOf('::');
  if (dblIdx !== -1 && ip.indexOf('::', dblIdx + 2) !== -1) return null;

  let leftParts = [];
  let rightParts = [];
  if (dblIdx === -1) {
    leftParts = ip.split(':');
  } else {
    const leftStr = ip.slice(0, dblIdx);
    const rightStr = ip.slice(dblIdx + 2);
    leftParts = leftStr ? leftStr.split(':') : [];
    rightParts = rightStr ? rightStr.split(':') : [];
  }

  function expandParts(parts) {
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.includes('.')) {
        if (i !== parts.length - 1) return null;
        const octets = parseIpv4Octets(p);
        if (!octets) return null;
        out.push((octets[0] << 8) | octets[1]);
        out.push((octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(p)) return null;
        out.push(Number.parseInt(p, 16));
      }
    }
    return out;
  }

  const left = expandParts(leftParts);
  const right = expandParts(rightParts);
  if (!left || !right) return null;

  if (dblIdx === -1) {
    return left.length === 8 ? left : null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

/**
 * Returns true only when ip is a globally routable public IPv4 or IPv6 address.
 * Blocks all loopback, private, CGNAT, link-local, multicast, reserved, and IPv4-mapped ::ffff: addresses.
 */
export function isPublicIpAddress(ip) {
  if (typeof ip !== 'string' || !ip || ip.includes('%')) return false;
  const trimmed = ip.trim().toLowerCase();
  const family = net.isIP(trimmed);
  if (family === 4) {
    const octets = parseIpv4Octets(trimmed);
    return octets ? isPublicIpv4Octets(octets) : false;
  }
  if (family === 6) {
    const g = parseIpv6Groups(trimmed);
    if (!g) return false;
    // Reject :: (unspecified) and ::1 (loopback)
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) {
      return false;
    }
    // Reject IPv4-compatible ::/96 and IPv4-mapped ::ffff:0:0/96
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && (g[5] === 0 || g[5] === 0xffff)) {
      return false;
    }
    // Reject NAT64 64:ff9b::/96 and 64:ff9b:1::/48
    if (g[0] === 0x0064 && g[1] === 0xff9b && ((g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) || g[2] === 0x0001)) {
      return false;
    }
    // Reject discard-only 100::/64
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return false;
    // Reject Teredo / benchmarking / ORCHID / documentation / 6to4
    if (g[0] === 0x2001 && g[1] === 0) return false;
    if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0) return false;
    if (g[0] === 0x2001 && g[1] >= 0x0010 && g[1] <= 0x001f) return false;
    if (g[0] === 0x2001 && g[1] === 0x0db8) return false;
    if (g[0] === 0x2002) return false;
    // Reject ULA fc00::/7, link-local fe80::/10, site-local fec0::/10, multicast ff00::/8
    if ((g[0] & 0xfe00) === 0xfc00) return false;
    if ((g[0] & 0xffc0) === 0xfe80) return false;
    if ((g[0] & 0xffc0) === 0xfec0) return false;
    if ((g[0] & 0xff00) === 0xff00) return false;
    // Only allow global unicast 2000::/3
    return (g[0] & 0xe000) === 0x2000;
  }
  return false;
}

function isLoopbackIp(ip) {
  const trimmed = String(ip || '').trim().toLowerCase();
  return trimmed === '127.0.0.1' || trimmed === '::1';
}

function isAllowedTargetIp(ip, testLoopbackTransport) {
  if (isPublicIpAddress(ip)) return true;
  if (testLoopbackTransport && testLoopbackTransport.allowLoopback === true && isLoopbackIp(ip)) {
    return true;
  }
  return false;
}

function validateTargetUrl(rawUrl, testLoopbackTransport) {
  const allowLoopbackHttp = Boolean(testLoopbackTransport && testLoopbackTransport.allowLoopback === true && testLoopbackTransport.allowHttp === true);
  if (allowLoopbackHttp) {
    let parsed;
    try {
      parsed = new URL(String(rawUrl || ''));
    } catch {
      return { ok: false, reason: 'INVALID_URL' };
    }
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password) {
      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (host === '127.0.0.1' || host === 'localhost' || host === '::1') {
        return { ok: true, url: parsed.toString() };
      }
    }
  }
  return validateRelMeUrl(rawUrl);
}

async function resolveHostAddresses(dnsLookup, hostname) {
  const bareHost = hostname.replace(/^\[|\]$/g, '');
  const ipFamily = net.isIP(bareHost);
  if (ipFamily !== 0) {
    return [{ address: bareHost, family: ipFamily }];
  }
  const records = await dnsLookup(bareHost, { all: true, verbatim: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw Object.assign(new Error('DNS_NO_RECORDS'), { code: 'DNS_NO_RECORDS' });
  }
  return records.map(r => ({
    address: r.address,
    family: r.family || net.isIP(r.address),
  }));
}

function normalizeComparableUrl(rawUrl, baseUrl) {
  try {
    const parsed = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    parsed.hash = '';
    if ((parsed.protocol === 'https:' && parsed.port === '443') || (parsed.protocol === 'http:' && parsed.port === '80')) {
      parsed.port = '';
    }
    const str = parsed.toString();
    return parsed.pathname.length > 1 && str.endsWith('/') ? str.slice(0, -1) : str;
  } catch {
    return null;
  }
}

function decodeHtmlAttr(val) {
  return String(val || '')
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>');
}

function parseTagAttributes(tagText) {
  const attrs = {};
  const attrRegex = /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = attrRegex.exec(tagText)) !== null) {
    const name = match[1].toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeHtmlAttr(rawVal);
  }
  return attrs;
}

export function extractRelMeMatch(html, pageUrl, expectedProfileUrls) {
  const normalizedExpected = new Set(
    (Array.isArray(expectedProfileUrls) ? expectedProfileUrls : [])
      .map(u => normalizeComparableUrl(u))
      .filter(Boolean),
  );
  if (normalizedExpected.size === 0) return null;

  const tagRegex = /<(?:link|a)\b[^>]*>/gi;
  let match;
  while ((match = tagRegex.exec(String(html || ''))) !== null) {
    const attrs = parseTagAttributes(match[0]);
    if (!attrs.rel || !attrs.href) continue;
    const relTokens = attrs.rel.toLowerCase().trim().split(/\s+/);
    if (!relTokens.includes('me')) continue;
    const normalizedHref = normalizeComparableUrl(attrs.href, pageUrl);
    if (normalizedHref && normalizedExpected.has(normalizedHref)) {
      return normalizedHref;
    }
  }
  return null;
}

function executePinnedHttpRequest({ urlObj, pinned, dnsLookup, testLoopbackTransport, timeoutMs, maxBytes }) {
  return new Promise((resolve, reject) => {
    const isHttps = urlObj.protocol === 'https:';
    const transport = isHttps ? https : http;
    const bareHost = urlObj.hostname.replace(/^\[|\]$/g, '');

    const pinnedLookup = (hostname, opts, cb) => {
      const callback = typeof opts === 'function' ? opts : cb;
      const allRequested = typeof opts === 'object' && opts !== null && opts.all === true;
      resolveHostAddresses(dnsLookup, hostname)
        .then(rechecked => {
          for (const rec of rechecked) {
            if (!isAllowedTargetIp(rec.address, testLoopbackTransport)) {
              throw Object.assign(new Error('SSRF_DNS_REBINDING_BLOCKED'), { code: 'SSRF_DNS_REBINDING_BLOCKED' });
            }
          }
          if (allRequested) {
            callback(null, [{ address: pinned.address, family: pinned.family }]);
          } else {
            callback(null, pinned.address, pinned.family);
          }
        })
        .catch(err => callback(err));
    };

    const reqOptions = {
      protocol: urlObj.protocol,
      hostname: bareHost,
      port: urlObj.port || (isHttps ? 443 : 80),
      path: `${urlObj.pathname}${urlObj.search}`,
      method: 'GET',
      timeout: timeoutMs,
      lookup: pinnedLookup,
      headers: {
        'user-agent': 'MAN-FUND-RelMe-Verifier/1.0',
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      },
    };
    if (isHttps) {
      reqOptions.rejectUnauthorized = testLoopbackTransport?.rejectUnauthorized ?? true;
      if (net.isIP(bareHost) === 0) {
        reqOptions.servername = bareHost;
      }
    }

    const req = transport.request(reqOptions, res => {
      const statusCode = res.statusCode ?? 0;
      const headers = res.headers ?? {};
      if (statusCode >= 300 && statusCode < 400) {
        res.resume();
        resolve({ statusCode, headers, body: '' });
        return;
      }
      const chunks = [];
      let total = 0;
      let aborted = false;
      res.on('data', chunk => {
        total += chunk.length;
        if (total > maxBytes) {
          aborted = true;
          req.destroy(Object.assign(new Error('RESPONSE_TOO_LARGE'), { code: 'RESPONSE_TOO_LARGE' }));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (!aborted) {
          resolve({ statusCode, headers, body: Buffer.concat(chunks).toString('utf8') });
        }
      });
      res.on('error', err => reject(err));
    });

    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('REQUEST_TIMEOUT'), { code: 'REQUEST_TIMEOUT' }));
    });
    req.on('error', err => reject(err));
    req.end();
  });
}

/**
 * Fetches an external profile URL with strict SSRF, DNS-rebinding, redirect, size, and timeout bounds,
 * and verifies an exact rel="me" <link> or <a> tag matching one of expectedProfileUrls.
 */
export async function fetchAndVerifyRelMe({
  url,
  expectedProfileUrls = [],
  dnsLookup = dns.promises.lookup,
  testLoopbackTransport = null,
  maxRedirects = DEFAULT_MAX_REDIRECTS,
  maxBytes = DEFAULT_MAX_BYTES,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  let currentUrl = String(url || '');

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = validateTargetUrl(currentUrl, testLoopbackTransport);
    if (!validated.ok) {
      return { ok: false, transient: false, reason: validated.reason };
    }
    currentUrl = validated.url;
    const urlObj = new URL(currentUrl);

    let records;
    try {
      records = await resolveHostAddresses(dnsLookup, urlObj.hostname);
    } catch (err) {
      return { ok: false, transient: true, reason: err?.code || 'DNS_LOOKUP_FAILED' };
    }

    for (const rec of records) {
      if (!isAllowedTargetIp(rec.address, testLoopbackTransport)) {
        return { ok: false, transient: false, reason: 'SSRF_NON_PUBLIC_IP' };
      }
    }
    const pinned = records[0];

    let response;
    try {
      if (typeof testLoopbackTransport === 'function') {
        response = await testLoopbackTransport({
          url: currentUrl,
          pinnedIp: pinned.address,
          family: pinned.family,
          timeoutMs,
          maxBytes,
        });
      } else if (testLoopbackTransport && typeof testLoopbackTransport.fetch === 'function') {
        response = await testLoopbackTransport.fetch({
          url: currentUrl,
          pinnedIp: pinned.address,
          family: pinned.family,
          timeoutMs,
          maxBytes,
        });
      } else {
        response = await executePinnedHttpRequest({
          urlObj,
          pinned,
          dnsLookup,
          testLoopbackTransport,
          timeoutMs,
          maxBytes,
        });
      }
    } catch (err) {
      const code = err?.code || err?.message || 'FETCH_ERROR';
      if (code === 'SSRF_DNS_REBINDING_BLOCKED' || code === 'SSRF_NON_PUBLIC_IP' || code === 'RESPONSE_TOO_LARGE') {
        return { ok: false, transient: false, reason: code };
      }
      return { ok: false, transient: true, reason: String(code).slice(0, 64) };
    }

    const status = Number(response?.statusCode ?? 0);
    if (status >= 300 && status < 400) {
      if (hop >= maxRedirects) {
        return { ok: false, transient: false, reason: 'TOO_MANY_REDIRECTS' };
      }
      const location = response?.headers?.location;
      if (!location || typeof location !== 'string') {
        return { ok: false, transient: false, reason: 'INVALID_REDIRECT_LOCATION' };
      }
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return { ok: false, transient: false, reason: 'INVALID_REDIRECT_LOCATION' };
      }
      continue;
    }

    if (status === 429 || status >= 500 || status === 0) {
      return { ok: false, transient: true, reason: `HTTP_${status}` };
    }
    if (status < 200 || status >= 300) {
      return { ok: false, transient: false, reason: `HTTP_${status}` };
    }

    const matchedHref = extractRelMeMatch(response.body, currentUrl, expectedProfileUrls);
    if (!matchedHref) {
      return { ok: false, transient: false, reason: 'REL_ME_LINK_NOT_FOUND' };
    }
    return { ok: true, matchedHref, finalUrl: currentUrl };
  }

  return { ok: false, transient: false, reason: 'TOO_MANY_REDIRECTS' };
}

/**
 * Claims one pending rel="me" verification link via mf_profile.claim_next_verified_link(),
 * verifies it outside any DB lock, and records the result via mf_profile.complete_verified_link().
 */
export async function processNextRelMeLink(poolOrClient, opts = {}) {
  if (!poolOrClient) throw new Error('WORKER_POOL_REQUIRED');
  const isPool = typeof poolOrClient.connect === 'function';
  const expectedBaseUrl = String(opts.expectedBaseUrl || 'https://manfund.local').replace(/\/$/, '');
  const maxAttempts = Number(opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);

  let client;
  let discard = false;
  let claimed = null;
  try {
    client = isPool ? await poolOrClient.connect() : poolOrClient;
    await client.query('BEGIN');
    const guard = await client.query(
      `SELECT ${databaseIdentityGuardSql(process.env, { spaced: true })} AND session_user = 'mf_processor' AS ok`,
    );
    if (!guard.rows[0]?.ok) throw new Error('UNSAFE_WORKER_POOL');
    const { rows } = await client.query('SELECT mf_profile.claim_next_verified_link() AS claimed');
    claimed = rows[0]?.claimed ?? null;
    await client.query('COMMIT');
  } catch (err) {
    discard = true;
    if (client) {
      try { await client.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    if (isPool && client) client.release(discard);
  }

  if (!claimed || !claimed.id) {
    return { processed: false, status: 'IDLE' };
  }

  const expectedUrls = [];
  if (Array.isArray(claimed.expectedProfileUrls)) {
    expectedUrls.push(...claimed.expectedProfileUrls);
  }
  if (Array.isArray(opts.expectedProfileUrls)) {
    expectedUrls.push(...opts.expectedProfileUrls);
  }
  if (claimed.handle) {
    expectedUrls.push(`${expectedBaseUrl}/u/${encodeURIComponent(claimed.handle)}`);
  }

  const verdict = await fetchAndVerifyRelMe({
    url: claimed.url,
    expectedProfileUrls: expectedUrls,
    dnsLookup: opts.dnsLookup,
    testLoopbackTransport: opts.testLoopbackTransport,
    maxRedirects: opts.maxRedirects,
    maxBytes: opts.maxBytes,
    timeoutMs: opts.timeoutMs,
  });

  const prevAttempts = Number(claimed.attempts ?? 0);
  const nextAttempts = prevAttempts + 1;
  let rpcStatus;
  let resultStatus;
  let retryAfterSeconds = null;
  if (verdict.ok) {
    rpcStatus = 'VERIFIED';
    resultStatus = 'VERIFIED';
  } else if (verdict.transient && nextAttempts < maxAttempts) {
    rpcStatus = 'RETRY';
    resultStatus = 'PENDING';
    retryAfterSeconds = verdict.retryAfterSeconds ?? Math.min(3600, 30 * (2 ** Math.max(0, prevAttempts)));
  } else {
    rpcStatus = 'FAILED';
    resultStatus = 'FAILED';
  }

  let finishClient;
  let discardFinish = false;
  try {
    finishClient = isPool ? await poolOrClient.connect() : poolOrClient;
    await finishClient.query('BEGIN');
    await finishClient.query(
      'SELECT mf_profile.complete_verified_link($1, $2, $3, $4, $5) AS ok',
      [
        claimed.id,
        rpcStatus,
        verdict.ok ? null : String(verdict.reason || 'VERIFICATION_FAILED').slice(0, 200),
        verdict.ok ? verdict.matchedHref : null,
        retryAfterSeconds,
      ],
    );
    await finishClient.query('COMMIT');
    return {
      processed: true,
      linkId: claimed.id,
      status: resultStatus,
      reason: verdict.ok ? null : verdict.reason,
      matchedHref: verdict.ok ? verdict.matchedHref : null,
    };
  } catch (err) {
    discardFinish = true;
    if (finishClient) {
      try { await finishClient.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    if (isPool && finishClient) finishClient.release(discardFinish);
  }
}
