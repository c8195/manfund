import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

function isNonLocalRuntimeMode(env = {}) {
  const mode = String(env?.MANFUND_MODE ?? '').trim().toLowerCase();
  const mfEnv = String(env?.MANFUND_ENV ?? '').trim().toLowerCase();
  return mode === 'staging' || mode === 'live' || mfEnv === 'staging' || mfEnv === 'live';
}

function parseKeyMaterial(raw) {
  const value = String(raw ?? '').trim();
  if (!value) throw new Error('INVALID_ENVELOPE_KEY_MATERIAL');
  if (value.startsWith('hex:')) {
    const hex = value.slice(4).trim();
    if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('INVALID_ENVELOPE_KEY_MATERIAL');
    return Buffer.from(hex, 'hex');
  }
  if (value.startsWith('base64:')) {
    const b64 = value.slice(7).trim();
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error('INVALID_ENVELOPE_KEY_MATERIAL');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length !== 32) throw new Error('INVALID_ENVELOPE_KEY_MATERIAL');
    return buf;
  }
  if (/^[0-9a-f]{64}$/i.test(value)) {
    return Buffer.from(value, 'hex');
  }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    const buf = Buffer.from(value, 'base64');
    if (buf.length === 32) return buf;
  }
  throw new Error('INVALID_ENVELOPE_KEY_MATERIAL');
}

/**
 * AES-256-GCM authenticated encryption envelope with rotatable key ring (MF-127, #82).
 * Wrong keys or tampered bytes fail closed without leaking plaintext.
 */
export class KeyRing {
  constructor(activeKeyId, keyBuffer) {
    this.keys = new Map();
    this.rotate(activeKeyId, keyBuffer);
  }

