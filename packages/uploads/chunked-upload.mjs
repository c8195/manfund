import { createHash, randomUUID } from 'node:crypto';
import { isDisabledFormat } from './media-processor.mjs';

export const MIN_CHUNK_SIZE = 1024;
export const MAX_CHUNK_SIZE = 4 * 1024 * 1024;
export const DEFAULT_CHUNK_SIZE = 262_144;
export const MAX_CHUNKS = 2048;
export const DEFAULT_QUOTA_BYTES = 10_485_760;

export const MAX_MEDIA_BYTES_BY_KIND = Object.freeze({
  image: 10_485_760,
  document: 10_485_760,
  video_preview: 8_388_608,
});

export const ALLOWED_MEDIA_KINDS = Object.freeze(['image', 'document', 'video_preview']);
export const ALLOWED_TARGET_SCOPES = Object.freeze(['media_library', 'feed', 'article', 'portfolio']);

export const ALLOWED_MIME_TYPES_BY_KIND = Object.freeze({
  image: Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
  document: Object.freeze([
    'application/pdf',
    'text/plain',
    'text/markdown',
    'text/csv',
    'application/json',
  ]),
  video_preview: Object.freeze(['video/mp4', 'video/quicktime', 'video/webm']),
});

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export function computeSha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function normalizeSha256(value) {
  if (value === undefined || value === null || value === '') return null;
  const normalized = String(value).trim().toLowerCase();
  return SHA256_HEX_RE.test(normalized) ? normalized : null;
}

export function expectedChunkByteSize({ totalBytes, chunkSize, chunkIndex, totalChunks }) {
  if (
    !Number.isSafeInteger(totalBytes) ||
    totalBytes <= 0 ||
    !Number.isInteger(chunkSize) ||
    chunkSize < MIN_CHUNK_SIZE ||
    chunkSize > MAX_CHUNK_SIZE ||
    !Number.isInteger(totalChunks) ||
    totalChunks < 1 ||
    totalChunks > MAX_CHUNKS ||
    !Number.isInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex >= totalChunks
  ) {
    return null;
  }
  if (chunkIndex === totalChunks - 1) {
    return totalBytes - chunkIndex * chunkSize;
  }
  return chunkSize;
}

export function validateUploadInit({
  filename,
  mimeType,
  totalBytes,
  expectedSha256 = null,
  chunkSize = DEFAULT_CHUNK_SIZE,
  mediaKind = 'image',
  altText = '',
  focalX = 0,
  focalY = 0,
  targetScope = 'media_library',
} = {}) {
  const cleanFilename = String(filename ?? '').trim();
  const cleanMime = String(mimeType ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (isDisabledFormat({ mimeType: cleanMime, filename: cleanFilename })) {
    return {
      ok: false,
      code: 'UNSUPPORTED_MEDIA_FORMAT_DISABLED',
      message: 'HEIC/HEIF/AVIF formats are disabled (ADR-020)',
    };
  }

  if (!cleanFilename || cleanFilename.length > 255) {
    return { ok: false, code: 'INVALID_FILENAME', message: 'Filename must be 1..255 characters' };
  }

  if (!ALLOWED_MEDIA_KINDS.includes(mediaKind)) {
    return { ok: false, code: 'INVALID_MEDIA_KIND', message: 'Unsupported media kind' };
  }

  const allowedMimes = ALLOWED_MIME_TYPES_BY_KIND[mediaKind];
  if (!allowedMimes.includes(cleanMime)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: `Unsupported MIME type ${cleanMime || '(empty)'} for ${mediaKind}`,
    };
  }

  const numBytes = Number(totalBytes);
  const maxAllowedBytes = MAX_MEDIA_BYTES_BY_KIND[mediaKind];
  if (!Number.isSafeInteger(numBytes) || numBytes <= 0 || numBytes > maxAllowedBytes) {
    return {
      ok: false,
      code: 'INVALID_TOTAL_BYTES',
      message: `Total bytes must be between 1 and ${maxAllowedBytes}`,
    };
  }

  const numChunkSize = Number(chunkSize);
  if (!Number.isInteger(numChunkSize) || numChunkSize < MIN_CHUNK_SIZE || numChunkSize > MAX_CHUNK_SIZE) {
    return {
      ok: false,
      code: 'INVALID_CHUNK_SIZE',
      message: `Chunk size must be between ${MIN_CHUNK_SIZE} and ${MAX_CHUNK_SIZE}`,
    };
  }

  const totalChunks = Math.ceil(numBytes / numChunkSize);
  if (totalChunks < 1 || totalChunks > MAX_CHUNKS) {
    return {
      ok: false,
      code: 'INVALID_CHUNK_SIZE',
      message: `Total chunk count must be between 1 and ${MAX_CHUNKS}`,
    };
  }

  let normalizedSha = null;
  if (expectedSha256 !== undefined && expectedSha256 !== null && expectedSha256 !== '') {
    normalizedSha = normalizeSha256(expectedSha256);
    if (!normalizedSha) {
      return {
        ok: false,
        code: 'INVALID_SHA256',
        message: 'expectedSha256 must be a 64-character lowercase hex digest',
      };
    }
  }

  const cleanAlt = String(altText ?? '');
  if (cleanAlt.length > 2000) {
    return { ok: false, code: 'INVALID_ALT_TEXT', message: 'ALT text must be <= 2000 characters' };
  }

  const fx = Number(focalX);
  const fy = Number(focalY);
  if (!Number.isFinite(fx) || fx < -1 || fx > 1 || !Number.isFinite(fy) || fy < -1 || fy > 1) {
    return { ok: false, code: 'INVALID_FOCAL_POINT', message: 'Focal coordinates must be in [-1, 1]' };
  }

  if (!ALLOWED_TARGET_SCOPES.includes(targetScope)) {
    return { ok: false, code: 'INVALID_TARGET_SCOPE', message: 'Unsupported target scope' };
  }

  return {
    ok: true,
    value: {
      filename: cleanFilename,
      mimeType: cleanMime,
      totalBytes: numBytes,
      expectedSha256: normalizedSha,
      chunkSize: numChunkSize,
      totalChunks,
      mediaKind,
      altText: cleanAlt,
      focalX: fx,
      focalY: fy,
      targetScope,
    },
  };
}

