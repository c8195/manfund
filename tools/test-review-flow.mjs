import { spawnSync } from 'node:child_process';
const result=spawnSync(process.execPath,['--test','db/b05-opportunities.integration.mjs'],{
  env:{...process.env,MANFUND_REVIEW_BROWSER:'1',NEXT_TELEMETRY_DISABLED:'1'},stdio:'inherit',windowsHide:true,
});
if(result.error) throw result.error;
process.exitCode=result.status ?? 1;
