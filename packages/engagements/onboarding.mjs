import { createHash } from 'node:crypto';

/**
 * Authoritative 8-step Studio Vault onboarding metadata (MASTER.md:224-238, MF-094).
 */
export const ONBOARDING_STEPS = Object.freeze([
  { step: 1, key: 'INVITE', actor: 'CANDIDATE', title: 'Accept project invitation', summary: 'Distinct from accepting the offer; confirm you want to begin Studio Vault onboarding.' },
  { step: 2, key: 'MFA', actor: 'CANDIDATE', title: 'Studio Vault MFA check', summary: 'Complete a fresh authenticator verification bound to this session.' },
  { step: 3, key: 'POLICIES', actor: 'CANDIDATE', title: 'Review confidentiality policies', summary: 'Read project confidentiality, watermark tracing, and data protection rules.' },
  { step: 4, key: 'AGREEMENTS', actor: 'CANDIDATE', title: 'Consent and sign agreements', summary: 'Give required consent. Declining keeps onboarding pending without cancelling your offer.' },
  { step: 5, key: 'BROWSER', actor: 'CANDIDATE', title: 'Browser capability check', summary: 'Check support for routine vs confidential access. No camera, microphone, or location permission is required.' },
  { step: 6, key: 'ROLE_GRANT', actor: 'OWNER', title: 'Assign department and role', summary: 'Project owner authorizes scoped role permissions separately from general candidate access.' },
  { step: 7, key: 'DASHBOARD', actor: 'CANDIDATE', title: 'Open role-scoped dashboard', summary: 'Enter your minimal dashboard shell scoped only to your department and role.' },
  { step: 8, key: 'FIRST_TASK', actor: 'OWNER', title: 'Team intro and first responsibility', summary: 'Owner confirms introduction and first task, emitting MemberReady.v1.' },
]);

/**
 * DLP operation-by-device capability matrix (MF-148).
 * Routine coordination works on ordinary desktop & mobile browsers.
 * Confidential operations (scripts/footage/full project controls) require lockdown attestation.
 */
export const CAPABILITY_MATRIX = Object.freeze([
  { operation: 'Onboarding Steps 1–8 (routine)', desktop: 'SUPPORTED', mobile: 'SUPPORTED', requiresLockdown: false },
  { operation: 'Crew Roster & First Task Board', desktop: 'SUPPORTED', mobile: 'SUPPORTED', requiresLockdown: false },
  { operation: 'Call Sheets & Schedules (routine folder)', desktop: 'SUPPORTED', mobile: 'SUPPORTED', requiresLockdown: false },
  { operation: 'Confidential Scripts & Footage Preview', desktop: 'LOCKDOWN_REQUIRED', mobile: 'BLOCKED_ALTERNATIVE_OFFERED', requiresLockdown: true },
  { operation: 'Full Project Vault Administration', desktop: 'LOCKDOWN_REQUIRED', mobile: 'BLOCKED_ALTERNATIVE_OFFERED', requiresLockdown: true },
]);

/**
 * Server-side lockdown attestation port (clean-room pattern inspired by Safe Exam Browser
 * X-SafeExamBrowser-RequestHash, MPL-2.0 — zero code copied).
 * Refuses sandbox fixture keys when MANFUND_ENV === 'live' (MASTER.md:102).
 */
export function verifyLockdownAttestation({
  requestUrl,
  requestHashHeader,
  configKey = process.env.MANFUND_LOCKDOWN_CONFIG_KEY || '',
  mode = process.env.MANFUND_ENV || 'local-synthetic',
} = {}) {
  const isLocalFixture = mode !== 'live';
  if (!isLocalFixture && configKey.startsWith('local-lockdown-fixture')) {
    throw new Error('TEST_LOCKDOWN_KEY_FORBIDDEN_IN_LIVE_MODE');
  }
  if (!requestHashHeader || typeof requestHashHeader !== 'string' || !configKey) {
    return {
      verified: false,
      capability: 'ROUTINE_ONLY',
      mode,
      reason: 'NO_LOCKDOWN_PROOF',
      alternative: 'Non-confidential summary and routine coordination remain available.',
    };
  }
  const expected = createHash('sha256').update(`${requestUrl || ''}${configKey}`, 'utf8').digest('hex');
  const provided = requestHashHeader.trim().toLowerCase();
  const matched = expected.length === provided.length && expected === provided;
  return matched
    ? { verified: true, capability: 'CONFIDENTIAL_READY', mode, reason: 'ATTESTED' }
    : {
        verified: false,
        capability: 'GAP_PENDING',
        mode,
        reason: 'LOCKDOWN_HASH_MISMATCH',
        alternative: 'Use an approved lockdown browser or request a non-confidential summary.',
      };
}

/**
 * Evaluates Step 5 browser capability check using explicit zero-sensor defaults (MF-147).
 */
export function evaluateBrowserCapability({ isMobile = false, lockdownProof } = {}) {
  const attestation = lockdownProof?.verified
    ? lockdownProof
    : { verified: false, capability: 'ROUTINE_ONLY', reason: lockdownProof?.reason || 'STANDARD_BROWSER' };
  return {
    capability: attestation.verified ? 'CONFIDENTIAL_READY' : 'ROUTINE_ONLY',
    isMobile: Boolean(isMobile),
    requiresCamera: false,
    requiresMicrophone: false,
    requiresGeolocation: false,
    lockdownVerified: attestation.verified,
    reason: attestation.reason,
    alternative: attestation.verified ? null : 'Confidential scripts stay protected; non-confidential coordination works cleanly on mobile and desktop.',
  };
}
