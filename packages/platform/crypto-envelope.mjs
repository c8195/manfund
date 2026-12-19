import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM authenticated encryption envelope with rotatable key ring (MF-127).
 * Wrong keys or tampered bytes fail closed without leaking plaintext.
 */
export class KeyRing {
  constructor(activeKeyId, keyBuffer) {
    this.keys = new Map();
    this.rotate(activeKeyId, keyBuffer);
  }
  rotate(newKeyId, keyBuffer) {
    if (!Buffer.isBuffer(keyBuffer) || keyBuffer.length !== 32) {
      throw new Error('AES-256-GCM requires a 32-byte key');
    }
    this.keys.set(newKeyId, Buffer.from(keyBuffer));
    this.activeKeyId = newKeyId;
  }
  encrypt(plaintext, aad = '') {
    const iv = randomBytes(12);
    const key = this.keys.get(this.activeKeyId);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      alg: 'aes-256-gcm',
      keyId: this.activeKeyId,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
  }
  decrypt(envelope, aad = '') {
    const key = this.keys.get(envelope?.keyId);
    if (!key) throw new Error('Decryption failed');
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
      if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
        decipher.final(),
      ]);
      return plain.toString('utf8');
    } catch {
      throw new Error('Decryption failed');
    }
  }
}

export function enforceTlsPolicy(url, { allowLoopbackHttp = true } = {}) {
  const parsed = new URL(url);
  if (parsed.protocol === 'https:') return true;
  if (allowLoopbackHttp && parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
    return true;
  }
  throw new Error('TLS required for non-loopback endpoints');
}
