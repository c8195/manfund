import { createHash } from 'node:crypto';
import {
  ALLOWED_MEDIA_KINDS,
  MAX_CHUNK_SIZE,
  MAX_CHUNKS,
  normalizeSha256,
  validateUploadInit,
} from './chunked-upload.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

export const M7_MEDIA_ROUTES = new Set([
  'openapi.json',
  'list',
  'detail',
  'preview',
  'uploads/status',
  'uploads/init',
  'uploads/chunk',
  'uploads/assemble',
  'uploads/abort',
  'metadata/update',
  'delete',
]);

const OPTIONAL_AUTH_ROUTES = new Set([
  'detail',
  'preview',
]);

export class MediaValidationError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.name = 'MediaValidationError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function asUuid(val, field = 'ID') {
  if (typeof val !== 'string' || !UUID_RE.test(val.trim())) {
    throw new MediaValidationError(400, `INVALID_${field.toUpperCase()}`);
  }
  return val.trim().toLowerCase();
}

function parseStrictNonNegativeInt(val, errorCode = 'INVALID_INTEGER') {
  if (typeof val === 'number') {
    if (!Number.isSafeInteger(val) || val < 0) {
      throw new MediaValidationError(400, errorCode);
    }
    return val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new MediaValidationError(400, errorCode);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new MediaValidationError(400, errorCode);
    }
    return parsed;
  }
  throw new MediaValidationError(400, errorCode);
}

function parseStrictPositiveInt(val, errorCode = 'INVALID_INTEGER') {
  const parsed = parseStrictNonNegativeInt(val, errorCode);
  if (parsed < 1) {
    throw new MediaValidationError(400, errorCode);
  }
  return parsed;
}

function parseOptionalFiniteNumber(val, errorCode) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean' || (typeof val === 'string' && val.trim() === '') || typeof val === 'object') {
    throw new MediaValidationError(400, errorCode);
  }
  const num = Number(val);
  if (!Number.isFinite(num)) {
    throw new MediaValidationError(400, errorCode);
  }
  return num;
}

function decodeChunkBase64(raw) {
  if (typeof raw !== 'string') {
    throw new MediaValidationError(400, 'INVALID_CHUNK_SIZE');
  }
  const clean = raw.replace(/\s+/g, '');
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    throw new MediaValidationError(400, 'INVALID_CHUNK_SIZE');
  }
  const buf = Buffer.from(clean, 'base64');
  if (buf.length < 1 || buf.length > MAX_CHUNK_SIZE) {
    throw new MediaValidationError(400, 'INVALID_CHUNK_SIZE');
  }
  return buf;
}

function normalizeSearchParams(params) {
  if (params instanceof URLSearchParams) return params;
  if (params && typeof params === 'object') {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) sp.set(k, String(v));
    }
    return sp;
  }
  return new URLSearchParams();
}

function mapPgError(err) {
  if (err instanceof MediaValidationError) {
    return [err.status, { error: err.code, ...(err.extra || {}) }];
  }
  const rawMsg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';

  if (rawMsg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (rawMsg.includes('REGISTRATION_INCOMPLETE')) return [403, { error: 'REGISTRATION_INCOMPLETE' }];
  if (rawMsg.includes('QUOTA_EXCEEDED') || code === '53400') return [413, { error: 'QUOTA_EXCEEDED' }];
  if (rawMsg.includes('SESSION_EXPIRED')) return [409, { error: 'SESSION_EXPIRED' }];
  if (rawMsg.includes('SESSION_NOT_OPEN')) return [409, { error: 'SESSION_NOT_OPEN' }];
  if (rawMsg.includes('CHUNK_CONFLICT')) return [409, { error: 'CHUNK_CONFLICT' }];
  if (rawMsg === 'NOT_FOUND' || rawMsg.endsWith('_NOT_FOUND')) {
    return [404, { error: rawMsg }];
  }
  if (code === '42501' || rawMsg.includes('FORBIDDEN')) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'FORBIDDEN';
    return [403, { error: safe }];
  }
  if (code === '23505') {
    return [409, { error: 'CONFLICT' }];
  }
  if (
    code === '23514' ||
    code === '22023' ||
    code === '22P02' ||
    code === 'P0001' ||
    rawMsg.startsWith('INVALID_') ||
    rawMsg.startsWith('UNSUPPORTED_') ||
    rawMsg.startsWith('CHUNK_') ||
    rawMsg.startsWith('FILE_') ||
    rawMsg.startsWith('INCOMPLETE_') ||
    rawMsg.startsWith('MEDIA_')
  ) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'INVALID_REQUEST';
    return [400, { error: safe }];
  }
  if (code === '23503') return [400, { error: 'REFERENCE_NOT_FOUND' }];
  return [500, { error: 'MEDIA_ERROR' }];
}

