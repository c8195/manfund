import { createServer } from 'node:http';
import { once } from 'node:events';

/**
 * Blue-green deployment swap & automated rollback planner (H4 — #31, #125).
 * Validates expand-contract migration safety and health-gated traffic cutover
 * before switching the active color (`blue` <-> `green`).
 */
export function planBlueGreenSwap({
  activeColor = 'blue',
  candidateHealthy = false,
  smokeChecksPassed = false,
  schemaExpandedOnly = true,
  rollbackRequested = false,
  healthDetails = {},
} = {}) {
  const normalized = activeColor === 'green' ? 'green' : 'blue';
  const targetColor = normalized === 'blue' ? 'green' : 'blue';

  if (rollbackRequested) {
    return {
      action: 'ROLLBACK',
      activeColor: normalized,
      targetColor: normalized,
      switched: false,
      reason: 'MANUAL_OR_ALERT_ROLLBACK',
      healthDetails,
    };
  }
  if (!schemaExpandedOnly) {
    return {
      action: 'ABORT',
      activeColor: normalized,
      targetColor,
      switched: false,
      reason: 'CONTRACT_MIGRATION_BLOCKED_BEFORE_DRAIN',
      healthDetails,
    };
  }
  if (!candidateHealthy) {
    return {
      action: 'ROLLBACK',
      activeColor: normalized,
      targetColor: normalized,
      switched: false,
      reason: 'CANDIDATE_HEALTH_FAILED',
      healthDetails,
    };
  }
  if (!smokeChecksPassed) {
    return {
      action: 'ROLLBACK',
      activeColor: normalized,
      targetColor: normalized,
      switched: false,
      reason: 'SMOKE_CHECK_FAILED',
      healthDetails,
    };
  }
  return {
    action: 'SWAP',
    activeColor: targetColor,
    previousColor: normalized,
    targetColor,
    switched: true,
    reason: 'ALL_GATES_PASSED',
    healthDetails,
  };
}

/**
 * Validate whether a SQL migration is safe for zero-downtime blue-green expand phase.
 * Flags destructive DDL (`DROP TABLE`, `DROP COLUMN`, `TRUNCATE`) for separate contract release.
 */
export function classifyMigrationForBlueGreen(sqlText = '') {
  const upper = String(sqlText || '')
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .toUpperCase();
  const hazards = [];
  if (/\bDROP\s+TABLE\b/.test(upper)) hazards.push('DROP_TABLE');
  if (/\bDROP\s+COLUMN\b/.test(upper)) hazards.push('DROP_COLUMN');
  if (/\bTRUNCATE\b/.test(upper)) hazards.push('TRUNCATE');
  if (/\bRENAME\s+COLUMN\b/.test(upper)) hazards.push('RENAME_COLUMN');
  return {
    expandSafe: hazards.length === 0,
    phase: hazards.length === 0 ? 'EXPAND' : 'CONTRACT_REQUIRES_DRAIN',
    hazards,
  };
}

async function defaultObserveViaRouter(routerBaseUrl, verifyPath, fetchImpl) {
  const target = `${String(routerBaseUrl).replace(/\/+$/, '')}${verifyPath}`;
  const res = await fetchImpl(target, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(3_000),
  });
  let body = null;
  try {
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('json')) body = await res.json();
  } catch {
    body = null;
  }
  const color = res.headers.get('x-manfund-routed-color') || res.headers.get('x-manfund-active-color') || null;
  const artifactId = res.headers.get('x-manfund-version') || body?.artifactId || body?.version || null;
  return { color, artifactId, status: res.status };
}

function buildReceipt({
  action,
  state,
  activeColor,
  previousColor,
  targetColor,
  switched,
  reason,
  expectedArtifactId = null,
  observedArtifactId = null,
  observedColor = null,
  operatorAlert = false,
  healthDetails = {},
  error = undefined,
}) {
  return {
    action,
    state,
    activeColor,
    previousColor,
    targetColor,
    switched,
    reason,
    expectedArtifactId,
    observedArtifactId,
    observedColor,
    operatorAlert,
    healthDetails,
    ...(error ? { error } : {}),
  };
}