  static fromEnv(env = process.env, { prefix = 'MANFUND_ENVELOPE_KEY', requireConfigured } = {}) {
    const sourceEnv = env && typeof env === 'object' ? env : {};
    const mustConfigure = typeof requireConfigured === 'boolean'
      ? requireConfigured
      : isNonLocalRuntimeMode(sourceEnv);
    const cleanPrefix = String(prefix ?? 'MANFUND_ENVELOPE_KEY').trim() || 'MANFUND_ENVELOPE_KEY';

    const discovered = new Map();
    const activeIdRaw = String(sourceEnv[`${cleanPrefix}_ACTIVE_ID`] ?? '').trim();

    const jsonRaw = String(sourceEnv[`${cleanPrefix}_RING_JSON`] ?? sourceEnv[`${cleanPrefix}S_JSON`] ?? '').trim();
    if (jsonRaw) {
      let parsed;
      try {
        parsed = JSON.parse(jsonRaw);
      } catch {
        throw new Error('INVALID_ENVELOPE_KEY_RING_JSON');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('INVALID_ENVELOPE_KEY_RING_JSON');
      }
      for (const [kId, kVal] of Object.entries(parsed)) {
        const cleanId = String(kId ?? '').trim();
        if (!cleanId) throw new Error('INVALID_ENVELOPE_KEY_ID');
        discovered.set(cleanId, parseKeyMaterial(kVal));
      }
    }

    const csvRaw = String(sourceEnv[`${cleanPrefix}S`] ?? '').trim();
    if (csvRaw) {
      for (const part of csvRaw.split(',')) {
        const item = part.trim();
        if (!item) continue;
        const eqIdx = item.indexOf('=');
        if (eqIdx <= 0) throw new Error('INVALID_ENVELOPE_KEY_SPEC');
        const cleanId = item.slice(0, eqIdx).trim();
        const material = item.slice(eqIdx + 1).trim();
        discovered.set(cleanId, parseKeyMaterial(material));
      }
    }

    const varPrefix = `${cleanPrefix}_`;
    for (const [envKey, envVal] of Object.entries(sourceEnv)) {
      if (!envKey.startsWith(varPrefix)) continue;
      if (envKey === `${cleanPrefix}_ACTIVE_ID` || envKey === `${cleanPrefix}_RING_JSON`) continue;
      const val = String(envVal ?? '').trim();
      if (!val) continue;
      const suffix = envKey.slice(varPrefix.length).trim();
      if (!suffix) continue;
      discovered.set(suffix, parseKeyMaterial(val));
    }

    if (discovered.size === 0 && sourceEnv[cleanPrefix]) {
      const singleVal = String(sourceEnv[cleanPrefix]).trim();
      if (singleVal) {
        discovered.set(activeIdRaw || 'v1', parseKeyMaterial(singleVal));
      }
    }

    if (discovered.size === 0) {
      if (mustConfigure) {
        throw new Error('ENVELOPE_KEYS_NOT_CONFIGURED');
      }
      return null;
    }

    let resolvedActiveId = activeIdRaw;
    if (resolvedActiveId) {
      if (!discovered.has(resolvedActiveId)) {
        const ciMatch = [...discovered.keys()].find(
          k => k.toLowerCase() === resolvedActiveId.toLowerCase(),
        );
        if (!ciMatch) {
          throw new Error('ACTIVE_ENVELOPE_KEY_MISSING');
        }
        const buf = discovered.get(ciMatch);
        discovered.delete(ciMatch);
        discovered.set(resolvedActiveId, buf);
      }
    } else {
      const sortedIds = [...discovered.keys()].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }),
      );
      resolvedActiveId = sortedIds[sortedIds.length - 1];
    }

    const activeBuf = discovered.get(resolvedActiveId);
    const ring = new KeyRing(resolvedActiveId, activeBuf);
    for (const [keyId, keyBuf] of discovered.entries()) {
      if (keyId !== resolvedActiveId) {
        ring.keys.set(keyId, Buffer.from(keyBuf));
      }
    }
    return ring;
  }

  hasKey(keyId) {
    return this.keys.has(keyId);
  }

  listKeyIds() {
    return [...this.keys.keys()];
  }

  rotate(newKeyId, keyBuffer) {
    if (!newKeyId || typeof newKeyId !== 'string') {
      throw new Error('KeyRing requires a non-empty keyId');
    }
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

/**
 * Computes a domain-separated HMAC-SHA256 blind index for exact-match lookups
 * on encrypted fields without exposing plaintext (#113).
 */
export function computeBlindIndex(value, { key, context = 'default', lengthBytes = 16 } = {}) {
  if (value === null || value === undefined) {
    throw new Error('INVALID_BLIND_INDEX_VALUE');
  }
  const cleanContext = String(context ?? '').trim();
  if (!cleanContext) {
    throw new Error('INVALID_BLIND_INDEX_CONTEXT');
  }
  const keyBuf = Buffer.isBuffer(key) || key instanceof Uint8Array
    ? Buffer.from(key)
    : typeof key === 'string'
      ? Buffer.from(key, 'utf8')
      : null;
  if (!keyBuf || keyBuf.length < 16) {
    throw new Error('INVALID_BLIND_INDEX_KEY');
  }
  if (!Number.isInteger(lengthBytes) || lengthBytes < 8 || lengthBytes > 32) {
    throw new Error('INVALID_BLIND_INDEX_LENGTH');
  }
  return createHmac('sha256', keyBuf)
    .update(`${cleanContext}\x00${String(value)}`, 'utf8')
    .digest('hex')
    .slice(0, lengthBytes * 2);
}

/**
 * Re-wraps an existing envelope under `keyRing.activeKeyId` while preserving AAD (#82).
 */
export function reencryptEnvelope(keyRing, envelope, aad = '') {
  if (!keyRing || typeof keyRing.decrypt !== 'function' || typeof keyRing.encrypt !== 'function') {
    throw new Error('KEY_RING_REQUIRED');
  }
  const plaintext = keyRing.decrypt(envelope, aad);
  return keyRing.encrypt(plaintext, aad);
}

/**
 * Re-encrypts a bounded batch of rows whose envelope `keyId` differs from
 * `keyRing.activeKeyId`, invoking `onUpdate(row, newEnvelope, index)` per rotated row.
 */
export async function reencryptBatch(
  keyRing,
  rows,
  {
    getEnvelope = row => row?.envelope,
    getAad = () => '',
    onUpdate,
  } = {},
) {
  if (!keyRing || typeof keyRing.decrypt !== 'function' || typeof keyRing.encrypt !== 'function') {
    throw new Error('KEY_RING_REQUIRED');
  }
  if (!Array.isArray(rows)) {
    throw new Error('INVALID_REENCRYPT_ROWS');
  }
  let rotated = 0;
  let unchanged = 0;
  let skipped = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const envelope = getEnvelope(row, i);
    if (!envelope || typeof envelope !== 'object' || !envelope.keyId || !envelope.ciphertext) {
      skipped += 1;
      continue;
    }
    if (envelope.keyId === keyRing.activeKeyId) {
      unchanged += 1;
      continue;
    }
    const aad = getAad(row, i) ?? '';
    const updatedEnvelope = reencryptEnvelope(keyRing, envelope, aad);
    if (typeof onUpdate === 'function') {
      await onUpdate(row, updatedEnvelope, i);
    }
    rotated += 1;
  }

  return {
    total: rows.length,
    rotated,
    unchanged,
    skipped,
  };
}

export function enforceTlsPolicy(url, { allowLoopbackHttp = true } = {}) {
  const parsed = new URL(url);
  if (parsed.protocol === 'https:') return true;
  if (allowLoopbackHttp && parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
    return true;
  }
  throw new Error('TLS required for non-loopback endpoints');
}
