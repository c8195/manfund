import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { processNextUpload } from './postgres-worker.mjs';

test('worker refuses an absent restricted pool', async () => {
  await assert.rejects(processNextUpload(null), /WORKER_POOL_REQUIRED/);
});

test('scanner outage closes claim transaction before scan and leaves pending without CLEAN update', async () => {
  const events = [];
  let inTx = false;
  let txOpenDuringScan = null;
  let releasedBeforeScan = false;
  let clientSeq = 0;

  const pool = {
    async connect() {
      const cid = ++clientSeq;
      return {
        async query(sql) {
          events.push({ cid, sql });
          if (sql === 'BEGIN') inTx = true;
          if (sql === 'COMMIT' || sql === 'ROLLBACK') inTx = false;
          if (sql.includes('AS ok')) return { rows: [{ ok: true }] };
          if (sql.includes('SKIP LOCKED')) {
            return {
              rows: [{
                id: 'fixture',
                private_bytes: Buffer.from('fixture'),
                original_sha256: createHash('sha256').update('fixture').digest('hex'),
              }],
            };
          }
          return { rows: [] };
        },
        release() {
          events.push({ cid, released: true });
          if (cid === 1) releasedBeforeScan = !inTx;
        },
      };
    },
  };

  const result = await processNextUpload(pool, async () => {
    txOpenDuringScan = inTx;
    events.push({ scannerCalled: true });
    throw Error('offline');
  });

  assert.equal(result.status, 'PENDING_SCAN');
  assert.equal(txOpenDuringScan, false);
  assert.equal(releasedBeforeScan, true);
  const commitIdx = events.findIndex(e => e.sql === 'COMMIT');
  const scannerIdx = events.findIndex(e => e.scannerCalled === true);
  assert.ok(commitIdx !== -1 && scannerIdx !== -1 && commitIdx < scannerIdx);
  assert.ok(!events.some(e => typeof e.sql === 'string' && e.sql.includes("scan_status='CLEAN'")));
  assert.ok(!events.some(e => typeof e.sql === 'string' && e.sql.includes('UPDATE mf_uploads.media_object')));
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
