export type ApiResult<T = unknown> = {
  ok: boolean;
  status: number;
  data: T;
  error?: string;
};

const FRIENDLY_ERRORS: Record<string, string> = {
  // Keep friendly error mapping identical for both synthetic and bridged local OIDC accounts.
  SESSION_REQUIRED: 'Your session expired or you are signed out. Sign in to continue.',
  INVALID_CHALLENGE: 'That verification token is invalid, expired, or already used.',
  INVALID_CODE: 'That OTP code does not match. Check the code and try again.',
  RETRY_CAP_EXCEEDED: 'Too many wrong attempts. Request a new OTP code to continue.',
  SYNTHETIC_ONLY: 'Local sandbox only accepts @example.invalid emails and +91000000XXXX phones.',
  DUPLICATE_EXTERNAL_IDENTITY: 'That synthetic subject is already registered. Choose a new subject ID.',
  HANDLE_TAKEN: 'That handle is already claimed by another creator.',
  HANDLE_RETIRED: 'That handle was retired and cannot be reused.',
  RESERVED_HANDLE: 'That handle is reserved for platform safety.',
  INVALID_HANDLE: 'Handles must be 3–30 characters: lowercase letters, numbers, dots, underscores, or hyphens (no repeats).',
  ACCOUNT_ALREADY_HAS_HANDLE: 'You already have a handle. Use Rename Handle in Profile Settings.',
  RENAME_COOLDOWN_ACTIVE: 'Handle rename is on cooldown to prevent impersonation.',
  INVALID_PERSONA: 'Select a valid craft role from the 11 film departments.',
  STAGE_NAME_REQUIRED: 'Enter a public stage name.',
  UNSAFE_LINK_SCHEME: 'Only http:// and https:// links without embedded credentials are accepted.',
  RIGHTS_DECLARATION_REQUIRED: 'Confirm you own the rights before uploading.',
  INVALID_IMAGE: 'Upload a valid PNG image no larger than 40 KiB.',
  QUOTA_EXCEEDED: 'Storage quota reached (10 MiB synthetic limit).',
  REGISTRATION_INCOMPLETE: 'Complete email verification, mobile OTP, and 18+ consent first.',
  CSRF_DENIED: 'Security check rejected this cross-origin request. Reload and retry.',
  API_UNAVAILABLE: 'Local API is unreachable. Confirm pnpm local or ./tools/studio.ps1 is running.',
  FORBIDDEN: 'You do not have permission for this action.',
  FORBIDDEN_SECURITY_HISTORY: 'You can only view your own security history.',
  PROFILE_NOT_FOUND: 'No public profile matches that handle or account yet.',
};

export function formatApiError(code?: string, status?: number): string {
  if (code && FRIENDLY_ERRORS[code]) return FRIENDLY_ERRORS[code];
  if (status === 401) return FRIENDLY_ERRORS.SESSION_REQUIRED;
  if (status === 403) return FRIENDLY_ERRORS.FORBIDDEN;
  if (status === 503 || status === 0) return FRIENDLY_ERRORS.API_UNAVAILABLE;
  return code ? code.replaceAll('_', ' ').toLowerCase() : 'Request failed. Please try again.';
}

export async function apiFetch<T = Record<string, unknown>>(
  endpoint: string,
  options?: {
    method?: 'GET' | 'POST';
    body?: unknown;
    headers?: Record<string, string>;
    timeoutMs?: number;
  },
): Promise<ApiResult<T>> {
  const method = options?.method ?? (options?.body !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = {
    'x-mf-csrf': '1',
    ...(options?.headers ?? {}),
  };
  if (method === 'POST') headers['content-type'] = 'application/json';

  try {
    const res = await fetch(`/api/proxy/${endpoint}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: method === 'POST' ? JSON.stringify(options?.body ?? {}) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(options?.timeoutMs ?? 10000),
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    return {
      ok: res.ok,
      status: res.status,
      data,
      error: res.ok ? undefined : data?.error ?? 'REQUEST_FAILED',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      data: {} as T,
      error: 'API_UNAVAILABLE',
    };
  }
}
