/**
 * Clean-room deterministic ABAC rule evaluator (replaces proprietary Mattermost EE CEL).
 * Strictly no eval, no Function(), no prototype traversal.
 */
const ALLOWED_OPS = new Set(['eq', 'neq', 'in', 'exists']);
const MAX_CONDITION_DEPTH = 6;
const MAX_IMPORT_DEPTH = 4;

function readAttr(ctx, path) {
  if (typeof path !== 'string' || !/^[a-z][a-zA-Z0-9_]*(\.[a-z][a-zA-Z0-9_]*){0,3}$/.test(path)) {
    return undefined;
  }
  let cur = ctx;
  for (const part of path.split('.')) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') return undefined;
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function matchesCondition(cond, ctx, depth = 0) {
  if (depth > MAX_CONDITION_DEPTH || !cond || typeof cond !== 'object' || Array.isArray(cond)) return false;
  if (Object.hasOwn(cond, 'all')) {
    return Array.isArray(cond.all) && cond.all.every(c => matchesCondition(c, ctx, depth + 1));
  }
  if (Object.hasOwn(cond, 'any')) {
    return Array.isArray(cond.any) && cond.any.some(c => matchesCondition(c, ctx, depth + 1));
  }
  if (!ALLOWED_OPS.has(cond.op)) return false;
  const actual = readAttr(ctx, cond.attr);
  switch (cond.op) {
    case 'exists': return Boolean(actual !== undefined && actual !== null);
    case 'eq': return actual === cond.value;
    case 'neq': return actual !== cond.value;
    case 'in': return Array.isArray(cond.value) && cond.value.includes(actual);
    default: return false;
  }
}

/**
 * Evaluates policies sorted by priority ASC; explicit DENY always wins over ALLOW.
 */
export function evaluateAbacPolicies(policies, context) {
  const sorted = [...policies]
    .filter(p => p && p.enabled !== false)
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  let allowed = false;
  let matchedPolicy = null;
  for (const policy of sorted) {
    if (!matchesCondition(policy.conditions, context)) continue;
    if (policy.effect === 'DENY') {
      return { allowed: false, decision: 'DENY', policy: policy.name || 'unnamed' };
    }
    if (policy.effect === 'ALLOW' && !allowed) {
      allowed = true;
      matchedPolicy = policy.name || 'unnamed';
    }
  }
  return { allowed, decision: allowed ? 'ALLOW' : 'DENY_DEFAULT', policy: matchedPolicy };
}

/**
 * Pins system-managed fields (imports, scope, scopeId) to the stored policy values
 * on updates, or empty values on first-time creation (mirrors Mattermost access_control.go).
 */
export function preserveSystemManagedFields(storedPolicy, incomingPolicy) {
  const next = incomingPolicy && typeof incomingPolicy === 'object' ? { ...incomingPolicy } : {};
  if (!storedPolicy) {
    next.imports = [];
    next.scope = '';
    next.scopeId = null;
    if (Object.hasOwn(next, 'scope_id')) next.scope_id = null;
    return next;
  }
  const clonedImports = Array.isArray(storedPolicy.imports) ? [...storedPolicy.imports] : [];
  const storedScope = typeof storedPolicy.scope === 'string' ? storedPolicy.scope : '';
  const storedScopeId = storedPolicy.scopeId ?? storedPolicy.scope_id ?? null;
  next.imports = clonedImports;
  next.scope = storedScope;
  next.scopeId = storedScopeId;
  if (Object.hasOwn(next, 'scope_id')) next.scope_id = storedScopeId;
  return next;
}

function redactConditionNode(cond, callerAttrs, depth = 0) {
  if (depth > MAX_CONDITION_DEPTH || !cond || typeof cond !== 'object' || Array.isArray(cond)) {
    return cond;
  }
  if (Object.hasOwn(cond, 'all') && Array.isArray(cond.all)) {
    return { ...cond, all: cond.all.map(c => redactConditionNode(c, callerAttrs, depth + 1)) };
  }
  if (Object.hasOwn(cond, 'any') && Array.isArray(cond.any)) {
    return { ...cond, any: cond.any.map(c => redactConditionNode(c, callerAttrs, depth + 1)) };
  }
  if (!ALLOWED_OPS.has(cond.op) || cond.op === 'exists') {
    return { ...cond };
  }
  const held = readAttr(callerAttrs, cond.attr);
  if (cond.op === 'in' && Array.isArray(cond.value)) {
    return {
      ...cond,
      value: cond.value.map(v => (held !== undefined && held === v ? v : '***')),
    };
  }
  return {
    ...cond,
    value: held !== undefined && held === cond.value ? cond.value : '***',
  };
}

/**
 * Masks attribute literal values in ABAC policy conditions when attribute masking is enabled
 * or caller is non-system-governance, unless the caller holds the exact attribute value.
 */
export function redactPolicyExpressions(policy, opts = {}) {
  if (!policy || typeof policy !== 'object') return policy;
  const maskAttributes = Boolean(opts.maskAttributes);
  const isSystemAdmin = Boolean(opts.isSystemAdmin);
  if (!maskAttributes && isSystemAdmin) {
    return {
      ...policy,
      conditions: policy.conditions && typeof policy.conditions === 'object'
        ? structuredClone(policy.conditions)
        : policy.conditions,
    };
  }
  const callerAttrs = opts.callerAttrs && typeof opts.callerAttrs === 'object' ? opts.callerAttrs : {};
  return {
    ...policy,
    conditions: redactConditionNode(policy.conditions, callerAttrs, 0),
    masked: true,
  };
}

function maskAttrMap(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(maskAttrMap);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && typeof v === 'object') {
      out[k] = maskAttrMap(v);
    } else {
      out[k] = '***';
    }
  }
  return out;
}

