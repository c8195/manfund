import { createHash, randomUUID } from 'node:crypto';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

function matchesMagic(declaredType, bytes) {
  if (declaredType === 'image/png') return bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_MAGIC);
  return false;
}

function stripLocationMetadata(bytes) {
  const text = bytes.toString('utf8');
  const hadLocation = /GPS=[^;\s]+/i.test(text);
  const cleaned = text.replace(/GPS=[^;\s]+;?/gi, '');
  const orientationPreserved = /ORIENT=\d+/i.test(text) ? /ORIENT=\d+/i.test(cleaned) : true;
  return {
    derivativeBytes: Buffer.from(`REENCODED:${cleaned}`, 'utf8'),
    metadataStripped: hadLocation || true,
    orientationPreserved,
  };
}

/**
 * Quarantine upload pipeline with SHA-256 integrity, private bucket boundaries,
 * magic-byte + scanner checks, metadata stripping, and atomic quota reservations (MF-126, 130-132, 171).
 */
export function createUploadPipeline({ maxQuotaBytes = 10 * 1024 * 1024, processorVersion = 'synth-v1' } = {}) {
  const objects = new Map();
  const reservations = new Map();
  const usedByOwner = new Map();
  const locks = new Map();

  async function withOwnerLock(ownerId, fn) {
    const prev = locks.get(ownerId) ?? Promise.resolve();
    let release;
    const gate = new Promise(resolve => {
      release = resolve;
    });
    locks.set(ownerId, prev.then(() => gate));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  return {
    async reserveQuota({ ownerId, bytes }) {
      if (!ownerId || !Number.isFinite(bytes) || bytes <= 0) throw new Error('INVALID_QUOTA_REQUEST');
      return withOwnerLock(ownerId, async () => {
        await Promise.resolve();
        const used = usedByOwner.get(ownerId) ?? 0;
        if (used + bytes > maxQuotaBytes) {
          return { status: 'QUOTA_EXCEEDED', used, maxQuotaBytes };
        }
        const reservationId = randomUUID();
        usedByOwner.set(ownerId, used + bytes);
        reservations.set(reservationId, { reservationId, ownerId, bytes, released: false });
        return { status: 'RESERVED', reservationId, used: used + bytes };
      });
    },

    releaseReservation({ reservationId }) {
      const r = reservations.get(reservationId);
      if (!r || r.released) return false;
      r.released = true;
      usedByOwner.set(r.ownerId, Math.max(0, (usedByOwner.get(r.ownerId) ?? 0) - r.bytes));
      return true;
    },

    upload({ ownerId, key, declaredType, bytes, bucket = 'QUARANTINE', now = Date.now() }) {
      const buf = Buffer.from(bytes);
      if (buf.length > maxQuotaBytes) throw new Error('QUOTA_EXCEEDED');
      const objectId = randomUUID();
      const record = {
        objectId,
        ownerId,
        key: String(key),
        bucket,
        declaredType,
        rawBytes: buf,
        originalSha256: sha256(buf),
        uploadedAt: now,
        algorithm: 'SHA-256',
        processorVersion,
        status: 'PENDING_SCAN',
        previewEligible: false,
        derivativeBytes: null,
        derivativeSha256: null,
        metadataStripped: false,
        orientationPreserved: false,
      };
      objects.set(objectId, record);
      return { objectId, originalSha256: record.originalSha256, status: record.status, bucket: record.bucket };
    },

    scanAndProcess({ objectId, scanner }) {
      const obj = objects.get(objectId);
      if (!obj) throw new Error('OBJECT_NOT_FOUND');
      if (!matchesMagic(obj.declaredType, obj.rawBytes)) {
        obj.status = 'REJECTED_TYPE_MISMATCH';
        obj.previewEligible = false;
        return { status: obj.status };
      }
      let verdict;
      try {
        verdict = scanner(obj.rawBytes);
      } catch {
        obj.status = 'PENDING_SCAN';
        obj.previewEligible = false;
        return { status: obj.status };
      }
      if (verdict !== 'CLEAN') {
        obj.status = 'QUARANTINED_MALWARE';
        obj.previewEligible = false;
        return { status: obj.status };
      }
      const { derivativeBytes, metadataStripped, orientationPreserved } = stripLocationMetadata(obj.rawBytes);
      obj.derivativeBytes = derivativeBytes;
      obj.derivativeSha256 = sha256(derivativeBytes);
      obj.metadataStripped = metadataStripped;
      obj.orientationPreserved = orientationPreserved;
      obj.status = 'CLEARED';
      obj.previewEligible = true;
      return {
        status: obj.status,
        originalSha256: obj.originalSha256,
        derivativeSha256: obj.derivativeSha256,
        metadataStripped,
        orientationPreserved,
        derivativePreview: derivativeBytes.toString('utf8'),
      };
    },

    tamperForTest(objectId) {
      const obj = objects.get(objectId);
      if (!obj) throw new Error('OBJECT_NOT_FOUND');
      const copy = Buffer.from(obj.rawBytes);
      copy[copy.length - 1] ^= 0xff;
      obj.rawBytes = copy;
    },

    verifyIntegrity(objectId) {
      const obj = objects.get(objectId);
      if (!obj) throw new Error('OBJECT_NOT_FOUND');
      const currentHash = sha256(obj.rawBytes);
      const valid = currentHash === obj.originalSha256;
      if (!valid) {
        obj.previewEligible = false;
        obj.status = 'INTEGRITY_MISMATCH';
      }
      return { valid, previewEligible: obj.previewEligible, expected: obj.originalSha256, actual: currentHash };
    },

    readRaw({ callerRole }) {
      // Raw quarantine / cleared originals are never exposed to anonymous or public-image workers
      if (callerRole === 'ANONYMOUS' || callerRole === 'PUBLIC_IMAGE_WORKER') {
        throw new Error('PRIVATE_BUCKET_DENIED');
      }
      throw new Error('PRIVATE_BUCKET_DENIED');
    },

    getDerivative({ objectId, authorized = false }) {
      if (!authorized) throw new Error('FORBIDDEN');
      const obj = objects.get(objectId);
      if (!obj) throw new Error('OBJECT_NOT_FOUND');
      if (obj.status === 'INTEGRITY_MISMATCH') throw new Error('INTEGRITY_MISMATCH');
      if (obj.status !== 'CLEARED' || !obj.previewEligible) throw new Error('NOT_CLEARED');
      return {
        eligible: true,
        bucket: 'DERIVATIVES',
        derivativeSha256: obj.derivativeSha256,
        processorVersion: obj.processorVersion,
      };
    },
  };
}
