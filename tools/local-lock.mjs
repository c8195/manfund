import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Archives a launcher lock only when its owner is gone and PostgreSQL is stopped.
 * An active owner or postmaster remains fail-closed.
 */
export function recoverStaleLauncherLock(root, { isProcessRunning = pid => {
  try { process.kill(pid, 0); return true; } catch { return false; }
} } = {}) {
  const lock = join(root, 'launcher.lock');
  const postmaster = join(root, 'data', 'postmaster.pid');
  if (!existsSync(lock)) return null;
  if (existsSync(postmaster)) throw new Error('Stop your saved local app launcher with Ctrl+C first. Its database is preserved.');
  const pid = Number(readFileSync(lock, 'utf8').trim());
  if (Number.isInteger(pid) && pid > 0 && isProcessRunning(pid)) {
    throw new Error('Stop your saved local app launcher with Ctrl+C first. Its database is preserved.');
  }
  const archive = `${lock}.stale-${new Date().toISOString().replace(/[-:.TZ]/g, '')}`;
  renameSync(lock, archive);
  return archive;
}