export async function postgresMedia(
  pool,
  { route, method, body = {}, token, params = new URLSearchParams(), headers = {}, objectStorage = null } = {},
) {
  if (!M7_MEDIA_ROUTES.has(route) || route === 'openapi.json') {
    return [404, { error: 'NOT_FOUND' }];
  }
  if (!pool) {
    return [503, { error: 'MEDIA_UNAVAILABLE' }];
  }

  const normalizedMethod = (method || 'GET').toUpperCase();
  const searchParams = normalizeSearchParams(params);
  const isOptionalAuth = OPTIONAL_AUTH_ROUTES.has(route);

  if (!token && !isOptionalAuth) {
    return [401, { error: 'UNAUTHORIZED' }];
  }
  if (token && !/^[A-Za-z0-9_-]+$/.test(token)) {
    if (!isOptionalAuth) {
      return [401, { error: 'UNAUTHORIZED' }];
    }
  }

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '5s'");

    let actorId = null;
    if (token && /^[A-Za-z0-9_-]+$/.test(token)) {
      const bearerHash = digest(token);
      if (isOptionalAuth) {
        await client.query('SAVEPOINT optional_actor');
        try {
          await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
          const { rows: [actorRow] } = await client.query(
            'SELECT mf_engagements.require_active_actor($1) AS account_id',
            [bearerHash],
          );
          actorId = actorRow?.account_id ?? null;
          await client.query('RELEASE SAVEPOINT optional_actor');
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT optional_actor');
          await client.query('RELEASE SAVEPOINT optional_actor');
          actorId = null;
        }
      } else {
        await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
        const { rows: [actorRow] } = await client.query(
          'SELECT mf_engagements.require_active_actor($1) AS account_id',
          [bearerHash],
        );
        actorId = actorRow?.account_id ?? null;
        if (!actorId) throw new MediaValidationError(401, 'UNAUTHORIZED');
      }
    }

    await client.query(
      "SELECT pg_catalog.set_config('manfund.account_id', $1, true)",
      [actorId ?? ''],
    );

    const result = await dispatchMediaRoute(client, {
      actorId,
      route,
      method: normalizedMethod,
      body: body || {},
      params: searchParams,
      headers: headers || {},
      objectStorage: objectStorage || null,
    });

    await client.query('COMMIT');
    return result;
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
    }
    return mapPgError(err);
  } finally {
    client?.release(discard);
  }
}

