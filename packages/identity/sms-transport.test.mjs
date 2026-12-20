import assert from 'node:assert/strict';
import test from 'node:test';
import { createSmsTransport } from './sms-transport.mjs';

test('SMS OTP transport restricts SANDBOX mode to synthetic +91000000XXXX and requires DLT config for LIVE', async () => {
  const sandbox = createSmsTransport({ SMS_MODE: 'SANDBOX' });
  const sent = await sandbox.sendOtp({ phone: '+910000000042', code: '123456', purpose: 'REGISTRATION' });
  assert.equal(sent.delivered, false);
  assert.equal(sent.simulated, true);

  await assert.rejects(
    sandbox.sendOtp({ phone: '+919876543210', code: '123456', purpose: 'REGISTRATION' }),
    /SYNTHETIC_ONLY/,
  );

  assert.throws(
    () => createSmsTransport({ SMS_MODE: 'MSG91' }),
    /SMS_PROVIDER_CONFIG_REQUIRED/,
  );

  assert.throws(
    () => createSmsTransport({ SMS_MODE: 'UNKNOWN' }),
    /INVALID_SMS_MODE/,
  );
});
