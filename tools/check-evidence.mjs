import { execFileSync } from 'node:child_process';

/**
 * Validates that review/CI evidence matches the exact current Git revision
 * and that no code files changed after the recorded passing run (MF-179).
 */
export function evaluateEvidenceFreshness(evidence, current) {
  const reasons = [];
  if (!evidence?.revision) reasons.push('Evidence missing revision');
  if (!evidence?.reviewOwner) reasons.push('Evidence missing reviewOwner');
  if (!evidence?.ticket) reasons.push('Evidence missing ticket');
  if (!evidence?.fallback) reasons.push('Evidence missing fallback');
  if (!Array.isArray(evidence?.checks) || !evidence.checks.length) reasons.push('Evidence missing checks');
  if (evidence?.revision && evidence.revision !== current.revision) {
    reasons.push(`STALE: evidence revision ${evidence.revision} !== current ${current.revision}`);
  }
  if (current.dirtyCodePaths?.length) {
    reasons.push('STALE: code changed after passing run: ' + current.dirtyCodePaths.join(', '));
  }
  if (evidence?.checks?.some(c => c.result === 'FAIL' || c.result === 'BLOCKED')) {
    reasons.push('Evidence contains failing or blocked checks');
  }
  return { fresh: reasons.length === 0, stale: reasons.some(r => r.startsWith('STALE:')), reasons };
}

export function readGitState(cwd = process.cwd()) {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  const status = execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' });
  const dirtyCodePaths = status.split(/\r?\n/)
    .filter(Boolean)
    .map(line => line.slice(3))
    .filter(p => /^(apps|packages|db|tools|openapi|clients|\.github)\//.test(p) || /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|eslint\.config\.mjs)$/.test(p));
  return { revision, dirtyCodePaths };
}
