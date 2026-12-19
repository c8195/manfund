import { randomUUID } from 'node:crypto';

const sensitiveKeys = new Set([
  'authorization', 'cookie', 'set-cookie', 'password', 'token', 'secret',
  'otp', 'idnumber', 'email', 'phone', 'x-api-key', 'x-csrf-token',
]);

function scrubString(value, knownSecrets) {
  let out = value;
  for (const s of knownSecrets) {
    if (s) out = out.replaceAll(s, '[REDACTED]');
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, 'postgresql://[REDACTED]');
  // Strip query parameters from embedded URLs
  out = out.replace(/(https?:\/\/[^\s"'?]+)\?[^\s"']*/gi, '$1?[REDACTED]');
  return out;
}

export function redactValue(value, knownSecrets = [], depth = 0) {
  if (depth > 8) return '[DEPTH_LIMIT]';
  if (typeof value === 'string') return scrubString(value, knownSecrets);
  if (value instanceof Error) {
    return { name: value.name, message: scrubString(value.message, knownSecrets) };
  }
  if (Array.isArray(value)) return value.map(v => redactValue(v, knownSecrets, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sensitiveKeys.has(k.toLowerCase()) ? '[REDACTED]' : redactValue(v, knownSecrets, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Structured JSON logger with single traceId propagation and recursive redaction (MF-173).
 */
export function createLogger({ service, traceId = randomUUID(), knownSecrets = [], sink = () => {} }) {
  return {
    traceId,
    child(childService) {
      return createLogger({ service: childService, traceId, knownSecrets, sink });
    },
    log(level, event, data = {}) {
      const record = {
        at: new Date().toISOString(),
        level,
        service,
        traceId,
        event,
        data: redactValue(data, knownSecrets),
      };
      sink(JSON.stringify(record));
      return record;
    },
  };
}
