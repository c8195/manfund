import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { KeyRing, enforceTlsPolicy } from './crypto-envelope.mjs';

test('AT-MF-127 rotates keys, restores prior backup, and rejects wrong key safely', () => {
  const keyV1 = randomBytes(32);
  const keyV2 = randomBytes(32);
  const wrongKey = randomBytes(32);
  const ring = new KeyRing('k1', keyV1);

  const backup = ring.encrypt('synthetic-private-script-v1', 'proj:p1');
  assert.equal(backup.keyId, 'k1');
  assert.ok(!backup.ciphertext.includes('synthetic-private'));

  // Rotate to k2 while retaining k1 for prior backups
  ring.rotate('k2', keyV2);
  const fresh = ring.encrypt('synthetic-private-script-v2', 'proj:p1');
  assert.equal(fresh.keyId, 'k2');

  assert.equal(ring.decrypt(backup, 'proj:p1'), 'synthetic-private-script-v1');
  assert.equal(ring.decrypt(fresh, 'proj:p1'), 'synthetic-private-script-v2');

  // Wrong key ring fails safely without leaking plaintext
  const wrongRing = new KeyRing('k1', wrongKey);
  assert.throws(() => wrongRing.decrypt(backup, 'proj:p1'), { message: 'Decryption failed' });
  // Wrong AAD fails safely
  assert.throws(() => ring.decrypt(backup, 'proj:p2'), { message: 'Decryption failed' });

  // TLS enforcement
  assert.equal(enforceTlsPolicy('https://manfund.example/api/v1'), true);
  assert.equal(enforceTlsPolicy('http://127.0.0.1:3001/api/v1/health/live'), true);
  assert.throws(() => enforceTlsPolicy('http://manfund.example/api/v1'), /TLS required/);
});