async function dispatchMediaRoute(client, { actorId, route, method, body, params, headers = {}, objectStorage = null }) {
  // ── 1. List caller media ────────────────────────────────────────────────────
  if (route === 'list' && method === 'GET') {
    if (!actorId) throw new MediaValidationError(401, 'UNAUTHORIZED');

    const rawLimit = params.get('limit');
    const limit = rawLimit !== null ? parseStrictPositiveInt(rawLimit, 'INVALID_LIMIT') : 30;
    if (limit > 100) throw new MediaValidationError(400, 'INVALID_LIMIT');

    const rawCursor = params.get('cursor');
    let cursorTs = null;
    if (rawCursor !== null && rawCursor.trim() !== '') {
      const ms = Date.parse(rawCursor.trim());
      if (!Number.isFinite(ms)) {
        throw new MediaValidationError(400, 'INVALID_CURSOR');
      }
      cursorTs = /^\d{4}-\d{2}-\d{2}T/.test(rawCursor.trim()) ? rawCursor.trim() : new Date(ms).toISOString();
    }

    const rawKind = params.get('kind');
    let kind = null;
    if (rawKind !== null && rawKind.trim() !== '') {
      kind = rawKind.trim().toLowerCase();
      if (!ALLOWED_MEDIA_KINDS.includes(kind)) {
        throw new MediaValidationError(400, 'INVALID_MEDIA_KIND');
      }
    }

    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.list_my_media($1::integer, $2::timestamptz, $3::text) AS data',
      [limit, cursorTs, kind],
    );
    return [200, row?.data ?? { items: [], nextCursor: null }];
  }

  // ── 2. Media detail (owner or cleared public attachment) ────────────────────
  if (route === 'detail' && method === 'GET') {
    const mediaId = asUuid(params.get('mediaId'), 'media_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.get_media_detail($1::uuid) AS data',
      [mediaId],
    );
    if (!row?.data) {
      throw new MediaValidationError(404, 'MEDIA_NOT_FOUND');
    }
    return [200, { media: row.data }];
  }

  // ── 3. Cleared preview (quarantine boundary, WebP negotiation + PNG fallback) ─
  if (route === 'preview' && method === 'GET') {
    const mediaId = asUuid(params.get('mediaId'), 'media_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.get_cleared_media_preview($1::uuid) AS data',
      [mediaId],
    );
    const preview = row?.data ?? null;
    const hasDerivative = Boolean(
      preview && (
        preview.derivativeBase64 ||
        preview.webpBase64 ||
        (preview.storageBackend === 's3' && (preview.derivativeKey || preview.webpDerivativeKey))
      ),
    );
    if (!hasDerivative) {
      // Distinguish owner-visible quarantined/rejected media (403) from missing/pending/unauthorized (404)
      const { rows: [detailRow] } = await client.query(
        'SELECT mf_uploads.get_media_detail($1::uuid) AS data',
        [mediaId],
      );
      const scanStatus = detailRow?.data?.scanStatus;
      if (
        scanStatus === 'QUARANTINED_MALWARE' ||
        scanStatus === 'INTEGRITY_MISMATCH' ||
        (typeof scanStatus === 'string' && scanStatus.startsWith('REJECTED_'))
      ) {
        return [403, { error: 'MEDIA_QUARANTINED' }];
      }
      return [404, { error: 'MEDIA_NOT_FOUND' }];
    }

    const acceptHeader = String(headers?.accept ?? headers?.Accept ?? '').toLowerCase();
    const wantsWebp = /\bimage\/webp\b/.test(acceptHeader);

    if (wantsWebp) {
      let webpBuf = null;
      if (preview.webpBase64) {
        webpBuf = Buffer.from(preview.webpBase64, 'base64');
      } else if (preview.storageBackend === 's3' && preview.webpDerivativeKey && objectStorage?.enabled) {
        webpBuf = await objectStorage.getObject({
          bucketKind: 'derivatives',
          key: preview.webpDerivativeKey,
        });
      }
      if (Buffer.isBuffer(webpBuf) && webpBuf.length > 0) {
        return [
          200,
          webpBuf,
          {
            'content-type': 'image/webp',
            'cache-control': 'private, max-age=60',
            vary: 'Accept',
          },
        ];
      }
    }

    let pngBuf = null;
    if (preview.derivativeBase64) {
      pngBuf = Buffer.from(preview.derivativeBase64, 'base64');
    } else if (preview.storageBackend === 's3' && preview.derivativeKey && objectStorage?.enabled) {
      pngBuf = await objectStorage.getObject({
        bucketKind: 'derivatives',
        key: preview.derivativeKey,
      });
    }
    if (!Buffer.isBuffer(pngBuf) || pngBuf.length === 0) {
      return [404, { error: 'MEDIA_NOT_FOUND' }];
    }

    return [
      200,
      pngBuf,
      {
        'content-type': 'image/png',
        'cache-control': 'private, max-age=60',
        vary: 'Accept',
      },
    ];
  }

  // ── 4. Upload session status (owner-only) ───────────────────────────────────
  if (route === 'uploads/status' && method === 'GET') {
    if (!actorId) throw new MediaValidationError(401, 'UNAUTHORIZED');
    const sessionId = asUuid(params.get('sessionId'), 'session_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.get_upload_session_status($1::uuid) AS data',
      [sessionId],
    );
    return [200, row.data];
  }

  // ── 5. Initialize upload session ────────────────────────────────────────────
  if (route === 'uploads/init' && method === 'POST') {
    if (!actorId) throw new MediaValidationError(401, 'UNAUTHORIZED');

    if (
      body.totalBytes === undefined ||
      body.totalBytes === null ||
      typeof body.totalBytes === 'boolean' ||
      (typeof body.totalBytes === 'string' && body.totalBytes.trim() === '')
    ) {
      throw new MediaValidationError(400, 'INVALID_TOTAL_BYTES');
    }
    if (
      body.chunkSize !== undefined &&
      body.chunkSize !== null &&
      (typeof body.chunkSize === 'boolean' || (typeof body.chunkSize === 'string' && body.chunkSize.trim() === ''))
    ) {
      throw new MediaValidationError(400, 'INVALID_CHUNK_SIZE');
    }
    if (body.focalX !== undefined && body.focalX !== null) {
      parseOptionalFiniteNumber(body.focalX, 'INVALID_FOCAL_POINT');
    }
    if (body.focalY !== undefined && body.focalY !== null) {
      parseOptionalFiniteNumber(body.focalY, 'INVALID_FOCAL_POINT');
    }

    const validated = validateUploadInit({
      filename: body.filename,
      mimeType: body.mimeType,
      totalBytes: body.totalBytes,
      expectedSha256: body.expectedSha256 ?? undefined,
      chunkSize: body.chunkSize ?? undefined,
      mediaKind: body.mediaKind ?? undefined,
      altText: body.altText ?? undefined,
      focalX: body.focalX ?? undefined,
      focalY: body.focalY ?? undefined,
      targetScope: body.targetScope ?? undefined,
    });
    if (!validated.ok) {
      throw new MediaValidationError(400, validated.code);
    }

    const v = validated.value;
    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.init_upload_session($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS data',
      [
        v.filename,
        v.mimeType,
        v.totalBytes,
        v.expectedSha256,
        v.chunkSize,
        v.mediaKind,
        v.altText,
        v.focalX,
        v.focalY,
        v.targetScope,
      ],
    );
    return [201, row.data];
  }

  // ── 6. Upload chunk (JSON base64 or binary application/octet-stream) ────────
  if (route === 'uploads/chunk' && method === 'POST') {
    if (!actorId) throw new MediaValidationError(401, 'UNAUTHORIZED');

    const sessionId = asUuid(body.sessionId ?? params.get('sessionId'), 'session_id');
    const rawChunkIndex = body.chunkIndex !== undefined ? body.chunkIndex : params.get('chunkIndex');
    const chunkIndex = parseStrictNonNegativeInt(rawChunkIndex, 'INVALID_CHUNK_INDEX');
    if (chunkIndex >= MAX_CHUNKS) {
      throw new MediaValidationError(400, 'INVALID_CHUNK_INDEX');
    }

    const rawSha = body.chunkSha256 !== undefined ? body.chunkSha256 : params.get('chunkSha256');
    const chunkSha256 = normalizeSha256(rawSha);
    if (!chunkSha256) {
      throw new MediaValidationError(400, 'CHUNK_SHA256_MISMATCH');
    }

    let chunkBytes;
    if (Buffer.isBuffer(body.chunkBytes)) {
      chunkBytes = body.chunkBytes;
      if (chunkBytes.length < 1 || chunkBytes.length > MAX_CHUNK_SIZE) {
        throw new MediaValidationError(400, 'INVALID_CHUNK_SIZE');
      }
    } else if (body.chunkBytes instanceof Uint8Array) {
      chunkBytes = Buffer.from(body.chunkBytes);
      if (chunkBytes.length < 1 || chunkBytes.length > MAX_CHUNK_SIZE) {
        throw new MediaValidationError(400, 'INVALID_CHUNK_SIZE');
      }
    } else {
      chunkBytes = decodeChunkBase64(body.chunkBase64);
    }

    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.put_upload_chunk($1::uuid, $2::integer, $3::text, $4::bytea) AS data',
      [sessionId, chunkIndex, chunkSha256, chunkBytes],
    );
    return [200, row.data];
  }

  // ── 7. Assemble upload session ──────────────────────────────────────────────
  if (route === 'uploads/assemble' && method === 'POST') {
    if (!actorId) throw new MediaValidationError(401, 'UNAUTHORIZED');
    const sessionId = asUuid(body.sessionId, 'session_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.assemble_upload_session($1::uuid) AS data',
      [sessionId],
    );
    return [200, row.data];
  }

  // ── 8. Abort upload session ─────────────────────────────────────────────────
  if (route === 'uploads/abort' && method === 'POST') {
    if (!actorId) throw new MediaValidationError(401, 'UNAUTHORIZED');
    const sessionId = asUuid(body.sessionId, 'session_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.abort_upload_session($1::uuid) AS data',
      [sessionId],
    );
    return [200, row.data];
  }

  // ── 9. Update media ALT text and focal point ────────────────────────────────
  if (route === 'metadata/update' && method === 'POST') {
    if (!actorId) throw new MediaValidationError(401, 'UNAUTHORIZED');
    const mediaId = asUuid(body.mediaId, 'media_id');

    let altText = null;
    if (body.altText !== undefined && body.altText !== null) {
      if (typeof body.altText !== 'string' || body.altText.length > 2000) {
        throw new MediaValidationError(400, 'INVALID_ALT_TEXT');
      }
      altText = body.altText;
    }

    const focalX = parseOptionalFiniteNumber(body.focalX, 'INVALID_FOCAL_POINT');
    if (focalX !== null && (focalX < -1 || focalX > 1)) {
      throw new MediaValidationError(400, 'INVALID_FOCAL_POINT');
    }
    const focalY = parseOptionalFiniteNumber(body.focalY, 'INVALID_FOCAL_POINT');
    if (focalY !== null && (focalY < -1 || focalY > 1)) {
      throw new MediaValidationError(400, 'INVALID_FOCAL_POINT');
    }

    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.update_media_metadata($1::uuid, $2::text, $3::real, $4::real) AS data',
      [mediaId, altText, focalX, focalY],
    );
    return [200, { media: row.data }];
  }

  // ── 10. Delete owned media ──────────────────────────────────────────────────
  if (route === 'delete' && method === 'POST') {
    if (!actorId) throw new MediaValidationError(401, 'UNAUTHORIZED');
    const mediaId = asUuid(body.mediaId, 'media_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_uploads.delete_my_media($1::uuid) AS deleted',
      [mediaId],
    );
    if (!row?.deleted) {
      throw new MediaValidationError(404, 'MEDIA_NOT_FOUND');
    }
    return [200, { deleted: true, mediaId }];
  }

  throw new MediaValidationError(404, 'NOT_FOUND');
}
