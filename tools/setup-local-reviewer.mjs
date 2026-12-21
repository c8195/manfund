import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { localPostgres } from '../db/local-postgres.mjs';
import { configureLocalReviewer } from './local-reviewer-provider.mjs';
import { recoverStaleLauncherLock } from './local-lock.mjs';

// Explicit owner-run provisioning for a fictional local test account only.
const base=join(process.env.LOCALAPPDATA || '', 'MAN-FUND');
const storageRoot=process.env.MANFUND_LOCAL_DATA || join(base,'local-db');
const configFile=join(base,'local-reviewer.json');
const cleanup=[];

try {
  if(!process.env.LOCALAPPDATA || process.env.MANFUND_MODE==='live') throw new Error('Windows local development only');
  const archivedLock = recoverStaleLauncherLock(storageRoot);
  if (archivedLock) console.log('Archived stale launcher lock: ' + archivedLock);
  if(process.argv.includes('--upgrade-only')) {
    const db=await localPostgres({after(fn){cleanup.push(fn);}},{auth:true,storageRoot,upgradeLocal:true});
    cleanup.push(()=>db.pool.end());
    console.log('Saved local database upgraded with backup. No reviewer or credential created.');
  } else {
  const origin='http://127.0.0.1:18080';
  // Use the existing local container's bootstrap administrator in memory only.
  // Never print its environment, password, token or an HTTP response body.
  const container=JSON.parse(execFileSync('docker',['inspect','manfund-keycloak'],{encoding:'utf8',windowsHide:true}))[0];
  const env=Object.fromEntries(container.Config.Env.map(value=>{const index=value.indexOf('=');return [value.slice(0,index),value.slice(index+1)];}));
  const username=env.KC_BOOTSTRAP_ADMIN_USERNAME || env.KEYCLOAK_ADMIN;
  const password=env.KC_BOOTSTRAP_ADMIN_PASSWORD || env.KEYCLOAK_ADMIN_PASSWORD;
  if(!username || !password) throw new Error('Local bootstrap admin access unavailable; configure local Keycloak administration first');
  const response=await fetch(origin+'/realms/master/protocol/openid-connect/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'password',client_id:'admin-cli',username,password}),redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!response.ok) throw new Error('Local Keycloak administrator authentication failed');
  const {access_token}=await response.json();
  const reviewer=await configureLocalReviewer({origin,adminToken:access_token,resetPassword:process.argv.includes('--reset-password')});
  let previous;
  if(existsSync(configFile)) previous=JSON.parse(readFileSync(configFile,'utf8'));
  if(previous && (previous.subject!==reviewer.subject || previous.issuer!==reviewer.issuer)) throw new Error('Saved reviewer identity changed; preserve its assignment and review recovery');
  const assignment={issuer:reviewer.issuer,subject:reviewer.subject,accountId:previous?.accountId || randomUUID(),expiresAt:Date.now()+8*3600000};
  const db=await localPostgres({after(fn){cleanup.push(fn);}},{auth:true,storageRoot,upgradeLocal:true,reviewerAssignment:assignment});
  cleanup.push(()=>db.pool.end());
  mkdirSync(base,{recursive:true});
  writeFileSync(configFile,JSON.stringify(assignment,null,2)+'\n');
  console.log('Local reviewer ready. Assignment expires '+new Date(assignment.expiresAt).toISOString());
  console.log('App: http://127.0.0.1:3000/login -> Sign in with Keycloak');
  console.log('Username: '+reviewer.username);
  if(reviewer.password) console.log('Password (shown only now; save privately): '+reviewer.password);
  else console.log('Password unchanged. If lost, rerun this setup with -ResetPassword.');
  console.log('Enroll your authenticator when Keycloak asks. Then open Security -> Verify MFA -> Review workspace.');
  }
} catch(error) {
  console.error(error instanceof Error && !error.message.includes('password=') ? error.message : 'Local reviewer setup failed');
  process.exitCode=1;
} finally {
  for(const fn of cleanup.reverse()) try{await fn();}catch{process.exitCode=1;}
}
