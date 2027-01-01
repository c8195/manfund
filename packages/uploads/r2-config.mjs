/**
 * S3-compatible (Cloudflare R2 & local floci) storage configuration validator (MF-130).
 * Enforces separate private quarantine and derivatives buckets, HTTPS in live mode,
 * and short upload presign lifetimes. Fails closed when partially configured.
 */
function parseOptionalBool(raw, defaultValue) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return defaultValue;
  }
  const norm = String(raw).trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'no') return false;
  throw new Error('INVALID_FORCE_PATH_STYLE');
}

function isLocalLoopbackHttpHost(hostname) {
  const host = String(hostname ?? '').toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === 'floci' || host === '[::1]' || host === '::1';
}

export function loadR2Config(env = {}) {
  const customEndpointRaw = String(env.S3_ENDPOINT ?? env.FLOCI_ENDPOINT ?? env.R2_ENDPOINT ?? '').trim();
  const accountId = String(env.R2_ACCOUNT_ID ?? '').trim();
  const accessKeyId = String(env.S3_ACCESS_KEY_ID ?? env.R2_ACCESS_KEY_ID ?? '').trim();
  const secretAccessKey = String(env.S3_SECRET_ACCESS_KEY ?? env.R2_SECRET_ACCESS_KEY ?? '').trim();
  const quarantineBucket = String(env.S3_QUARANTINE_BUCKET ?? env.R2_QUARANTINE_BUCKET ?? '').trim();
  const derivativesBucket = String(env.S3_DERIVATIVES_BUCKET ?? env.R2_DERIVATIVES_BUCKET ?? '').trim();

  if (
    !customEndpointRaw &&
    !accountId &&
    !accessKeyId &&
    !secretAccessKey &&
    !quarantineBucket &&
    !derivativesBucket
  ) {
    return { enabled: false, mode: 'pg-fallback' };
  }

  if (customEndpointRaw) {
    if (!accessKeyId || !secretAccessKey || !quarantineBucket || !derivativesBucket) {
      throw new Error('R2_CONFIG_INCOMPLETE');
    }
  } else {
    if (!accountId || !accessKeyId || !secretAccessKey || !quarantineBucket || !derivativesBucket) {
      throw new Error('R2_CONFIG_INCOMPLETE');
    }
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(accountId)) {
      throw new Error('INVALID_R2_ACCOUNT_ID');
    }
  }

  if (quarantineBucket === derivativesBucket) {
    throw new Error('SEPARATE_BUCKETS_REQUIRED');
  }

  const uploadTtlSeconds = Number(env.S3_UPLOAD_TTL_SECONDS ?? env.R2_UPLOAD_TTL_SECONDS ?? 300);
  const downloadTtlSeconds = Number(env.S3_DOWNLOAD_TTL_SECONDS ?? env.R2_DOWNLOAD_TTL_SECONDS ?? 900);
  if (!Number.isInteger(uploadTtlSeconds) || uploadTtlSeconds < 30 || uploadTtlSeconds > 300) {
    throw new Error('INVALID_UPLOAD_TTL');
  }
  if (!Number.isInteger(downloadTtlSeconds) || downloadTtlSeconds < 30 || downloadTtlSeconds > 3600) {
    throw new Error('INVALID_DOWNLOAD_TTL');
  }

  let endpoint;
  let region;
  let forcePathStyle;
  let mode;

  if (customEndpointRaw) {
    let parsed;
    try {
      parsed = new URL(customEndpointRaw);
    } catch {
      throw new Error('INVALID_STORAGE_ENDPOINT');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('INVALID_STORAGE_ENDPOINT');
    }
    const isLive = String(env.MANFUND_ENV ?? '').trim() === 'live';
    if (parsed.protocol !== 'https:') {
      if (isLive || !isLocalLoopbackHttpHost(parsed.hostname)) {
        throw new Error('INSECURE_STORAGE_ENDPOINT');
      }
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    endpoint = `${parsed.origin}${cleanPath}`;
    const customRegion = String(env.S3_REGION ?? '').trim();
    region = customRegion || 'us-east-1';
    forcePathStyle = parseOptionalBool(env.S3_FORCE_PATH_STYLE, true);
    mode = 's3';
  } else {
    endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
    const customRegion = String(env.S3_REGION ?? '').trim();
    region = customRegion || 'auto';
    forcePathStyle = parseOptionalBool(env.S3_FORCE_PATH_STYLE, false);
    mode = 'r2';
  }

  return {
    enabled: true,
    mode,
    region,
    endpoint,
    forcePathStyle,
    accessKeyId,
    secretAccessKey,
    quarantineBucket,
    derivativesBucket,
    uploadTtlSeconds,
    downloadTtlSeconds,
  };
}
