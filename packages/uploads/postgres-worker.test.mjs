import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { processNextUpload } from './postgres-worker.mjs';

test('worker refuses an absent restricted pool', async () => {
  await assert.rejects(processNextUpload(null), /WORKER_POOL_REQUIRED/);
});

test('scanner outage rolls back without publication', async () => {
  const calls = [];
  const client = { query: async sql => { calls.push(sql); if (sql.includes('AS ok')) return { rows: [{ ok: true }] }; if (sql.includes('SKIP LOCKED')) return { rows: [{ id: 'fixture', private_bytes: Buffer.from('fixture'), original_sha256: createHash('sha256').update('fixture').digest('hex') }] }; return { rows: [] }; }, release() {} };
  const result = await processNextUpload({ connect: async () => client }, async () => { throw Error('offline'); });
  assert.equal(result.status, 'PENDING_SCAN');
  assert.ok(calls.includes('ROLLBACK'));
  assert.ok(!calls.some(c => c.includes("scan_status='CLEAN'")));
});

test('malware verdict flags the portfolio and commits without a derivative', async () => {
  const calls = [];
  const bytes = Buffer.from('synthetic fixture');
  const client = { query: async (sql, args) => {
    calls.push({sql,args});
    if (sql.includes('AS ok')) return {rows:[{ok:true}]};
    if (sql.includes('SKIP LOCKED')) return {rows:[{id:'object',portfolio_id:'item',private_bytes:bytes,original_sha256:createHash('sha256').update(bytes).digest('hex')}]};
    return {rows:[]};
  }, release() {} };
  assert.equal((await processNextUpload({connect:async()=>client},async()=>'INFECTED')).status,'QUARANTINED_MALWARE');
  assert.ok(calls.some(c=>c.sql.includes('portfolio_item SET') && c.args[1]==='FLAGGED'));
  assert.ok(calls.some(c=>c.sql==='COMMIT'));
  assert.equal(calls.find(c=>c.sql.includes('derivative_bytes=$3')).args[2],null);
});
