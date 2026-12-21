/**
 * Pure T14 pilot success counter (MASTER.md:101, 262).
 * Counts distinct non-synthetic enrolled productions with >= 1 MemberReady.v1 inside the
 * observation window and no adjudication reversal. Zero denominator returns null / UNDEFINED.
 */
export function computePilotSuccess({
  enrolledProductions = [],
  readyEvents = [],
  reversals = [],
  windowStartIso,
  windowEndIso,
}) {
  const startMs = Date.parse(windowStartIso);
  const endMs = Date.parse(windowEndIso);
  const reversedEngIds = new Set(reversals.map(r => r.engagementId));

  const liveProjects = new Set();
  let syntheticCount = 0;
  for (const p of enrolledProductions) {
    if (p.isSynthetic) syntheticCount += 1;
    else liveProjects.add(p.projectId);
  }

  const qualified = new Set();
  for (const ev of readyEvents) {
    if (!liveProjects.has(ev.projectId)) continue;
    if (ev.isSynthetic) continue;
    if (reversedEngIds.has(ev.engagementId)) continue;
    const atMs = Date.parse(ev.readyAtIso);
    if (Number.isFinite(startMs) && atMs < startMs) continue;
    if (Number.isFinite(endMs) && atMs > endMs) continue;
    qualified.add(ev.projectId);
  }

  const numerator = qualified.size;
  const denominator = liveProjects.size;
  if (denominator === 0) {
    return { numerator: 0, denominator: 0, ratioPct: null, passed60Pct: null, label: 'UNDEFINED', excludedSyntheticCount: syntheticCount };
  }
  const ratioPct = Number(((numerator * 100) / denominator).toFixed(2));
  return {
    numerator,
    denominator,
    ratioPct,
    passed60Pct: numerator / denominator >= 0.6,
    label: `${numerator}/${denominator} (${ratioPct}%)`,
    excludedSyntheticCount: syntheticCount,
  };
}

/**
 * Evaluates B09 auto-stop kill-switch conditions (MASTER.md:116).
 */
export function evaluateKillSwitch({ openLeakIncidents = 0, releaseGateOpen = false, recoveryFresh = false, budgetPaused = false }) {
  const stopReasons = [];
  if (openLeakIncidents > 0) stopReasons.push('OPEN_LEAK_INCIDENT');
  if (!releaseGateOpen) stopReasons.push('BROKEN_OR_MISSING_RELEASE_PROOF');
  if (!recoveryFresh) stopReasons.push('RECOVERY_CHECK_STALE_OR_MISSING');
  if (budgetPaused) stopReasons.push('COHORT_HIGH_WATERMARK_PAUSED');
  return {
    enrollmentPermitted: stopReasons.length === 0,
    stopReasons,
  };
}
