import { createHash } from 'node:crypto';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';
import { processMediaBuffer } from './media-processor.mjs';

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

const QUARANTINE_DELETE_STATUSES = new Set([
  'CLEARED',
  'REJECTED_TYPE_MISMATCH',
  'REJECTED_UNSUPPORTED_FORMAT',
  'REJECTED_DECODE',
  'REJECTED_VIDEO_BOUNDS',
]);

async function withWorkerTx(poolOrClient, fn) {
  const isPool = typeof poolOrClient.connect === 'function';
  let client;
  let discard = false;
  try {
    client = isPool ? await poolOrClient.connect() : poolOrClient;
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
    }
    throw error;
  } finally {
    if (isPool && client) {
      client.release(discard);
    }
  }
}

export async function processNextRichMedia(poolOrClient, options = {}) {
  if (!poolOrClient) throw new Error('WORKER_POOL_REQUIRED');
  const objectStorage = options.objectStorage ?? null;

  let claimed = null;
  try {
    // Tx 1: Claim and commit immediately so PG locks are never held across ClamAV/sharp/S3 I/O.
    claimed = await withWorkerTx(poolOrClient, async (client) => {
      const guard = await client.query(
        `SELECT ${databaseIdentityGuardSql(process.env, { spaced: true })}
            AND session_user = 'mf_processor'
            AND row_security_active('mf_uploads.media_object'::regclass)
            AND row_security_active('mf_uploads.media_metadata'::regclass) AS ok`,
      );
      if (!guard.rows[0]?.ok) {
        throw new Error('UNSAFE_WORKER_POOL');
      }
      const claimRes = await client.query('SELECT mf_uploads.claim_next_rich_media() AS claimed');
      return claimRes.rows[0]?.claimed ?? null;
    });
  } catch (error) {
    if (error?.message === 'UNSAFE_WORKER_POOL') {
      throw error;
    }
    return {
      processed: false,
      status: 'PENDING_SCAN',
      retryable: true,
      mediaId: null,
      reason: error?.code ?? error?.message ?? 'CLAIM_FAILED',
    };
  }

  if (!claimed || !claimed.mediaId) {
    return { processed: false, status: 'IDLE' };
  }

  // Outside PG transaction: load quarantine object, scan, transcode, and upload derivatives.
  let result;
  let derivativeKey = null;
  let webpKey = null;
  let variantsMeta = [];
  const usingS3Derivatives = Boolean(objectStorage?.enabled);

  try {
    let quarantineBytes = null;
    if (claimed.storageBackend === 's3' && claimed.quarantineKey) {
      if (!objectStorage?.enabled) {
        const err = new Error('OBJECT_STORAGE_UNAVAILABLE');
        err.code = 'OBJECT_STORAGE_UNAVAILABLE';
        throw err;
      }
      quarantineBytes = await objectStorage.getObject({
        bucketKind: 'quarantine',
        key: claimed.quarantineKey,
      });
    } else {
      quarantineBytes = Buffer.from(String(claimed.quarantineBytesBase64 ?? ''), 'base64');
    }

    if (!quarantineBytes || !quarantineBytes.length || sha256Hex(quarantineBytes) !== claimed.originalSha256) {
      result = {
        scanStatus: 'INTEGRITY_MISMATCH',
        processingStatus: 'FAILED',
        derivativeBytes: null,
        derivativeSha256: null,
        webpBytes: null,
        webpSha256: null,
        variants: [],
        blurhash: null,
        dominantColor: null,
        width: null,
        height: null,
        aspectRatio: null,
        durationMs: null,
        videoCodec: null,
        audioCodec: null,
        frameRate: null,
        extractedText: '',
        extractionStatus: 'NONE',
        pageCount: null,
        processingError: 'SHA256_INTEGRITY_MISMATCH',
      };
    } else {
      result = await processMediaBuffer({
        bytes: quarantineBytes,
        mimeType: claimed.mimeType,
        mediaKind: claimed.mediaKind,
        filename: claimed.filename,
        scanner: options.scanner,
        clamdHost: options.clamdHost,
        clamdPort: options.clamdPort,
        clamdTimeoutMs: options.clamdTimeoutMs,
        allowInProcess: options.allowInProcess,
      });
    }

    if (result.scanStatus === 'PENDING_SCAN') {
      const err = new Error('SCANNER_UNAVAILABLE');
      err.code = 'SCANNER_UNAVAILABLE';
      throw err;
    }

    const isCleared = result.scanStatus === 'CLEARED';
    if (isCleared && usingS3Derivatives) {
      if (result.derivativeBytes) {
        derivativeKey = `derivatives/${claimed.mediaId}.png`;
        await objectStorage.putObject({
          bucketKind: 'derivatives',
          key: derivativeKey,
          body: result.derivativeBytes,
          contentType: 'image/png',
          sha256: result.derivativeSha256,
        });
      }
      if (result.webpBytes) {
        webpKey = `derivatives/${claimed.mediaId}.webp`;
        await objectStorage.putObject({
          bucketKind: 'derivatives',
          key: webpKey,
          body: result.webpBytes,
          contentType: 'image/webp',
          sha256: result.webpSha256,
        });
      }
      variantsMeta = [];
      for (const variant of result.variants ?? []) {
        const variantKey = `derivatives/${claimed.mediaId}-${variant.label}.webp`;
        await objectStorage.putObject({
          bucketKind: 'derivatives',
          key: variantKey,
          body: variant.bytes,
          contentType: variant.contentType || 'image/webp',
          sha256: variant.sha256,
        });
        variantsMeta.push({
          label: variant.label,
          width: variant.width,
          height: variant.height,
          contentType: variant.contentType || 'image/webp',
          sha256: variant.sha256,
          key: variantKey,
        });
      }
    } else if (isCleared) {
      variantsMeta = (result.variants ?? []).map((variant) => ({
        label: variant.label,
        width: variant.width,
        height: variant.height,
        contentType: variant.contentType || 'image/webp',
        sha256: variant.sha256,
      }));
    }

    if (
      claimed.storageBackend === 's3' &&
      claimed.quarantineKey &&
      objectStorage?.enabled &&
      QUARANTINE_DELETE_STATUSES.has(result.scanStatus)
    ) {
      await objectStorage.deleteObject({
        bucketKind: 'quarantine',
        key: claimed.quarantineKey,
      }).catch(() => {});
    }
  } catch (error) {
    // Transient failure (scanner unavailable or S3 unreachable): release claim in a short Tx 2a.
    try {
      await withWorkerTx(poolOrClient, async (client) => {
        await client.query('SELECT mf_uploads.release_rich_media_claim($1::uuid) AS released', [
          claimed.mediaId,
        ]);
      });
    } catch {
      // Stale claim recovery via requeueStaleRichMedia will handle if release fails.
    }
    return {
      processed: false,
      status: 'PENDING_SCAN',
      retryable: true,
      mediaId: claimed.mediaId,
      reason: error?.code ?? error?.message ?? 'SCAN_FAILED',
    };
  }

  // Tx 2b: Persist completion status, derivatives, and variants in a short PG transaction.
  const isCleared = result.scanStatus === 'CLEARED';
  try {
    await withWorkerTx(poolOrClient, async (client) => {
      await client.query(
        `SELECT mf_uploads.complete_rich_media(
           $1::uuid,
           $2::text,
           $3::text,
           $4::bytea,
           $5::text,
           $6::text,
           $7::text,
           $8::integer,
           $9::integer,
           $10::real,
           $11::integer,
           $12::text,
           $13::text,
           $14::real,
           $15::text,
           $16::text,
           $17::integer,
           $18::text
         ) AS ok`,
        [
          claimed.mediaId,
          result.scanStatus,
          result.processingStatus,
          isCleared && !usingS3Derivatives ? result.derivativeBytes : null,
          isCleared ? result.derivativeSha256 : null,
          isCleared ? result.blurhash : null,
          isCleared ? result.dominantColor : null,
          isCleared ? result.width : null,
          isCleared ? result.height : null,
          isCleared ? result.aspectRatio : null,
          isCleared ? result.durationMs : null,
          result.videoCodec ?? null,
          result.audioCodec ?? null,
          isCleared ? result.frameRate : null,
          result.extractedText ?? '',
          result.extractionStatus ?? 'NONE',
          result.pageCount ?? null,
          result.processingError ?? null,
        ],
      );

      await client.query(
        `SELECT mf_uploads.set_rich_media_variants(
           $1::uuid,
           $2::text,
           $3::text,
           $4::bytea,
           $5::text,
           $6::text,
           $7::jsonb
         ) AS ok`,
        [
          claimed.mediaId,
          usingS3Derivatives ? 's3' : 'pg',
          isCleared && usingS3Derivatives ? derivativeKey : null,
          isCleared && !usingS3Derivatives ? (result.webpBytes ?? null) : null,
          isCleared && usingS3Derivatives ? webpKey : null,
          isCleared ? (result.webpSha256 ?? null) : null,
          JSON.stringify(isCleared ? variantsMeta : []),
        ],
      );
    });

    return {
      processed: true,
      status: result.scanStatus,
      processingStatus: result.processingStatus,
      mediaId: claimed.mediaId,
      blurhash: isCleared ? result.blurhash : null,
      dominantColor: isCleared ? result.dominantColor : null,
      error: result.processingError ?? null,
    };
  } catch (error) {
    return {
      processed: false,
      status: 'PENDING_SCAN',
      retryable: true,
      mediaId: claimed.mediaId,
      reason: error?.code ?? error?.message ?? 'COMPLETE_FAILED',
    };
  }
}

export async function requeueStaleRichMedia(poolOrClient) {
  if (!poolOrClient) throw new Error('WORKER_POOL_REQUIRED');
  return withWorkerTx(poolOrClient, async (client) => {
    const guard = await client.query(
      `SELECT ${databaseIdentityGuardSql(process.env, { spaced: true })} AND session_user = 'mf_processor' AS ok`,
    );
    if (!guard.rows[0]?.ok) {
      throw new Error('UNSAFE_WORKER_POOL');
    }
    const res = await client.query('SELECT mf_uploads.requeue_stale_rich_media() AS count');
    return { requeuedCount: Number(res.rows[0]?.count ?? 0) };
  });
}
