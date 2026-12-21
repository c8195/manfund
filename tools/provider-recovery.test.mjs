import test from 'node:test';
import assert from 'node:assert/strict';
import { providerRecovery } from '../packages/identity/provider-recovery.mjs';
test('only a fresh explicit provider recovery claim triggers account-wide revocation', () => {
  const now = 2000000000000;
  assert.equal(providerRecovery({ amr: ['recovery-code'], auth_time: now / 1000 }, now), true);
  for (const claims of [{ amr: ['otp'], auth_time: now / 1000 }, { amr: ['recovery-code'], auth_time: now / 1000 - 301 }, { amr: ['recovery-code'], auth_time: now / 1000 + 1 }, { amr: ['recovery-code'] }]) assert.equal(providerRecovery(claims, now), false);
});
