const knownEnvironments = new Set(['local', 'test', 'staging', 'production']);

/**
 * Feature flag evaluator with fail-closed defaults, authorization-first checks,
 * and append-only administrative change auditing (MF-168).
 */
export class FeatureFlags {
  constructor({ config, environment, auditLog }) {
    this.config = config && typeof config === 'object' ? { ...config } : null;
    this.environment = environment;
    this.auditLog = auditLog;
  }
  setFlag({ actorId, isOperator, flag, enabled, reason }) {
    if (!isOperator) throw new Error('FLAG_ADMIN_DENIED');
    if (!this.config) this.config = {};
    const prev = this.config[flag] === true;
    this.config[flag] = Boolean(enabled);
    this.auditLog?.append({
      actorId, scope: 'feature-flag:' + flag, action: 'feature_flag.update',
      result: 'ALLOW', reason: `${prev} -> ${this.config[flag]} (${reason || 'operator update'})`,
    });
    return this.config[flag];
  }
  canAccess({ flag, isAuthorized }) {
    // Authorization check ALWAYS precedes flag evaluation.
    if (!isAuthorized) return false;
    // Unknown environment or missing config fails closed.
    if (!knownEnvironments.has(this.environment) || !this.config) return false;
    return this.config[flag] === true;
  }
}
