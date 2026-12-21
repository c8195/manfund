import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
export async function checkB04Browser(apiUrl, ownerToken, reviewerToken, options={}) {
  const reservation=createServer().listen(options.port ?? 0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;
  await new Promise(resolve=>reservation.close(resolve));
  const web=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{cwd:new URL('../apps/web/',import.meta.url),env:{...process.env,API_PORT:new URL(apiUrl).port,NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','inherit'],windowsHide:true});
  try {
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Browser fixture startup timed out')),30000);web.on('error',reject);web.stdout.on('data',b=>{if(b.toString().includes('Ready in')){clearTimeout(timer);resolve();}});web.once('exit',()=>{clearTimeout(timer);reject(Error('Browser fixture exited'));});});
    const py=spawn(process.env.STUDIO_PYTHON||'python',['-B',options.script ?? 'tools/b04-admin-browser.py'],{stdio:['pipe','inherit','inherit'],windowsHide:true,timeout:120000});
    py.stdin.end(JSON.stringify({...options.payload,base:'http://127.0.0.1:'+port,ownerToken,reviewerToken}));
    const [code]=await once(py,'exit');assert.equal(code,0,'B04 administration browser test');
  } finally {if(web.exitCode===null){web.kill();await once(web,'exit');}}
}