function makeCodeError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

export function createChunkedUploadStateMachine({
  maxQuotaBytes = DEFAULT_QUOTA_BYTES,
  clock = Date.now,
  sessionTtlMs = 3_600_000,
} = {}) {
  const sessions = new Map();
  const quotaByOwner = new Map();
  const mediaObjects = new Map();

  function requireOwnedSession(ownerId, sessionId) {
    const s = sessions.get(sessionId);
    if (!s || s.ownerId !== ownerId) {
      throw makeCodeError('SESSION_NOT_FOUND');
    }
    return s;
  }

  return {
    getQuotaUsed(ownerId) {
      return quotaByOwner.get(ownerId) ?? 0;
    },

    initSession({ ownerId, ...input }) {
      if (!ownerId) throw makeCodeError('UNAUTHORIZED');
      const validated = validateUploadInit(input);
      if (!validated.ok) {
        throw makeCodeError(validated.code, validated.message);
      }
      const v = validated.value;
      const used = quotaByOwner.get(ownerId) ?? 0;
      if (used + v.totalBytes > maxQuotaBytes) {
        throw makeCodeError('QUOTA_EXCEEDED');
      }

      const id = randomUUID();
      const now = clock();
      const session = {
        id,
        ownerId,
        ...v,
        receivedBytes: 0,
        status: 'OPEN',
        mediaId: null,
        expiresAt: now + sessionTtlMs,
        createdAt: now,
        chunks: new Map(),
      };
      sessions.set(id, session);
      return {
        sessionId: id,
        ownerId,
        filename: v.filename,
        mimeType: v.mimeType,
        mediaKind: v.mediaKind,
        totalBytes: v.totalBytes,
        chunkSize: v.chunkSize,
        totalChunks: v.totalChunks,
        expectedSha256: v.expectedSha256,
        receivedBytes: 0,
        status: 'OPEN',
        expiresAt: new Date(session.expiresAt).toISOString(),
      };
    },

    putChunk({ ownerId, sessionId, chunkIndex, chunkSha256, chunkBytes }) {
      const session = requireOwnedSession(ownerId, sessionId);
      if (session.status !== 'OPEN') throw makeCodeError('SESSION_NOT_OPEN');
      if (clock() >= session.expiresAt) throw makeCodeError('SESSION_EXPIRED');

      const expectedLen = expectedChunkByteSize({
        totalBytes: session.totalBytes,
        chunkSize: session.chunkSize,
        chunkIndex,
        totalChunks: session.totalChunks,
      });
      if (expectedLen === null) {
        throw makeCodeError('INVALID_CHUNK_INDEX');
      }

      const buf = Buffer.isBuffer(chunkBytes) ? chunkBytes : Buffer.from(chunkBytes ?? []);
      if (buf.length !== expectedLen) {
        throw makeCodeError('INVALID_CHUNK_BYTE_SIZE');
      }

      const normalizedSha = normalizeSha256(chunkSha256);
      const actualSha = computeSha256Hex(buf);
      if (!normalizedSha || actualSha !== normalizedSha) {
        throw makeCodeError('CHUNK_SHA256_MISMATCH');
      }

      const existing = session.chunks.get(chunkIndex);
      if (existing) {
        if (existing.chunkSha256 === actualSha) {
          return {
            ok: true,
            idempotent: true,
            sessionId: session.id,
            chunkIndex,
            receivedBytes: session.receivedBytes,
            totalBytes: session.totalBytes,
            uploadedCount: session.chunks.size,
            totalChunks: session.totalChunks,
          };
        }
        throw makeCodeError('CHUNK_CONFLICT');
      }

      session.chunks.set(chunkIndex, {
        chunkIndex,
        byteOffset: chunkIndex * session.chunkSize,
        byteSize: buf.length,
        chunkSha256: actualSha,
        chunkBytes: Buffer.from(buf),
      });

      let received = 0;
      for (const ch of session.chunks.values()) received += ch.byteSize;
      session.receivedBytes = received;

      return {
        ok: true,
        idempotent: false,
        sessionId: session.id,
        chunkIndex,
        receivedBytes: session.receivedBytes,
        totalBytes: session.totalBytes,
        uploadedCount: session.chunks.size,
        totalChunks: session.totalChunks,
      };
    },

    getSessionStatus({ ownerId, sessionId }) {
      const session = requireOwnedSession(ownerId, sessionId);
      const uploadedChunks = [];
      const missingChunkIndices = [];
      for (let idx = 0; idx < session.totalChunks; idx++) {
        const ch = session.chunks.get(idx);
        if (ch) {
          uploadedChunks.push({
            chunkIndex: ch.chunkIndex,
            byteSize: ch.byteSize,
            chunkSha256: ch.chunkSha256,
          });
        } else if (session.status === 'OPEN') {
          missingChunkIndices.push(idx);
        }
      }
      return {
        sessionId: session.id,
        status: session.status,
        filename: session.filename,
        mimeType: session.mimeType,
        mediaKind: session.mediaKind,
        totalBytes: session.totalBytes,
        receivedBytes: session.receivedBytes,
        chunkSize: session.chunkSize,
        totalChunks: session.totalChunks,
        uploadedChunks,
        missingChunkIndices,
        mediaId: session.mediaId,
      };
    },

    assembleSession({ ownerId, sessionId }) {
      const session = requireOwnedSession(ownerId, sessionId);
      if (session.status !== 'OPEN') throw makeCodeError('SESSION_NOT_OPEN');
      if (clock() >= session.expiresAt) throw makeCodeError('SESSION_EXPIRED');

      if (session.chunks.size !== session.totalChunks) {
        throw makeCodeError('INCOMPLETE_CHUNKS');
      }
      const ordered = [];
      let total = 0;
      for (let idx = 0; idx < session.totalChunks; idx++) {
        const ch = session.chunks.get(idx);
        if (!ch) throw makeCodeError('INCOMPLETE_CHUNKS');
        ordered.push(ch.chunkBytes);
        total += ch.byteSize;
      }
      if (total !== session.totalBytes) {
        throw makeCodeError('INCOMPLETE_CHUNKS');
      }

      const assembled = Buffer.concat(ordered);
      const actualSha = computeSha256Hex(assembled);
      if (session.expectedSha256 && actualSha !== session.expectedSha256) {
        throw makeCodeError('FILE_SHA256_MISMATCH');
      }

      const used = quotaByOwner.get(ownerId) ?? 0;
      if (used + session.totalBytes > maxQuotaBytes) {
        throw makeCodeError('QUOTA_EXCEEDED');
      }
      quotaByOwner.set(ownerId, used + session.totalBytes);

      const mediaId = randomUUID();
      mediaObjects.set(mediaId, {
        mediaId,
        ownerId,
        uploadSessionId: session.id,
        mediaKind: session.mediaKind,
        mimeType: session.mimeType,
        filename: session.filename,
        byteSize: session.totalBytes,
        originalSha256: actualSha,
        quarantineBytes: assembled,
        scanStatus: 'PENDING_SCAN',
        processingStatus: 'QUEUED',
      });

      session.chunks.clear();
      session.status = 'COMPLETED';
      session.mediaId = mediaId;

      return {
        ok: true,
        sessionId: session.id,
        mediaId,
        scanStatus: 'PENDING_SCAN',
        processingStatus: 'QUEUED',
        sha256: actualSha,
      };
    },

    abortSession({ ownerId, sessionId }) {
      const session = requireOwnedSession(ownerId, sessionId);
      if (session.status !== 'OPEN') throw makeCodeError('SESSION_NOT_OPEN');
      session.chunks.clear();
      session.status = 'ABORTED';
      return { ok: true, sessionId: session.id, status: 'ABORTED' };
    },

    getMediaObject(mediaId) {
      return mediaObjects.get(mediaId) ?? null;
    },
  };
}
