/**
 * Transactional outbox dispatcher with lease claiming, consumer deduplication,
 * bounded retries, and poison-message quarantine (MF-167).
 */
export class OutboxQueue {
  constructor({ maxAttempts = 3, leaseMs = 5000 } = {}) {
    this.maxAttempts = maxAttempts;
    this.leaseMs = leaseMs;
    this.events = [];
    this.delivered = new Set();
  }
  enqueue({ eventId, type, payload }) {
    this.events.push({ eventId, type, payload, status: 'PENDING', attempts: 0, leaseUntil: 0, lastError: null });
  }
  claim(now = Date.now()) {
    for (const evt of this.events) {
      const leaseExpired = evt.status === 'PROCESSING' && evt.leaseUntil <= now;
      if (evt.status === 'PENDING' || leaseExpired) {
        evt.status = 'PROCESSING';
        evt.attempts += 1;
        evt.leaseUntil = now + this.leaseMs;
        return evt;
      }
    }
    return null;
  }
  async processNext(consumer, handler, now = Date.now()) {
    const evt = this.claim(now);
    if (!evt) return { processed: false };
    const deliveryKey = `${consumer}::${evt.eventId}`;
    try {
      if (!this.delivered.has(deliveryKey)) {
        await handler(evt);
        this.delivered.add(deliveryKey);
      }
      evt.status = 'SENT';
      evt.leaseUntil = 0;
      return { processed: true, eventId: evt.eventId, status: 'SENT' };
    } catch (error) {
      evt.lastError = String(error?.message ?? 'HANDLER_ERROR');
      evt.leaseUntil = 0;
      evt.status = evt.attempts >= this.maxAttempts ? 'POISON' : 'PENDING';
      return { processed: true, eventId: evt.eventId, status: evt.status };
    }
  }
}
