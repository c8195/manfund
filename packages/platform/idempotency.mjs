import { createHash } from 'node:crypto';

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

export function requestDigest(body) {
  return createHash('sha256').update(canonicalJson(body)).digest('hex');
}

/**
 * Binds Idempotency-Key to (actorId, route, requestDigest) and reauthorizes on retry (MF-161).
 */
export class IdempotencyStore {
  constructor() {
    this.records = new Map();
    this.inFlight = new Map();
  }
  async execute({ actorId, route, key, body, authorize, run }) {
    if (!key) return { status: 400, body: { code: 'IDEMPOTENCY_KEY_REQUIRED' } };
    if (!(await authorize())) return { status: 403, body: { code: 'FORBIDDEN' } };
    const slot = `${actorId}::${route}::${key}`;
    const digest = requestDigest(body);

    const existing = this.records.get(slot);
    if (existing) {
      if (existing.digest !== digest) {
        return { status: 409, body: { code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY' } };
      }
      return { status: existing.status, body: existing.body, replayed: true };
    }

    const pending = this.inFlight.get(slot);
    if (pending) {
      if (pending.digest !== digest) {
        return { status: 409, body: { code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY' } };
      }
      const res = await pending.promise;
      return { ...res, replayed: true };
    }

    const promise = (async () => {
      const result = await run();
      this.records.set(slot, { digest, status: result.status, body: result.body });
      return result;
    })().finally(() => this.inFlight.delete(slot));
    this.inFlight.set(slot, { digest, promise });
    return { ...(await promise), replayed: false };
  }
}
