import { createHmac, timingSafeEqual } from 'node:crypto';
import { evaluateCustomFiltersV2 } from '../moderation/custom-filters.mjs';

/**
 * Clean-room CustomFilter evaluator (warn/blur/hide) — replaces AGPL Mastodon filter logic.
 * Supports both legacy v1 (`phrase`, `contexts`) and v2 (`keywords`, `wholeWord`, `statusIds`, context equivalence).
 */
export function evaluateCustomFilters(text, filters = [], context = 'feed', now = Date.now(), extra = {}) {
  const result = evaluateCustomFiltersV2(text, filters, context, now, extra);
  return { action: result.action, matched: result.matched };
}

/**
 * Clean-room NotificationPolicy inbox filter.
 */
export function filterNotification(policy, meta = {}) {
  if (meta.mandatory) return { route: 'inbox', filtered: false };
  if (policy?.filterNotFollowing && !meta.isFollowing) return { route: 'requests', filtered: true, reason: 'NOT_FOLLOWING' };
  if (policy?.filterNewAccounts && meta.accountAgeDays < 7) return { route: 'requests', filtered: true, reason: 'NEW_ACCOUNT' };
  if (policy?.filterBots && meta.isBot) return { route: 'requests', filtered: true, reason: 'BOT_ACCOUNT' };
  return { route: 'inbox', filtered: false };
}

/**
 * Clean-room outbound webhook HMAC-SHA256 signer & constant-time verifier.
 */
export function signWebhookPayload(secret, timestamp, rawBody) {
  const msg = `${timestamp}.${rawBody}`;
  const sig = createHmac('sha256', secret).update(msg).digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

export function verifyWebhookSignature(secret, header, rawBody, { toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const parts = Object.fromEntries(String(header || '').split(',').map(p => p.split('=')));
  const ts = Number.parseInt(parts.t || '', 10);
  if (!Number.isFinite(ts) || !parts.v1 || Math.abs(nowSec - ts) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  const a = Buffer.from(parts.v1, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * RFC 8058 one-click email unsubscribe headers.
 */
export function buildRfc8058Headers(unsubscribeUrl) {
  if (!/^https:\/\//.test(String(unsubscribeUrl || ''))) {
    throw new Error('HTTPS_UNSUBSCRIBE_REQUIRED');
  }
  return {
    'List-Unsubscribe': `<${unsubscribeUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

/**
 * Clean-room Prometheus text exposition serializer (zero EE code, zero external dependency).
 */
export function formatPrometheusMetrics(metrics = []) {
  const lines = [];
  for (const m of metrics) {
    lines.push(`# HELP ${m.name} ${m.help || m.name}`);
    lines.push(`# TYPE ${m.name} ${m.type || 'gauge'}`);
    for (const sample of m.samples || [{ labels: {}, value: m.value ?? 0 }]) {
      const labelPairs = Object.entries(sample.labels || {}).map(([k, v]) => `${k}="${String(v).replaceAll('"', '\\"')}"`);
      const labelStr = labelPairs.length ? `{${labelPairs.join(',')}}` : '';
      lines.push(`${sample.name || m.name}${labelStr} ${Number(sample.value)}`);
    }
  }
  return lines.join('\n') + '\n';
}

/**
 * Reversible ADR-018 automated spam heuristic (returns hold suggestion only, never permanent ban).
 */
export function assessSpamRisk({ body = '', linkCount = 0, duplicateCount = 0 } = {}) {
  let score = 0;
  if (linkCount >= 4) score += 0.4;
  if (duplicateCount >= 3) score += 0.4;
  if (/(free money|guaranteed profit|crypto airdrop)/i.test(body)) score += 0.35;
  if (score >= 0.7) {
    return { action: 'TEMPORARY_HOLD', score: Math.min(1, score), reversible: true, requiresHumanAppeal: true };
  }
  return { action: 'ALLOW', score, reversible: true, requiresHumanAppeal: false };
}