export async function executeBlueGreenSwap({
  activeColor = 'blue',
  candidateBaseUrl,
  schemaSql = '',
  expectedArtifactId = null,
  verifyPath = '/api/v1/health/live',
  fetchImpl = globalThis.fetch,
  router = null,
  onSwap,
  onRollback,
  observeRoute,
} = {}) {
  const swapFn = typeof onSwap === 'function' ? onSwap : router?.onSwap;
  const rollbackFn = typeof onRollback === 'function' ? onRollback : router?.onRollback;
  if (typeof swapFn !== 'function' || typeof rollbackFn !== 'function') {
    throw new Error('ROUTER_ADAPTER_REQUIRED: executeBlueGreenSwap requires explicit router.onSwap/onRollback callbacks; use planBlueGreenSwap for dry-run planning.');
  }

  const normalized = activeColor === 'green' ? 'green' : 'blue';
  const targetColor = normalized === 'blue' ? 'green' : 'blue';
  const observer = typeof observeRoute === 'function'
    ? observeRoute
    : (router?.baseUrl ? () => defaultObserveViaRouter(router.baseUrl, verifyPath, fetchImpl) : null);

  const safeRollback = async (plan, reasonOverride, extraError) => {
    try {
      await rollbackFn({ ...plan, reason: reasonOverride || plan.reason });
    } catch (rbErr) {
      return buildReceipt({
        action: 'ROLLBACK',
        state: 'UNKNOWN',
        activeColor: normalized,
        previousColor: normalized,
        targetColor: normalized,
        switched: false,
        reason: 'ROLLBACK_FAILED',
        expectedArtifactId,
        observedArtifactId: null,
        observedColor: 'unknown',
        operatorAlert: true,
        healthDetails: { ...plan.healthDetails, originalReason: reasonOverride || plan.reason },
        error: rbErr instanceof Error ? rbErr.message : String(rbErr),
      });
    }
    let observed = null;
    if (observer) {
      try {
        observed = await observer();
      } catch (obsErr) {
        return buildReceipt({
          action: 'ROLLBACK',
          state: 'UNKNOWN',
          activeColor: normalized,
          previousColor: normalized,
          targetColor: normalized,
          switched: false,
          reason: 'ROLLBACK_UNVERIFIED',
          expectedArtifactId,
          observedArtifactId: null,
          observedColor: 'unknown',
          operatorAlert: true,
          healthDetails: { ...plan.healthDetails, originalReason: reasonOverride || plan.reason },
          error: obsErr instanceof Error ? obsErr.message : String(obsErr),
        });
      }
      const observedStatus = Number(observed?.status ?? 0);
      const hasStatus = observed?.status !== undefined && observed?.status !== null;
      const colorUnverified = observed?.color !== normalized;
      const statusUnhealthy = hasStatus && (observedStatus < 200 || observedStatus >= 400);
      if (colorUnverified || statusUnhealthy) {
        return buildReceipt({
          action: 'ROLLBACK',
          state: 'UNKNOWN',
          activeColor: normalized,
          previousColor: normalized,
          targetColor: normalized,
          switched: false,
          reason: 'ROLLBACK_FAILED',
          expectedArtifactId,
          observedArtifactId: observed?.artifactId ?? null,
          observedColor: observed?.color ?? 'unknown',
          operatorAlert: true,
          healthDetails: {
            ...plan.healthDetails,
            originalReason: reasonOverride || plan.reason,
            ...(hasStatus ? { observedStatus } : {}),
          },
          error: extraError,
        });
      }
    }
    return buildReceipt({
      action: plan.action === 'ABORT' ? 'ABORT' : 'ROLLBACK',
      state: plan.action === 'ABORT' ? 'ABORTED' : 'ROLLED_BACK',
      activeColor: normalized,
      previousColor: normalized,
      targetColor: plan.action === 'ABORT' ? targetColor : normalized,
      switched: false,
      reason: reasonOverride || plan.reason,
      expectedArtifactId,
      observedArtifactId: observed?.artifactId ?? null,
      observedColor: observed?.color ?? normalized,
      operatorAlert: false,
      healthDetails: plan.healthDetails,
      error: extraError,
    });
  };

  const migrationCheck = classifyMigrationForBlueGreen(schemaSql);
  if (!migrationCheck.expandSafe) {
    const plan = planBlueGreenSwap({
      activeColor: normalized,
      schemaExpandedOnly: false,
      healthDetails: { migrationHazards: migrationCheck.hazards },
    });
    return await safeRollback(plan, plan.reason);
  }

  let candidateHealthy = false;
  let smokeChecksPassed = false;
  const healthDetails = {};
  try {
    const liveRes = await fetchImpl(`${candidateBaseUrl}/api/v1/health/live`, { signal: AbortSignal.timeout(3_000) });
    healthDetails.liveStatus = liveRes.status;
    candidateHealthy = liveRes.ok;
    if (candidateHealthy) {
      const readyRes = await fetchImpl(`${candidateBaseUrl}/api/v1/health/ready`, { signal: AbortSignal.timeout(3_000) });
      healthDetails.readyStatus = readyRes.status;
      smokeChecksPassed = readyRes.ok;
    }
  } catch (err) {
    healthDetails.error = err instanceof Error ? err.message : 'HEALTH_FETCH_ERROR';
  }

  const plan = planBlueGreenSwap({
    activeColor: normalized,
    candidateHealthy,
    smokeChecksPassed,
    schemaExpandedOnly: true,
    healthDetails,
  });

  if (!plan.switched) {
    return await safeRollback(plan, plan.reason);
  }

  if (!observer) {
    throw new Error('ROUTE_VERIFIER_REQUIRED: executeBlueGreenSwap requires router.baseUrl or observeRoute to confirm candidate activation.');
  }

  try {
    await swapFn(plan);
  } catch (swapErr) {
    return await safeRollback(
      { ...plan, action: 'ROLLBACK', switched: false },
      'SWAP_ADAPTER_FAILED',
      swapErr instanceof Error ? swapErr.message : String(swapErr),
    );
  }

  let observed;
  try {
    observed = await observer();
  } catch (obsErr) {
    return await safeRollback(
      { ...plan, action: 'ROLLBACK', switched: false },
      'POST_SWITCH_SMOKE_FAILED',
      obsErr instanceof Error ? obsErr.message : String(obsErr),
    );
  }

  const observedColor = observed?.color ?? null;
  const observedArtifactId = observed?.artifactId ?? null;
  const observedStatus = Number(observed?.status ?? 0);

  if (observedColor !== targetColor) {
    return await safeRollback(
      { ...plan, action: 'ROLLBACK', switched: false, healthDetails: { ...healthDetails, observedStatus } },
      'ROUTE_NOT_CONFIRMED',
    );
  }
  if (expectedArtifactId !== null && observedArtifactId !== expectedArtifactId) {
    return await safeRollback(
      {
        ...plan,
        action: 'ROLLBACK',
        switched: false,
        healthDetails: { ...healthDetails, observedStatus, rejectedArtifactId: observedArtifactId },
      },
      'ARTIFACT_MISMATCH',
    );
  }
  if (observedStatus < 200 || observedStatus >= 400) {
    return await safeRollback(
      { ...plan, action: 'ROLLBACK', switched: false, healthDetails: { ...healthDetails, observedStatus } },
      'POST_SWITCH_SMOKE_FAILED',
    );
  }

  return buildReceipt({
    action: 'SWAP',
    state: 'SWITCHED',
    activeColor: targetColor,
    previousColor: normalized,
    targetColor,
    switched: true,
    reason: 'ALL_GATES_PASSED',
    expectedArtifactId,
    observedArtifactId,
    observedColor,
    operatorAlert: false,
    healthDetails: { ...healthDetails, observedStatus },
  });
}

