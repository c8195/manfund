import { randomUUID } from 'node:crypto';

const ALLOWED_TYPES = new Set([
  'login.succeeded',
  'login.failed',
  'identity.linked',
  'identity.unlinked',
  'factor.linked',
  'factor.unlinked',
  'account.recovered',
  'session.revoked',
  'account.suspended',
  'account.reinstated',
]);

// Never copy free text or provider-supplied labels into the subject projection.
export function createSecurityEventLog() {
  const eventsByAccount = new Map();

  return {
    record({ accountId, type, metadata = {}, now = Date.now() }) {
      if (!accountId) throw new Error('ACCOUNT_REQUIRED');
      if (!ALLOWED_TYPES.has(type)) throw new Error('INVALID_SECURITY_EVENT_TYPE');
      const list = eventsByAccount.get(accountId) ?? [];
      const entry = {
        id: randomUUID(),
        seq: list.length + 1,
        accountId,
        type,
        summary: type,
        metadata: ['totp', 'otp', 'hwk'].includes(metadata?.factor) ? { factor: metadata.factor } : {},
        occurredAt: now,
      };
      list.push(entry);
      eventsByAccount.set(accountId, list);
      return structuredClone(entry);
    },

    listForAccount({ requesterId, targetAccountId, limit = 20, offset = 0 }) {
      if (!requesterId || requesterId !== targetAccountId) {
        throw new Error('FORBIDDEN_SECURITY_HISTORY');
      }
      const list = eventsByAccount.get(targetAccountId) ?? [];
      const boundedLimit = Math.max(1, Math.min(100, Number(limit) || 20));
      const boundedOffset = Math.max(0, Number(offset) || 0);
      return {
        events: list.slice(boundedOffset, boundedOffset + boundedLimit).map(e => ({ ...e, metadata: { ...e.metadata } })),
        total: list.length,
      };
    },
  };
}
