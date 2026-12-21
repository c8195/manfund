import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localPostgres } from './local-postgres.mjs';

test('explicit stopped local upgrade takes a backup and preserves existing records without reseeding',async t=>{
  const root=mkdtempSync(join(tmpdir(),'manfund-mfa-upgrade-'));const storageRoot=join(root,'saved');let cleanup=[];
  const close=async()=>{for(const fn of cleanup.reverse())await fn();cleanup=[];};
  t.after(async()=>{await close();rmSync(root,{recursive:true,force:true});});
  const lifecycle={after(fn){cleanup.push(fn);}};
  const first=await localPostgres(lifecycle,{auth:true,storageRoot});cleanup.push(()=>first.pool.end());
  await assert.rejects(()=>localPostgres({after(){}},{auth:true,storageRoot,upgradeLocal:true}),/already running/);
  await close();
  first.sql("INSERT INTO mf_identity.account(id,email_normalized) VALUES('11111111-1111-4111-8111-111111111111','preserve@example.invalid'); DELETE FROM mf_meta.schema_version WHERE version=21;");
  const manifest=join(storageRoot,'manfund-local.json');const old=JSON.parse(readFileSync(manifest,'utf8'));old.fingerprint='previous-version';writeFileSync(manifest,JSON.stringify(old));
  await assert.rejects(()=>localPostgres({after(){}},{auth:true,storageRoot}),/incompatible/);
  const upgraded=await localPostgres(lifecycle,{auth:true,storageRoot,upgradeLocal:true});cleanup.push(()=>upgraded.pool.end());
  const current=JSON.parse(readFileSync(manifest,'utf8'));assert.ok(existsSync(join(current.backup,'data','PG_VERSION')));
  assert.equal(JSON.parse(readFileSync(join(current.backup,'manfund-local.json'),'utf8')).fingerprint,'previous-version');
  await close();
  assert.match(upgraded.sql("SELECT count(*)=1 AS ok FROM mf_identity.account WHERE email_normalized='preserve@example.invalid';"),/ok = "t"/);
  assert.match(upgraded.sql('SELECT count(*)=1 AS ok FROM mf_meta.schema_version WHERE version=21;'),/ok = "t"/);
  rmSync(current.backup,{recursive:true,force:true});
});
