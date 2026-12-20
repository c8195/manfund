import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmailTransport } from './smtp-transport.mjs';

test('SMTP transport refuses live addresses in SANDBOX mode and rejects missing config in LIVE mode', async () => {
  const sandbox = createEmailTransport({ MAIL_MODE: 'SANDBOX' });
  await assert.rejects(
    sandbox.sendVerificationEmail({ to: 'realperson@gmail.com', token: 'tok_123' }),
    /SYNTHETIC_ONLY/,
  );

  assert.throws(
    () => createEmailTransport({ MAIL_MODE: 'LIVE' }),
    /SMTP_CONFIG_REQUIRED/,
  );

  // Disabled mode fails closed cleanly
  const off = createEmailTransport({ MAIL_MODE: 'DISABLED' });
  await assert.rejects(
    off.sendVerificationEmail({ to: 'demo@example.invalid', token: 'tok_123' }),
    /MAIL_DISABLED/,
  );
});
