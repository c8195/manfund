export const GENERIC_LOGIN_ERROR: string;
export const GENERIC_RECOVERY_ERROR: string;

export function normalizeAuthUserError(
  internalCode: unknown,
  options?: { surface?: 'login' | 'recovery' },
): string;

export function logAuthFailure(
  logger: { log(level: string, event: string, data?: Record<string, unknown>): unknown } | null | undefined,
  options: {
    internalCode: string;
    surface?: 'login' | 'recovery';
    detail?: Record<string, unknown>;
  },
): void;
