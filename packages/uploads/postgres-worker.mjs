import { createHash } from 'node:crypto';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanWithConfiguredClamd } from './clamd-client.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const scannerImage = 'clamav/clamav@sha256:46eb6eaa5c37f92e472b9347090a5bb09f6d2ed57a0fce36af0843ddea98eddd';
function runIsolated(command, args, input, timeout, maxBytes) {
  return new Promise(resolve => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe','pipe','ignore'] });
    const chunks = [];
    let size = 0;
    let failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, timeout);
    child.on('error', () => { clearTimeout(timer); resolve({ status: -1, stdout: Buffer.alloc(0) }); });
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) { failed = true; child.kill(); } else chunks.push(chunk);
    });
    child.stdin.on('error', () => {});
    child.on('close', status => { clearTimeout(timer); resolve({ status: failed ? -1 : status, stdout: Buffer.concat(chunks) }); });
    child.stdin.end(input);
  });
}

// Legacy local-only Docker CLI helper. NEVER used as default and unsupported in
// deployment images (do NOT mount /var/run/docker.sock into the worker container).
export async function scanWithLocalClamAV(bytes) {
  const result = await runIsolated('docker', ['run', '--rm', '--pull=never', '--network', 'none',
    '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,size=32m', '-i', '--entrypoint', 'clamscan', scannerImage, '--no-summary', '-'],
  bytes, 45000, 16384);
  return classifyClamAVResult(result);
}

// Default upload scanner: uses the isolated TCP clamd service (zINSTREAM) and fails closed.
export async function scanWithClamdService(bytes, options) {
  return scanWithConfiguredClamd(bytes, options);
}

export function classifyClamAVResult(result) {
  // Docker can also exit 1 when its daemon is unavailable. Only a ClamAV
  // detection line establishes an infected result.
  if (result.status === 0) return 'CLEAN';
  if (result.status === 1 && /(?:^|\n)[^\n]*: .+ FOUND\r?(?:\n|$)/.test(result.stdout.toString())) return 'INFECTED';
  return 'UNAVAILABLE';
}

export async function processNextUpload(pool, scanner = scanWithClamdService) {
  if (!pool) throw new Error('WORKER_POOL_REQUIRED');

  // Tx 1: Claim candidate row and release PG transaction/connection before running ClamAV/sharp.
  let row;
  const claimClient = await pool.connect();
  let discardClaim = false;
  try {
    await claimClient.query('BEGIN');
    const guard = await claimClient.query(`SELECT ${databaseIdentityGuardSql()}
      AND current_user='mf_processor' AND row_security_active('mf_uploads.media_object'::regclass)
      AND row_security_active('mf_profile.portfolio_item'::regclass) AS ok`);
    if (!guard.rows[0]?.ok) throw new Error('UNSAFE_WORKER_POOL');
    row = (await claimClient.query(`SELECT * FROM mf_uploads.media_object
      WHERE scan_status='PENDING_SCAN' AND private_bytes IS NOT NULL
      ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
    await claimClient.query('COMMIT');
  } catch (error) {
    try {
      await claimClient.query('ROLLBACK');
    } catch {
      discardClaim = true;
    }
    const reason = error?.code ?? error?.message ?? 'SCAN_FAILED';
    return {
      status: 'PENDING_SCAN',
      retryable: reason !== 'UNSAFE_WORKER_POOL',
      reason,
    };
  } finally {
    claimClient.release(discardClaim);
  }

  if (!row) {
    return { status: 'IDLE' };
  }

  // Outside PG transaction: verify integrity, invoke scanner, and decode image.
  let status = 'INTEGRITY_MISMATCH';
  let derivative = null;
  if (sha(row.private_bytes) === row.original_sha256) {
    let rawVerdict;
    try {
      rawVerdict = await scanner(Buffer.from(row.private_bytes));
    } catch (error) {
      return {
        status: 'PENDING_SCAN',
        retryable: true,
        objectId: row.id,
        reason: error?.code ?? 'SCANNER_UNAVAILABLE',
      };
    }
    const verdict = typeof rawVerdict === 'object' && rawVerdict !== null
      ? rawVerdict.verdict
      : rawVerdict;
    const verdictReason = typeof rawVerdict === 'object' && rawVerdict !== null
      ? rawVerdict.reason
      : undefined;
    if (verdict !== 'CLEAN' && verdict !== 'INFECTED') {
      return {
        status: 'PENDING_SCAN',
        retryable: true,
        objectId: row.id,
        reason: verdictReason || 'SCANNER_UNAVAILABLE',
      };
    }
    status = verdict === 'INFECTED' ? 'QUARANTINED_MALWARE' : 'REJECTED_TYPE_MISMATCH';
    if (verdict === 'CLEAN') {
      const decoded = await runIsolated(
        process.execPath,
        [fileURLToPath(new URL('./normalize-image.mjs', import.meta.url))],
        row.private_bytes,
        5000,
        16777216,
      );
      if (decoded.status === 0 && decoded.stdout.length) {
        derivative = decoded.stdout;
        status = 'CLEARED';
      }
    }
  }

  // Tx 2: Persist final verdict/derivative in a short PG transaction.
  const commitClient = await pool.connect();
  let discardCommit = false;
  try {
    await commitClient.query('BEGIN');
    const updated = await commitClient.query(
      `UPDATE mf_uploads.media_object SET scan_status=$2,derivative_bytes=$3,
       derivative_sha256=$4,metadata_stripped=$5 WHERE id=$1 AND scan_status='PENDING_SCAN'`,
      [row.id, status, derivative, derivative ? sha(derivative) : null, Boolean(derivative)],
    );
    if (updated?.rowCount === 0) {
      await commitClient.query('COMMIT');
      return { status: 'SKIPPED', objectId: row.id, reason: 'ALREADY_PROCESSED' };
    }
    await commitClient.query(
      `UPDATE mf_profile.portfolio_item SET scan_status=$2,
       preview_allowed=($2='CLEAN' AND rights_declared) WHERE id=$1`,
      [row.portfolio_id, derivative ? 'CLEAN' : 'FLAGGED'],
    );
    await commitClient.query('COMMIT');
    return { status, objectId: row.id };
  } catch (error) {
    try {
      await commitClient.query('ROLLBACK');
    } catch {
      discardCommit = true;
    }
    return {
      status: 'PENDING_SCAN',
      retryable: true,
      objectId: row.id,
      reason: error?.code ?? 'SCAN_FAILED',
    };
  } finally {
    commitClient.release(discardCommit);
  }
}
