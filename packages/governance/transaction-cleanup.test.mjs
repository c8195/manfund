import assert from 'node:assert/strict';
import test from 'node:test';
import { postgresGovernance } from './postgres-governance.mjs';
import { postgresEngagements } from '../engagements/postgres-engagements.mjs';
import { postgresPilot } from '../pilot/postgres-pilot.mjs';

for (const [name, adapter, route] of [
  ['governance', postgresGovernance, 'incidents/resolve'],
  ['engagements', postgresEngagements, 'tasks/status'],
  ['pilot', postgresPilot, 'cohorts/enroll'],
]) {
  test(`${name} returns validation failures with no open transaction`, async () => {
    let inTransaction = false;
    let released = false;
    const client = {
      async query(sql) {
        if (sql === 'BEGIN') inTransaction = true;
        if (sql === 'COMMIT' || sql === 'ROLLBACK') inTransaction = false;
        if (sql.includes('require_active_actor')) return { rows: [{ account_id: 'synthetic-actor' }] };
        if (sql.includes('my_capabilities')) return { rows: [{ data: { hasFreshMfa: true, capabilities: ['governance', 'pilot'] } }] };
        return { rows: [] };
      },
      release() { released = true; },
    };
    const [status] = await adapter({ connect: async () => client }, { route, method: 'POST', token: 'synthetic-token', body: {} });
    assert.equal(status, 400);
    assert.equal(released, true);
    assert.equal(inTransaction, false);
  });

  test(`${name} discards a connection if rollback fails`, async () => {
    let discarded = false;
    const client = {
      async query(sql) {
        if (sql === 'ROLLBACK') throw new Error('Synthetic connection lost');
        if (sql.includes('require_active_actor')) return { rows: [{ account_id: 'synthetic-actor' }] };
        if (sql.includes('my_capabilities')) return { rows: [{ data: { hasFreshMfa: true, capabilities: ['governance', 'pilot'] } }] };
        return { rows: [] };
      },
      release(discard) { discarded = discard; },
    };
    const [status] = await adapter({ connect: async () => client }, { route, method: 'POST', token: 'synthetic-token', body: {} });
    assert.equal(status, 400);
    assert.equal(discarded, true);
  });
}
