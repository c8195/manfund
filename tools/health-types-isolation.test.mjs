import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

test('health client type check ignores unrelated ambient host packages', t => {
  const root = mkdtempSync(join(tmpdir(),'mf-type-isolation-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  for (const dir of ['tools','clients','node_modules/@types/unrelated']) mkdirSync(join(root,dir),{recursive:true});
  for (const file of ['tools/health-client.types.ts','clients/health.mts','tsconfig.health-client.json']) {
    copyFileSync(new URL('../'+file,import.meta.url),join(root,file));
  }
  writeFileSync(join(root,'node_modules/@types/unrelated/index.d.ts'),'declare const AbortSignal: never;');
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('../node_modules/typescript/bin/tsc',import.meta.url)),'-p',join(root,'tsconfig.health-client.json')],{encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(result.status,0,result.stdout+result.stderr);
  const config=JSON.parse(readFileSync(join(root,'tsconfig.health-client.json'),'utf8'));
  delete config.compilerOptions.types;
  writeFileSync(join(root,'tsconfig.health-client.json'),JSON.stringify(config));
  const polluted=spawnSync(process.execPath,[fileURLToPath(new URL('../node_modules/typescript/bin/tsc',import.meta.url)),'-p',join(root,'tsconfig.health-client.json')],{encoding:'utf8',timeout:15000,windowsHide:true});
  assert.notEqual(polluted.status,0,'The adversarial host type must actually cause a conflict without isolation');
  assert.match(polluted.stdout,/AbortSignal/);
});
