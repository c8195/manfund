import { createHash } from 'node:crypto';

const knownEnvironments = new Set(['local', 'test', 'staging', 'production', 'live']);
const FLAG_KEY_RE = /^[a-zA-Z0-9._-]{2,80}$/;

/**
 * Deterministic 0..99 bucket for percentage rollouts (Forem Flipper style).
 */
export function computeRolloutBucket(flag, subjectId) {
  const hash = createHash('sha256').update(`${String(flag)}:${String(subjectId || '')}`, 'utf8').digest();
  return (hash.readUInt32BE(0) % 100);
}

/**
 * Feature flag evaluator with fail-closed defaults, authorization-first checks,
 * percentage rollout + actor/group targeting, and append-only audit logging (MF-168, H4).
 */
export class FeatureFlags {
  constructor({ config, environment, auditLog, rules = null }) {
    this.config = config && typeof config === 'object' ? { ...config } : null;
    this.environment = environment;
    this.auditLog = auditLog;
    this.rules = rules && typeof rules === 'object' ? { ...rules } : {};
  }

  setFlag({ actorId, isOperator, flag, enabled, reason, rolloutPercent = null, targetActors = null, targetGroups = null }) {
    if (!isOperator) throw new Error('FLAG_ADMIN_DENIED');
    if (!FLAG_KEY_RE.test(String(flag || ''))) throw new Error('INVALID_FLAG_KEY');
    if (!this.config) this.config = {};
    const prev = this.config[flag] === true;
    const nextEnabled = Boolean(enabled);
    this.config[flag] = nextEnabled;
    if (rolloutPercent !== null || targetActors !== null || targetGroups !== null) {
      const pct = rolloutPercent === null ? 100 : Math.max(0, Math.min(100, Math.floor(Number(rolloutPercent))));
      this.rules[flag] = {
        enabled: nextEnabled,
        rolloutPercent: Number.isFinite(pct) ? pct : 0,
        targetActors: Array.isArray(targetActors) ? targetActors.map(String) : [],
        targetGroups: Array.isArray(targetGroups) ? targetGroups.map(String) : [],
      };
    } else if (this.rules[flag]) {
      this.rules[flag] = {
        ...this.rules[flag],
        enabled: nextEnabled,
      };
    }
    this.auditLog?.append({
      actorId,
      scope: 'feature-flag:' + flag,
      action: 'feature_flag.update',
      result: 'ALLOW',
      reason: `${prev} -> ${nextEnabled} (${reason || 'operator update'})`,
    });
    return this.config[flag];
  }

  canAccess({ flag, isAuthorized, actorId = null, groups = [] }) {
    // Authorization check ALWAYS precedes flag evaluation.
    if (!isAuthorized) return false;
    // Unknown environment or missing config fails closed.
    if (!knownEnvironments.has(this.environment) || !this.config) return false;
    if (this.config[flag] !== true) return false;

    const rule = this.rules?.[flag];
    if (!rule) return true;
    if (rule.enabled !== true) return false;
    if (actorId && Array.isArray(rule.targetActors) && rule.targetActors.includes(String(actorId))) {
      return true;
    }
    if (Array.isArray(groups) && Array.isArray(rule.targetGroups) && groups.some(g => rule.targetGroups.includes(String(g)))) {
      return true;
    }
    const pct = Number(rule.rolloutPercent ?? 100);
    if (pct >= 100) return true;
    if (pct <= 0 || !actorId) return false;
    return computeRolloutBucket(flag, actorId) < pct;
  }
}

/**
 * PostgreSQL-backed feature flag store with TTL caching & singleflight stampede protection.
 * Falls back fail-closed on DB errors (never silently enables restricted flags).
 */
export function createPgFeatureFlagsStore({
  pool,
  environment = process.env.MANFUND_MODE || 'local',
  ttlMs = 30_000,
  nowFn = () => Date.now(),
}) {
  let cached = null;
  let expiresAt = 0;
  let inflight = null;
  let refreshGen = 0;

  async function refresh() {
    if (!pool || typeof pool.query !== 'function') {
      return new FeatureFlags({ config: null, environment });
    }
    if (inflight) return inflight;
    const gen = refreshGen;
    let settled = false;
    const pending = (async () => {
      try {
        const { rows } = await pool.query(
          `SELECT flag_key, enabled, rollout_percent, target_actors, target_groups
           FROM mf_platform.feature_flag
           WHERE environment = $1`,
          [environment],
        );
        const config = {};
        const rules = {};
        for (const row of rows || []) {
          config[row.flag_key] = Boolean(row.enabled);
          rules[row.flag_key] = {
            enabled: Boolean(row.enabled),
            rolloutPercent: Number(row.rollout_percent ?? 0),
            targetActors: Array.isArray(row.target_actors) ? row.target_actors : [],
            targetGroups: Array.isArray(row.target_groups) ? row.target_groups : [],
          };
        }
        const evaluator = new FeatureFlags({ config, rules, environment });
        if (gen === refreshGen) {
          cached = evaluator;
          expiresAt = nowFn() + ttlMs;
        }
        return evaluator;
      } catch {
        // Fail closed when flag storage cannot be reached.
        return new FeatureFlags({ config: null, environment });
      } finally {
        settled = true;
        if (gen === refreshGen) {
          inflight = null;
        }
      }
    })();
    if (!settled && gen === refreshGen) {
      inflight = pending;
    }
    return pending;
  }

  async function getEvaluator({ forceRefresh = false } = {}) {
    if (!forceRefresh && cached && nowFn() < expiresAt) return cached;
    return refresh();
  }

  async function canAccess(input) {
    if (!input?.isAuthorized) return false;
    const evaluator = await getEvaluator();
    return evaluator.canAccess(input);
  }

  function invalidate() {
    refreshGen += 1;
    cached = null;
    expiresAt = 0;
    inflight = null;
  }

  return { getEvaluator, canAccess, invalidate };
}