function redactSimulationEntry(entry, callerAttrs) {
  if (!entry || typeof entry !== 'object') return entry;
  const copy = { ...entry };
  if (Object.hasOwn(copy, 'attributes')) copy.attributes = maskAttrMap(copy.attributes);
  if (Object.hasOwn(copy, 'matchedAttributes')) copy.matchedAttributes = maskAttrMap(copy.matchedAttributes);
  if (Object.hasOwn(copy, 'attributeOverrides')) copy.attributeOverrides = maskAttrMap(copy.attributeOverrides);
  if (Object.hasOwn(copy, 'conditions')) copy.conditions = redactConditionNode(copy.conditions, callerAttrs, 0);
  if (Array.isArray(copy.blame)) {
    copy.blame = copy.blame.map(b => {
      if (!b || typeof b !== 'object') return b;
      const bc = { ...b };
      if (Object.hasOwn(bc, 'value')) bc.value = '***';
      if (Object.hasOwn(bc, 'expectedValue')) bc.expectedValue = '***';
      if (Object.hasOwn(bc, 'actualValue')) bc.actualValue = '***';
      return bc;
    });
  }
  return copy;
}

/**
 * Redacts sensitive attribute values from ABAC simulation results for non-system callers.
 */
export function redactSimulationAttributes(simResult, opts = {}) {
  if (!simResult || typeof simResult !== 'object') return simResult;
  const maskAttributes = Boolean(opts.maskAttributes);
  const isSystemAdmin = Boolean(opts.isSystemAdmin);
  if (!maskAttributes && isSystemAdmin) {
    return structuredClone(simResult);
  }
  const callerAttrs = opts.callerAttrs && typeof opts.callerAttrs === 'object' ? opts.callerAttrs : {};
  const redacted = redactSimulationEntry(simResult, callerAttrs);
  if (Array.isArray(redacted.results)) {
    redacted.results = redacted.results.map(r => redactSimulationEntry(r, callerAttrs));
  }
  redacted.masked = true;
  return redacted;
}

function lookupPolicyById(policiesById, id) {
  if (policiesById instanceof Map) return policiesById.get(id) ?? null;
  if (Array.isArray(policiesById)) return policiesById.find(p => p && p.id === id) ?? null;
  if (policiesById && typeof policiesById === 'object' && Object.hasOwn(policiesById, id)) {
    return policiesById[id] ?? null;
  }
  return null;
}

