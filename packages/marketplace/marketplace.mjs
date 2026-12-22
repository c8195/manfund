/**
 * Pure domain validation for Phase L2: Introductions-Only Resource Marketplace.
 * Enforces MF-104 (no mandatory prices/checkout), MF-115 (no unrelated personal promos),
 * and safe hold time-window bounds.
 */
export const RESOURCE_TYPES = new Set(['LOCATION', 'EQUIPMENT', 'VEHICLE', 'PROP', 'SERVICE']);
export const INVENTORY_STATES = new Set(['AVAILABLE', 'RESERVED', 'UNAVAILABLE']);
export const LISTING_TRANSITIONS = {
  DRAFT: new Set(['REVIEW', 'CLOSED']),
  REVIEW: new Set(['PUBLISHED', 'DRAFT', 'CLOSED']),
  PUBLISHED: new Set(['CLOSED']),
  CLOSED: new Set([]),
};
const UNRELATED_PROMO_RE = /\b(crypto|forex|dropshipping|weight loss|casino|betting|loan offer)\b/i;

export function validateListingInput({ resourceType, title, region, description = '' }) {
  const rt = String(resourceType ?? '').toUpperCase();
  if (!RESOURCE_TYPES.has(rt)) throw new Error('INVALID_RESOURCE_TYPE');
  const t = String(title ?? '').trim();
  const r = String(region ?? '').trim();
  const d = String(description ?? '').trim();
  if (t.length < 3 || t.length > 140) throw new Error('INVALID_TITLE');
  if (r.length < 2 || r.length > 80) throw new Error('INVALID_REGION');
  if (UNRELATED_PROMO_RE.test(`${t} ${d}`)) throw new Error('UNRELATED_PROMOTION_DENIED');
  return { resourceType: rt, title: t, region: r, description: d };
}

export function validateHoldWindow({ startIso, endIso, ttlHours = 24 }) {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new Error('INVALID_HOLD_WINDOW');
  }
  const ttl = Math.min(Math.max(Number(ttlHours) || 24, 1), 168);
  return { startIso: start.toISOString(), endIso: end.toISOString(), ttlHours: ttl };
}

export function canTransitionListing(from, to) {
  return Boolean(LISTING_TRANSITIONS[from]?.has(to));
}
