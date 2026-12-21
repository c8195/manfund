import { randomBytes } from 'node:crypto';

export async function configureLocalReviewer({origin,adminToken,realm='manfund',resetPassword=false}) {
  const url=new URL(origin);
  if(url.protocol!=='http:' || url.hostname!=='127.0.0.1' || url.pathname!=='/') throw new Error('Local loopback Keycloak only');
  if(!/^[a-zA-Z0-9_-]+$/.test(realm)) throw new Error('Invalid local realm');
  const base=origin+'/admin/realms/'+realm;
  async function api(path,method='GET',body){
    const response=await fetch(base+path,{method,headers:{authorization:'Bearer '+adminToken,'content-type':'application/json'},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok) throw new Error('Local Keycloak setup failed ('+response.status+') at '+path);
    return response.status===204 || response.status===201 ? null : response.json();
  }
  const clients=await api('/clients?clientId=manfund-web');
  if(clients.length!==1) throw new Error('Exactly one manfund-web client is required');
  const client=await api('/clients/'+clients[0].id);
  const flowAlias='manfund-reviewer-browser';
  let flows=await api('/authentication/flows');
  let flow=flows.find(row=>row.alias===flowAlias);
  const binding=client.authenticationFlowBindingOverrides?.browser;
  if(binding && binding!==flow?.id) throw new Error('Custom app browser flow exists; preserve it and review MFA configuration');
  const actions=await api('/authentication/required-actions');
  const recoveryAction=actions.find(action=>action.providerId==='CONFIGURE_RECOVERY_AUTHN_CODES');
  if(recoveryAction && !recoveryAction.enabled) await api('/authentication/required-actions/'+recoveryAction.alias,'PUT',{...recoveryAction,enabled:true,defaultAction:false});
  if(!flow){
    await api('/authentication/flows/browser/copy','POST',{newName:flowAlias});
    flows=await api('/authentication/flows');flow=flows.find(row=>row.alias===flowAlias);
  }
  if(!flow) throw new Error('Local MFA flow was not created');
  const executions=await api('/authentication/flows/'+flowAlias+'/executions');
  for(const execution of executions.filter(row=>row.providerId==='auth-recovery-authn-code-form')) {
    if(execution.requirement==='DISABLED') await api('/authentication/flows/'+flowAlias+'/executions','PUT',{id:execution.id,requirement:'ALTERNATIVE'});
    const config={alias:'manfund-recovery-'+execution.id,config:{'default.reference.value':'recovery-code','default.reference.maxAge':'300'}};
    if(execution.authenticationConfig) await api('/authentication/config/'+execution.authenticationConfig,'PUT',config);
    else await api('/authentication/executions/'+execution.id+'/config','POST',config);
  }
  const otp=executions.filter(row=>row.providerId==='auth-otp-form');
  if(!otp.length) throw new Error('Browser flow has no OTP execution');
  for(const execution of otp){
    const config={alias:'manfund-otp-'+execution.id,config:{'default.reference.value':'otp','default.reference.maxAge':'300'}};
    if(execution.authenticationConfig) await api('/authentication/config/'+execution.authenticationConfig,'PUT',config);
    else await api('/authentication/executions/'+execution.id+'/config','POST',config);
  }
  const mappers=await api('/clients/'+client.id+'/protocol-mappers/models');
  if(!mappers.some(row=>row.name==='manfund-provider-amr')) await api('/clients/'+client.id+'/protocol-mappers/models','POST',{
    name:'manfund-provider-amr',protocol:'openid-connect',protocolMapper:'oidc-amr-mapper',config:{'id.token.claim':'true','access.token.claim':'true'},
  });
  await api('/clients/'+client.id,'PUT',{...client,authenticationFlowBindingOverrides:{...client.authenticationFlowBindingOverrides,browser:flow.id}});
  const username='local-reviewer';
  let users=await api('/users?exact=true&username='+username);
  let password;
  if(!users.length){
    password=randomBytes(24).toString('base64url');
    await api('/users','POST',{username,email:'reviewer.local@example.invalid',emailVerified:true,enabled:true,firstName:'Local',lastName:'Review tester',requiredActions:['CONFIGURE_TOTP'],credentials:[{type:'password',value:password,temporary:false}]});
    users=await api('/users?exact=true&username='+username);
  }else if(resetPassword){
    password=randomBytes(24).toString('base64url');
    await api('/users/'+users[0].id+'/reset-password','PUT',{type:'password',value:password,temporary:false});
  }
  if(users.length!==1) throw new Error('Reviewer identity is ambiguous');
  return {issuer:origin+'/realms/'+realm,subject:users[0].id,username,password};
}
