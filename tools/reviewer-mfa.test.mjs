import test from 'node:test';
import assert from 'node:assert/strict';

test('only a fresh provider OTP claim can become a session-bound MFA assertion',async()=>{
  const {providerMfa}=await import('../packages/identity/provider-mfa.mjs');
  const now=Date.now();
  assert.equal(providerMfa({amr:['pwd'],auth_time:now/1000},now),null);
  assert.equal(providerMfa({amr:['otp'],auth_time:(now-301000)/1000},now),null);
  assert.equal(providerMfa({amr:['otp'],auth_time:(now+60000)/1000},now),null);
  assert.equal(providerMfa({amr:'otp',auth_time:now/1000},now),null);
  for (const auth_time of [String(now/1000), [now/1000]]) {
    assert.equal(providerMfa({amr:['otp'],auth_time},now),null);
  }
  assert.deepEqual(providerMfa({amr:['pwd','otp'],auth_time:Math.floor(now/1000)},now),{amr:['totp'],verifiedAt:Math.floor(now/1000)*1000});
});
