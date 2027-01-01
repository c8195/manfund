import { detectLockdownDeviceSupport, verifySebHeaders } from './seb-lockdown.mjs';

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
 * Honest DLP operation-by-device capability matrix (MF-148, H6).
 * Explicitly documents what SEB enforces vs what cannot be stopped (camera/secondary phone photo).
 */
export const CAPABILITY_MATRIX = Object.freeze([
  { operation: 'Onboarding Steps 1–8 (routine)', desktop: 'SUPPORTED', mobile: 'SUPPORTED', requiresLockdown: false, limitNote: 'Ordinary browsers allowed for routine steps.' },
  { operation: 'Crew Roster & First Task Board', desktop: 'SUPPORTED', mobile: 'SUPPORTED', requiresLockdown: false, limitNote: 'Scoped to active role only.' },
  { operation: 'Call Sheets & Schedules (routine folder)', desktop: 'SUPPORTED', mobile: 'SUPPORTED', requiresLockdown: false, limitNote: 'Non-confidential folders only.' },
  { operation: 'Confidential Scripts & PDF Preview', desktop: 'SEB_WIN_MAC_REQUIRED', mobile: 'IOS_SEB_OR_ALTERNATIVE', requiresLockdown: true, limitNote: 'Watermarking deters leaks; external camera photos cannot be prevented by software.' },
  { operation: 'Short Watermarked Video Preview', desktop: 'SEB_WIN_MAC_REQUIRED', mobile: 'BLOCKED_ALTERNATIVE_OFFERED', requiresLockdown: true, limitNote: 'Android/Linux users receive supervised or non-confidential alternatives without penalty.' },
  { operation: 'Full Project Vault Administration', desktop: 'SEB_WIN_MAC_REQUIRED', mobile: 'BLOCKED_ALTERNATIVE_OFFERED', requiresLockdown: true, limitNote: 'Requires fresh MFA + approved SEB ConfigKey/BEK.' },
]);

/**
 * Server-side lockdown attestation using constant-time Safe Exam Browser verification (R33).
 * Refuses sandbox fixture keys and spoof-friendly legacy alias headers in `live` mode.
 */
export function verifyLockdownAttestation({
  requestUrl,
  requestHashHeader,
  headers,
  configKey = process.env.MANFUND_LOCKDOWN_CONFIG_KEY || '',
  browserExamKey = process.env.MANFUND_LOCKDOWN_BROWSER_EXAM_KEY || '',
  mode = process.env.MANFUND_ENV || 'local-synthetic',
  requireBrowserExamKey = mode === 'live',
  userAgent = '',
} = {}) {
  const effectiveHeaders = headers && typeof headers === 'object'
    ? headers
    : (requestHashHeader ? { 'x-safeexambrowser-requesthash': requestHashHeader } : {});
  return verifySebHeaders({
    fullUrl: requestUrl,
    headers: effectiveHeaders,
    configKey,
    browserExamKey,
    mode,
    strict: mode === 'live',
    requireBrowserExamKey,
    requireFullUrl: mode === 'live',
    userAgent,
  });
}

/**
 * Evaluates Step 5 browser capability check using explicit zero-sensor defaults (MF-147)
 * and honest Android/Linux SEB support guidance.
 */
export function evaluateBrowserCapability({ isMobile = false, userAgent = '', lockdownProof } = {}) {
  const device = detectLockdownDeviceSupport(userAgent);
  const attestation = lockdownProof?.verified
    ? lockdownProof
    : { verified: false, capability: 'ROUTINE_ONLY', reason: lockdownProof?.reason || 'STANDARD_BROWSER' };
  const effectiveMobile = Boolean(userAgent ? device.isMobile : isMobile);
  return {
    capability: attestation.verified ? 'CONFIDENTIAL_READY' : 'ROUTINE_ONLY',
    isMobile: effectiveMobile,
    platform: device.platform,
    sebSupported: device.sebSupported,
    requiresCamera: false,
    requiresMicrophone: false,
    requiresGeolocation: false,
    lockdownVerified: attestation.verified,
    reason: attestation.reason,
    alternative: attestation.verified
      ? null
      : (device.alternative || 'Confidential scripts stay protected; non-confidential coordination works cleanly on mobile and desktop without penalty.'),
  };
}