/**
 * Disposable loopback reverse-proxy router for verifying real blue-green swaps,
 * rollback traffic restoration, and previous-version read compatibility (J27).
 * Not intended as a production edge router.
 */
export async function createDisposableBlueGreenRouter({
  blueUrl,
  greenUrl,
  initialColor = 'blue',
} = {}) {
  const targets = {
    blue: String(blueUrl || '').replace(/\/+$/, ''),
    green: String(greenUrl || '').replace(/\/+$/, ''),
  };
  let activeColor = initialColor === 'green' ? 'green' : 'blue';
  let switchCount = 0;
  let rollbackCount = 0;
  const requestsByColor = { blue: 0, green: 0 };
  const swapHistory = [];

  const server = createServer(async (req, res) => {
    const colorHeader = req.headers['x-manfund-pin-color'];
    const pinned = colorHeader === 'blue' || colorHeader === 'green' ? colorHeader : null;
    const routedColor = pinned || activeColor;
    const targetBase = targets[routedColor];
    requestsByColor[routedColor] += 1;

    try {
      const upstreamUrl = `${targetBase}${req.url || '/'}`;
      const fwdHeaders = { ...req.headers };
      delete fwdHeaders.host;
      const upstreamRes = await fetch(upstreamUrl, {
        method: req.method || 'GET',
        headers: fwdHeaders,
        redirect: 'manual',
        signal: AbortSignal.timeout(3_000),
      });
      const bodyBuf = Buffer.from(await upstreamRes.arrayBuffer());
      res.writeHead(upstreamRes.status, {
        'content-type': upstreamRes.headers.get('content-type') || 'application/json; charset=utf-8',
        'x-manfund-routed-color': routedColor,
        'x-manfund-active-color': activeColor,
        ...(upstreamRes.headers.get('x-manfund-version')
          ? { 'x-manfund-version': upstreamRes.headers.get('x-manfund-version') }
          : {}),
      });
      res.end(bodyBuf);
    } catch (err) {
      res.writeHead(502, {
        'content-type': 'application/json; charset=utf-8',
        'x-manfund-routed-color': routedColor,
      });
      res.end(JSON.stringify({ error: 'UPSTREAM_FAILED', color: routedColor }));
    }
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    getActiveColor: () => activeColor,
    getTargetUrl: (color = activeColor) => targets[color === 'green' ? 'green' : 'blue'],
    getStats: () => ({
      activeColor,
      switchCount,
      rollbackCount,
      requestsByColor: { ...requestsByColor },
      swapHistory: [...swapHistory],
    }),
    onSwap: async (plan) => {
      const prev = activeColor;
      activeColor = plan.activeColor === 'green' ? 'green' : 'blue';
      switchCount += 1;
      swapHistory.push({ type: 'SWAP', from: prev, to: activeColor, reason: plan.reason });
    },
    onRollback: async (plan) => {
      const prev = activeColor;
      activeColor = plan.activeColor === 'green' ? 'green' : 'blue';
      rollbackCount += 1;
      swapHistory.push({ type: 'ROLLBACK', from: prev, to: activeColor, reason: plan.reason });
    },
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
