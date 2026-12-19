import test from 'node:test';
import assert from 'node:assert/strict';
import { AnalyticsCollector } from './analytics.mjs';

test('AT-MF-165 two hires on one production increment aggregate once and strip emails/titles', () => {
  const analytics = new AnalyticsCollector('synthetic-test-hmac-key-not-live');
  const p1 = analytics.record('hire.completed', {
    subjectId: 'usr_1', productionId: 'prod_A', stepCount: 8,
    email: 'planted@synthetic.invalid', projectTitle: 'Secret Film Title', answer: 'private',
  });
  const p2 = analytics.record('hire.completed', {
    subjectId: 'usr_2', productionId: 'prod_A', stepCount: 8,
    email: 'second@synthetic.invalid',
  });

  assert.equal(analytics.getHireProductionCount(), 1);
  assert.equal(p1.productionKey, p2.productionKey);
  assert.notEqual(p1.subjectKey, p2.subjectKey);
  const serialized = JSON.stringify(analytics.events);
  assert.doesNotMatch(serialized, /planted@synthetic\.invalid|second@synthetic\.invalid|Secret Film Title|prod_A|usr_1/);
});
