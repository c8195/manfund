import test from 'node:test';
import assert from 'node:assert/strict';
import { OutboxQueue } from './outbox.mjs';

test('AT-MF-167 replay after crash causes zero duplicate effects and poison item leaves other jobs runnable', async () => {
  const queue = new OutboxQueue({ maxAttempts: 2, leaseMs: 100 });
  const sideEffects = [];
  queue.enqueue({ eventId: 'evt_1', type: 'offer.issued', payload: { offerId: 'of_1' } });
  queue.enqueue({ eventId: 'evt_poison', type: 'bad.job', payload: {} });
  queue.enqueue({ eventId: 'evt_2', type: 'notice.send', payload: { ok: true } });

  // Simulate delivery succeeded, then worker crashed before ack (lease expires)
  const claimed = queue.claim(1000);
  sideEffects.push(claimed.eventId);
  queue.delivered.add(`workerA::${claimed.eventId}`);
  // Replay after lease expiry -> no duplicate side effect
  const replayed = await queue.processNext('workerA', evt => sideEffects.push(evt.eventId), 1200);
  assert.equal(replayed.status, 'SENT');
  assert.deepEqual(sideEffects, ['evt_1']);

  // Poison item hits maxAttempts -> quarantined as POISON
  const r1 = await queue.processNext('workerA', () => { throw new Error('boom'); }, 1300);
  assert.equal(r1.status, 'PENDING');
  // Unrelated evt_2 succeeds? Claim order picks poison first when PENDING; both attempts quarantine poison
  const r2 = await queue.processNext('workerA', () => { throw new Error('boom'); }, 1400);
  assert.equal(r2.status, 'POISON');

  // Unrelated job remains runnable and completes cleanly
  const r3 = await queue.processNext('workerA', evt => sideEffects.push(evt.eventId), 1500);
  assert.equal(r3.status, 'SENT');
  assert.deepEqual(sideEffects, ['evt_1', 'evt_2']);
});
