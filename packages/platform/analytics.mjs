import { createHmac } from 'node:crypto';

const allowedEventTypes = new Set(['hire.completed', 'application.submitted', 'onboarding.step_completed']);
const allowedExtraFields = {
  'hire.completed': new Set(['stepCount']),
  'application.submitted': new Set(['provisional']),
  'onboarding.step_completed': new Set(['step']),
};

/**
 * Privacy-minimized analytics emitter with strict event allowlist and HMAC pseudonymous keys (MF-165).
 */
export class AnalyticsCollector {
  constructor(hmacKey) {
    this.hmacKey = hmacKey;
    this.events = [];
    this.distinctProductionHires = new Set();
  }
  #pseudo(prefix, rawId) {
    return prefix + '_' + createHmac('sha256', this.hmacKey).update(prefix + ':' + rawId).digest('hex').slice(0, 16);
  }
  record(eventType, { subjectId, productionId, ...rest }) {
    if (!allowedEventTypes.has(eventType)) throw new Error('EVENT_NOT_ALLOWLISTED');
    const permitted = allowedExtraFields[eventType];
    const safeExtra = {};
    for (const [k, v] of Object.entries(rest)) {
      if (permitted.has(k) && (typeof v === 'number' || typeof v === 'boolean')) safeExtra[k] = v;
    }
    const subjectKey = this.#pseudo('sub', subjectId);
    const productionKey = this.#pseudo('prd', productionId);
    const payload = { eventType, subjectKey, productionKey, ...safeExtra };
    this.events.push(payload);
    if (eventType === 'hire.completed') this.distinctProductionHires.add(productionKey);
    return payload;
  }
  getHireProductionCount() {
    return this.distinctProductionHires.size;
  }
}
