import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

function matchesMagic(declaredType, bytes) {
  if (declaredType === 'image/png') return bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_MAGIC);
  return false;
}

/**
 * Quarantine upload pipeline with SHA-256 integrity, private bucket boundaries,
 * magic-byte + scanner checks, metadata stripping, and atomic quota reservations (MF-126, 130-132, 171).
 */
export function createUploadPipeline({ maxQuotaBytes = 10 * 1024 * 1024, processorVersion = 'sharp-0.35.6', clock = Date.now, reservationMs = 60000, maxConcurrent = 4 } = {}) {
  const objects = new Map();
  const reservations = new Map();
  const usedByOwner = new Map();
  const locks = new Map();

  function reconcile() {
    for (const [id, r] of reservations) {
      if (r.expiresAt <= clock()) {
        reservations.delete(id);
        usedByOwner.set(r.ownerId, usedByOwner.get(r.ownerId) - r.bytes);
      }
    }
  }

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
      if (!ownerId || !Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('INVALID_QUOTA_REQUEST');
      return withOwnerLock(ownerId, async () => {
        await Promise.resolve();
        reconcile();
        if ([...reservations.values()].filter(r => r.ownerId === ownerId).length >= maxConcurrent) return { status: 'BUSY' };
        const used = usedByOwner.get(ownerId) ?? 0;
        if (used + bytes > maxQuotaBytes) {
          return { status: 'QUOTA_EXCEEDED', used, maxQuotaBytes };
        }
        const reservationId = randomUUID();
        usedByOwner.set(ownerId, used + bytes);
        reservations.set(reservationId, { reservationId, ownerId, bytes, expiresAt: clock() + reservationMs });
        return { status: 'RESERVED', reservationId, used: used + bytes };
      });
    },

    releaseReservation({ reservationId }) {
      const r = reservations.get(reservationId);
      if (!r) return false;
      reservations.delete(reservationId);
      usedByOwner.set(r.ownerId, Math.max(0, (usedByOwner.get(r.ownerId) ?? 0) - r.bytes));
      return true;
    },

    upload({ ownerId, key, declaredType, bytes, projectId = null, reservationId, bucket = 'QUARANTINE' }) {
      if (!ownerId || bucket !== 'QUARANTINE' || !Buffer.isBuffer(bytes) || !bytes.length ||
          (projectId !== null && (typeof projectId !== 'string' || !projectId))) throw new Error('INVALID_UPLOAD');
      reconcile();
      if (reservationId) {
        const r = reservations.get(reservationId);
        if (!r || r.ownerId !== ownerId || r.bytes < bytes.length) throw new Error('INVALID_RESERVATION');
        this.releaseReservation({ reservationId });
      }
      const used = usedByOwner.get(ownerId) ?? 0;
      if (used + bytes.length > maxQuotaBytes) throw new Error('QUOTA_EXCEEDED');
      const buf = Buffer.from(bytes);
      usedByOwner.set(ownerId, used + buf.length);
      const objectId = randomUUID();
      const record = {
        objectId,
        ownerId,
        key: String(key),
        bucket,
        declaredType,
        rawBytes: buf,
        originalSha256: sha256(buf),
        uploadedAt: clock(), projectId, reviewer: null,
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
      if (!this.verifyIntegrity(objectId).valid) throw new Error('INTEGRITY_MISMATCH');
      if (!matchesMagic(obj.declaredType, obj.rawBytes)) {
        obj.status = 'REJECTED_TYPE_MISMATCH';
        obj.previewEligible = false;
        return { status: obj.status };
      }
      let verdict;
      try {
        verdict = scanner(Buffer.from(obj.rawBytes));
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
      const result = spawnSync(process.execPath, [fileURLToPath(new URL('./normalize-image.mjs', import.meta.url))],
        { input: obj.rawBytes, timeout: 5000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
      if (result.status !== 0 || !result.stdout.length) {
        this.deleteObject({ objectId, ownerId: obj.ownerId });
        return { status: 'REJECTED_DECODE' };
      }
      obj.derivativeBytes = result.stdout;
      obj.derivativeSha256 = sha256(result.stdout);
      obj.status = 'CLEARED';
      obj.previewEligible = true;
      return { status: obj.status, originalSha256: obj.originalSha256, derivativeSha256: obj.derivativeSha256 };
    },

    assignReviewer({ objectId, projectId, ownerId, viewerId }) {
      const obj = objects.get(objectId);
      if (!obj || obj.ownerId !== ownerId || !projectId || obj.projectId !== projectId || !viewerId) throw new Error('FORBIDDEN');
      obj.reviewer = viewerId;
    },

    deleteObject({ objectId, ownerId }) {
      const obj = objects.get(objectId);
      if (!obj || obj.ownerId !== ownerId) throw new Error('FORBIDDEN');
      usedByOwner.set(ownerId, usedByOwner.get(ownerId) - obj.rawBytes.length);
      objects.delete(objectId);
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

    getDerivative({ objectId, viewerId, projectId = null, authorized = false }) {
      if (authorized !== true || !viewerId) throw new Error('FORBIDDEN');
      const obj = objects.get(objectId);
      if (!obj) throw new Error('OBJECT_NOT_FOUND');
      if (projectId !== obj.projectId || (projectId ? obj.reviewer !== viewerId : obj.ownerId !== viewerId)) throw new Error('FORBIDDEN');
      if (!this.verifyIntegrity(objectId).valid || obj.status === 'INTEGRITY_MISMATCH') throw new Error('INTEGRITY_MISMATCH');
      if (obj.status !== 'CLEARED' || !obj.previewEligible) throw new Error('NOT_CLEARED');
      return {
        eligible: true, bytes: Buffer.from(obj.derivativeBytes),
        bucket: 'DERIVATIVES',
        derivativeSha256: obj.derivativeSha256,
        processorVersion: obj.processorVersion,
      };
    },
  };
}
