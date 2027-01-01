import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const RTO_SLA_MS = 24 * 60 * 60 * 1000;
export const RPO_SLA_SECONDS = 24 * 60 * 60;

export function buildBackupManifest({
  backupId,
  buffer,
  createdAt = new Date().toISOString(),
  database = 'manfund',
  schemaVersion = 62,
}) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  const sha256Hex = createHash('sha256').update(bytes).digest('hex');
  return {
    backupId: String(backupId || `backup-${Date.now()}`),
    database,
    schemaVersion,
    bytesSize: bytes.byteLength,
    sha256Hex,
    createdAt,
  };
}

export function evaluateBackupSla({
  manifest,
  actualBytes,
  rtoMs,
  nowMs = Date.now(),
  tombstonesApplied = 0,
}) {
  if (!manifest || typeof manifest !== 'object') {
    return { ok: false, reason: 'INVALID_MANIFEST', slaRtoMet: false, slaRpoMet: false };
  }
  const bytes = Buffer.isBuffer(actualBytes) ? actualBytes : Buffer.from(actualBytes || '');
  const actualSha = createHash('sha256').update(bytes).digest('hex');
  const digestMatches = actualSha === String(manifest.sha256Hex || '').toLowerCase();
  const sizeMatches = bytes.byteLength === Number(manifest.bytesSize);
  const createdMs = Date.parse(String(manifest.createdAt || ''));
  const rpoSeconds = Number.isFinite(createdMs) ? Math.max(0, Math.floor((nowMs - createdMs) / 1000)) : Number.POSITIVE_INFINITY;
  const safeRtoMs = Number.isFinite(Number(rtoMs)) ? Math.max(0, Math.round(Number(rtoMs))) : Number.POSITIVE_INFINITY;
  const slaRtoMet = safeRtoMs <= RTO_SLA_MS;
  const slaRpoMet = rpoSeconds <= RPO_SLA_SECONDS;
  const ok = digestMatches && sizeMatches && slaRtoMet && slaRpoMet;
  return {
    ok,
    digestMatches,
    sizeMatches,
    actualSha256: actualSha,
    rtoMs: safeRtoMs,
    rpoSeconds,
    slaRtoMet,
    slaRpoMet,
    tombstonesApplied: Math.max(0, Number(tombstonesApplied) || 0),
    reason: !digestMatches
      ? 'DIGEST_MISMATCH'
      : !sizeMatches
        ? 'SIZE_MISMATCH'
        : !slaRtoMet
          ? 'RTO_SLA_EXCEEDED'
          : !slaRpoMet
            ? 'RPO_SLA_EXCEEDED'
            : 'OK',
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const manifestPath = process.argv[2];
  const dumpPath = process.argv[3];
  if (!manifestPath || !dumpPath) {
    console.log(JSON.stringify({ ok: true, mode: 'dry-run', note: 'Usage: node tools/backup-verify.mjs <manifest.json> <dump-file>' }));
    process.exit(0);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const info = statSync(dumpPath);
  if (!info.isFile()) {
    console.error('Dump path is not a regular file');
    process.exit(1);
  }
  const t0 = Date.now();
  const actualBytes = readFileSync(dumpPath);
  const result = evaluateBackupSla({ manifest, actualBytes, rtoMs: Date.now() - t0 });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
