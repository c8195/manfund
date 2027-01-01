export const GENERIC_LOGIN_ERROR = 'Sign-in could not be completed. Please try again.';
export const GENERIC_RECOVERY_ERROR =
  'If an eligible account exists, follow the recovery instructions or try again.';

const KNOWN_ERROR_SURFACES = {
  invalid_state: 'login',
  token_exchange_failed: 'login',
  missing_id_token: 'login',
  invalid_jwt: 'login',
  jwks_key_missing: 'login',
  token_verification_failed: 'login',
  session_bridge_failed: 'login',
  account_state_unavailable: 'login',
  provider_unavailable: 'login',
  discovery_invalid: 'login',
  keycloak_unreachable: 'login',
  callback_error: 'login',
  session_required: 'login',
  SESSION_REQUIRED: 'login',
  DUPLICATE_EXTERNAL_IDENTITY: 'login',
  INVALID_OIDC_IDENTITY: 'login',
  ACCOUNT_INACTIVE: 'login',
  DEVICE_REVOKED: 'login',
  FORBIDDEN: 'login',
  INVALID_CHALLENGE: 'recovery',
  INVALID_CODE: 'recovery',
  RETRY_CAP_EXCEEDED: 'recovery',
  account_changed: 'recovery',
  session_changed: 'recovery',
  verification_required: 'recovery',
  VERIFICATION_UNAVAILABLE: 'recovery',
  INVALID_PHONE: 'recovery',
};

/**
 * Normalizes granular internal auth/OIDC/recovery error codes into non-enumerating
 * user-facing messages (#85). Granular codes must only be emitted via `logAuthFailure`.
 */
export function normalizeAuthUserError(internalCode, { surface } = {}) {
  const code = typeof internalCode === 'string' ? internalCode.trim() : '';
  const resolvedSurface =
    surface === 'recovery' || surface === 'login'
      ? surface
      : (KNOWN_ERROR_SURFACES[code] ?? 'login');
  return resolvedSurface === 'recovery' ? GENERIC_RECOVERY_ERROR : GENERIC_LOGIN_ERROR;
}

/**
 * Logs structured auth failure details server-side via redacted logger without
 * surfacing internal codes to end users.
 */
export function logAuthFailure(logger, { internalCode, surface = 'login', detail = {} } = {}) {
  if (!logger || typeof logger.log !== 'function') return;
  const code = typeof internalCode === 'string' && internalCode.trim()
    ? internalCode.trim().slice(0, 120)
    : 'UNKNOWN_AUTH_ERROR';
  const resolvedSurface = surface === 'recovery' ? 'recovery' : 'login';
  const safeDetail = detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : {};
  logger.log('warn', 'auth.failure', {
    internalCode: code,
    surface: resolvedSurface,
    ...safeDetail,
  });
}
