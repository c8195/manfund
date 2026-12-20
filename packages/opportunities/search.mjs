import { createHmac, timingSafeEqual } from 'node:crypto';
import { CRAFT_TAXONOMY } from '../profile/craft-schemas.mjs';

// Build curated lowercase alias -> canonical terms index directly from the 55-role taxonomy
const SYNONYM_MAP = new Map();
for (const craft of CRAFT_TAXONOMY) {
  const cluster = new Set([
    craft.id,
    craft.label.toLowerCase(),
    ...Object.values(craft.localizedLabels ?? {}).map(v => String(v).toLowerCase()),
    ...(craft.aliases ?? []).map(a => String(a).toLowerCase()),
  ]);
  for (const term of cluster) {
    const existing = SYNONYM_MAP.get(term) ?? new Set();
    for (const c of cluster) existing.add(c);
    SYNONYM_MAP.set(term, existing);
  }
}

/**
 * Expands a search query with curated film craft aliases & en/te/hi labels (MF-158).
 */
export function expandMultilingualQuery(rawQuery) {
  const q = String(rawQuery ?? '').trim().toLowerCase();
  if (!q) return [];
  const terms = new Set();
  for (const token of q.split(/[\s,;]+/).filter(Boolean)) {
    terms.add(token);
    const expanded = SYNONYM_MAP.get(token);
    if (expanded) {
      for (const e of expanded) terms.add(e);
    }
  }
  return [...terms];
}

function hmacSign(payloadB64, secret) {
  return createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

/**
 * Encodes a scope-bound, filter-bound, HMAC-signed keyset cursor for stable pagination (MF-156/157).
 */
export function encodeSearchCursor({ rank, id, scopeKey, filterKey, snapshotAt = Date.now(), secret }) {
  if (!secret || typeof secret !== 'string') throw new Error('CURSOR_SECRET_REQUIRED');
  const payload = {
    r: Number(rank),
    i: String(id),
    s: String(scopeKey),
    f: String(filterKey),
    t: Number(snapshotAt),
  };
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${b64}.${hmacSign(b64, secret)}`;
}

/**
 * Verifies cursor HMAC integrity AND ensures scope & filters have not changed (MF-157).
 */
export function decodeSearchCursor({ cursor, expectedScopeKey, expectedFilterKey, secret }) {
  if (!secret || typeof cursor !== 'string' || !cursor.includes('.')) {
    throw new Error('INVALID_CURSOR');
  }
  const parts = cursor.split('.');
  if (parts.length !== 2) throw new Error('INVALID_CURSOR');
  const [b64, sig] = parts;
  const expected = hmacSign(b64, secret);
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error('INVALID_CURSOR');
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
  } catch {
    throw new Error('INVALID_CURSOR');
  }
  if (parsed.s !== String(expectedScopeKey) || parsed.f !== String(expectedFilterKey)) {
    throw new Error('INVALID_CURSOR');
  }
  if (!Number.isFinite(parsed.r) || typeof parsed.i !== 'string' || !parsed.i) {
    throw new Error('INVALID_CURSOR');
  }
  return { rank: parsed.r, id: parsed.i, snapshotAt: Number(parsed.t || 0) };
}