/**
 * Evaluates a policy together with its imported parent policies (bounded depth <= 4, cycle-safe).
 */
export function evaluateAbacWithImports({ policy, policiesById = new Map(), context = {}, maxDepth = MAX_IMPORT_DEPTH } = {}) {
  if (!policy || typeof policy !== 'object') {
    return { allowed: false, decision: 'DENY_DEFAULT', policy: null };
  }
  if (policy.enabled === false) {
    return { allowed: false, decision: 'DENY_DISABLED', policy: policy.name || 'unnamed' };
  }
  const boundedDepth = Math.min(Math.max(1, Number(maxDepth) || MAX_IMPORT_DEPTH), MAX_IMPORT_DEPTH);
  const collected = [];
  const collectedIds = new Set();
  const visiting = new Set();

  function collect(node, depth) {
    if (depth > boundedDepth) {
      return { errorDecision: 'DENY_DEPTH_EXCEEDED' };
    }
    const nodeKey = node.id ?? `__anon_${collected.length}`;
    if (visiting.has(nodeKey)) {
      return { errorDecision: 'DENY_CYCLE' };
    }
    visiting.add(nodeKey);
    const imports = Array.isArray(node.imports) ? node.imports : [];
    for (const parentId of imports) {
      if (node.id && parentId === node.id) {
        return { errorDecision: 'DENY_CYCLE' };
      }
      if (visiting.has(parentId)) {
        return { errorDecision: 'DENY_CYCLE' };
      }
      const parent = lookupPolicyById(policiesById, parentId);
      if (!parent) {
        return { errorDecision: 'DENY_MISSING_IMPORT' };
      }
      const sub = collect(parent, depth + 1);
      if (sub) return sub;
    }
    visiting.delete(nodeKey);
    if (!collectedIds.has(nodeKey)) {
      collectedIds.add(nodeKey);
      if (node.enabled !== false) {
        collected.push(node);
      }
    }
    return null;
  }

  const err = collect(policy, 0);
  if (err) {
    return {
      allowed: false,
      decision: err.errorDecision,
      policy: policy.name || 'unnamed',
      cycleDetected: err.errorDecision === 'DENY_CYCLE',
      depthExceeded: err.errorDecision === 'DENY_DEPTH_EXCEEDED',
    };
  }

  return evaluateAbacPolicies(collected, context);
}

/**
 * Clean-room region/policy Age Assurance state transition (ADR-014 18+, ADR-019 no biometrics).
 */
export function evaluateAgeAssurance({ ageYears, osAdultSignal = null, inviteVerified = false, biometricRequested = false }) {
  if (biometricRequested) {
    throw new Error('ADR_019_BIOMETRIC_FORBIDDEN');
  }
  if (typeof ageYears === 'number' && ageYears < 18) {
    return { status: 'BLOCKED_UNDERAGE', sourceSignal: 'SELF_ATTESTATION', biometricCollected: false };
  }
  if (osAdultSignal === false) {
    return { status: 'BLOCKED_UNDERAGE', sourceSignal: 'OS_AGE_RANGE', biometricCollected: false };
  }
  if (osAdultSignal === true) {
    return { status: 'ASSURED_ADULT', sourceSignal: 'OS_AGE_RANGE', biometricCollected: false };
  }
  if (inviteVerified && typeof ageYears === 'number' && ageYears >= 18) {
    return { status: 'ASSURED_ADULT', sourceSignal: 'INVITE_VERIFIED', biometricCollected: false };
  }
  return { status: 'REVIEW_REQUIRED', sourceSignal: 'SELF_ATTESTATION', biometricCollected: false };
}

/**
 * Server-authoritative Age Assurance state computation (mirrors social-app/ageAssurance/state.ts).
 * Preserves terminal server states (ASSURED_ADULT / BLOCKED_UNDERAGE) in AA-required regions,
 * enforces ADR-014 (18+) and ADR-019 (biometric_collected = false).
 */
