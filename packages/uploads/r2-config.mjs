/**
 * Cloudflare R2 S3-compatible configuration validator (MF-130).
 * Enforces separate private quarantine and derivatives buckets, region='auto',
 * and short upload presign lifetimes. Fails closed when partially configured.
 */
export function loadR2Config(env = {}) {
  const accountId = String(env.R2_ACCOUNT_ID ?? '').trim();
  const accessKeyId = String(env.R2_ACCESS_KEY_ID ?? '').trim();
  const secretAccessKey = String(env.R2_SECRET_ACCESS_KEY ?? '').trim();
  const quarantineBucket = String(env.R2_QUARANTINE_BUCKET ?? '').trim();
  const derivativesBucket = String(env.R2_DERIVATIVES_BUCKET ?? '').trim();

  if (!accountId && !accessKeyId && !secretAccessKey && !quarantineBucket && !derivativesBucket) {
    return { enabled: false };
  }
  if (!accountId || !accessKeyId || !secretAccessKey || !quarantineBucket || !derivativesBucket) {
    throw new Error('R2_CONFIG_INCOMPLETE');
  }
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(accountId)) {
    throw new Error('INVALID_R2_ACCOUNT_ID');
  }
  if (quarantineBucket === derivativesBucket) {
    throw new Error('SEPARATE_BUCKETS_REQUIRED');
  }

  const uploadTtlSeconds = Number(env.R2_UPLOAD_TTL_SECONDS ?? 300);
  const downloadTtlSeconds = Number(env.R2_DOWNLOAD_TTL_SECONDS ?? 900);
  if (!Number.isInteger(uploadTtlSeconds) || uploadTtlSeconds < 30 || uploadTtlSeconds > 300) {
    throw new Error('INVALID_UPLOAD_TTL');
  }
  if (!Number.isInteger(downloadTtlSeconds) || downloadTtlSeconds < 30 || downloadTtlSeconds > 3600) {
    throw new Error('INVALID_DOWNLOAD_TTL');
  }

  return {
    enabled: true,
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    accessKeyId,
    secretAccessKey,
    quarantineBucket,
    derivativesBucket,
    uploadTtlSeconds,
    downloadTtlSeconds,
  };
}
