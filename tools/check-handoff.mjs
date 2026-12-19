import { readFileSync } from 'node:fs';

/**
 * Verifies that a clean session can extract active ticket, dirty/changed context,
 * last verified revision, and one next action solely from repository files (MF-180).
 */
export function inspectHandoff(handoffMd) {
  const missing = [];
  const checks = [
    ['activeTicket', /(B0[1-9]|MF-\d{3})/],
    ['lastVerifiedRevision', /\b[0-9a-f]{7,40}\b/i],
    ['dirtyChanges', /(uncommitted|dirty|clean|working tree|modified)/i],
    ['nextAction', /(next\s+(safe\s+)?actions?|next\s+test|remaining)/i],
  ];
  const found = {};
  for (const [key, pattern] of checks) {
    const match = handoffMd.match(pattern);
    if (!match) missing.push('Missing ' + key + ' in SESSION_HANDOFF.md');
    else found[key] = match[0];
  }
  return { ok: missing.length === 0, found, missing };
}

if (import.meta.main) {
  const md = readFileSync(new URL('../SESSION_HANDOFF.md', import.meta.url), 'utf8');
  const result = inspectHandoff(md);
  if (!result.ok) {
    console.error(result.missing.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('PASS handoff continuity', JSON.stringify(result.found));
  }
}