export function computeServerAgeAssuranceState(stateRow, regionConfig = {}) {
  const biometricCollected = Boolean(stateRow?.biometric_collected ?? stateRow?.biometricCollected ?? false);
  if (biometricCollected) {
    throw new Error('ADR_019_BIOMETRIC_FORBIDDEN');
  }
  const rawMinAge = Number(regionConfig?.min_age ?? regionConfig?.minAge ?? 18);
  const minAge = Number.isFinite(rawMinAge) ? Math.max(18, rawMinAge) : 18;
  const aaRequired = regionConfig?.aa_required !== undefined
    ? Boolean(regionConfig.aa_required)
    : (regionConfig?.aaRequired !== undefined ? Boolean(regionConfig.aaRequired) : true);
  const allowsOsAgeRange = Boolean(regionConfig?.allows_os_age_range ?? regionConfig?.allowsOsAgeRange ?? false);
  const allowsInviteVerified = regionConfig?.allows_invite_verified !== undefined
    ? Boolean(regionConfig.allows_invite_verified)
    : (regionConfig?.allowsInviteVerified !== undefined ? Boolean(regionConfig.allowsInviteVerified) : true);

  const status = stateRow?.assurance_status ?? stateRow?.status ?? 'UNKNOWN';
  const sourceSignal = stateRow?.source_signal ?? stateRow?.sourceSignal ?? 'SELF_ATTESTATION';
  const isTerminalState = status === 'ASSURED_ADULT' || status === 'BLOCKED_UNDERAGE';

  if (isTerminalState && aaRequired) {
    return {
      status,
      access: status === 'ASSURED_ADULT' ? 'FULL' : 'NONE',
      sourceSignal,
      biometricCollected: false,
      terminal: true,
      aaRequired,
      minAge,
      allowsOsAgeRange,
      allowsInviteVerified,
    };
  }

  let access = 'SAFE';
  if (status === 'ASSURED_ADULT') {
    access = 'FULL';
  } else if (status === 'BLOCKED_UNDERAGE') {
    access = 'NONE';
  } else if (!aaRequired) {
    access = 'FULL';
  }

  return {
    status,
    access,
    sourceSignal,
    biometricCollected: false,
    terminal: isTerminalState,
    aaRequired,
    minAge,
    allowsOsAgeRange,
    allowsInviteVerified,
  };
}

/**
 * Clean-room Turnstile verification port. Strictly disabled without secret key (no live network call).
 */
export async function verifyTurnstilePort({ token, secretKey = process.env.TURNSTILE_SECRET_KEY } = {}) {
  if (!secretKey) {
    return { enabled: false, verified: false, reason: 'TURNSTILE_DISABLED_NO_SECRET' };
  }
  if (!token || typeof token !== 'string' || token.length < 10) {
    return { enabled: true, verified: false, reason: 'TURNSTILE_TOKEN_MISSING' };
  }
  return { enabled: true, verified: false, reason: 'TURNSTILE_EXTERNAL_NETWORK_DISABLED_LOCAL' };
}

/**
 * Safe rel="me" URL normalizer rejecting private/loopback/CGNAT/alternate-IP/non-HTTPS URLs (SSRF prevention).
 */
export function validateRelMeUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw || ''));
  } catch {
    return { ok: false, reason: 'INVALID_URL' };
  }
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'HTTPS_REQUIRED' };
  if (parsed.username || parsed.password) return { ok: false, reason: 'CREDENTIALS_FORBIDDEN' };
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.startsWith('[') ||
    host.includes(':') ||
    // Reject decimal integer, hex, octal, or short IPv4 forms (e.g., 2130706433, 0x7f000001, 0177.0.0.1, 127.1)
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/.test(host) ||
    /^(?:\d{1,3}|0x[0-9a-f]+)(?:\.(?:\d{1,3}|0x[0-9a-f]+)){1,2}$/.test(host) ||
    /^0\d+\./.test(host) ||
    /\.0\d+/.test(host) ||
    // Reject loopback, unspecified, RFC1918, link-local, and CGNAT 100.64.0.0/10
    /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host)
  ) {
    return { ok: false, reason: 'PRIVATE_HOST_BLOCKED' };
  }
  return { ok: true, url: parsed.toString() };
}
