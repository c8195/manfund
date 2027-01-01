export type ProvisioningChecksStatus = 'available' | 'never_checked' | 'unavailable';

export type VaultAttemptMode = 'create' | 'recheck';

export interface VaultProvisioningAttempt {
  readonly accountId: string;
  readonly projectId: string;
  readonly attemptId: string;
  readonly mode: VaultAttemptMode;
  readonly recheck: boolean;
  readonly uncertain: boolean;
  readonly tries: number;
  readonly lastError: string | null;
  readonly createdAt: number;
}

export type VaultAttemptMap = Readonly<Record<string, VaultProvisioningAttempt>>;

export type VaultCreatePayload = {
  readonly projectId: string;
  readonly attemptId: string;
  readonly recheck?: true;
};

export interface VaultAttemptResultLike {
  readonly ok: boolean;
  readonly status: number;
  readonly errorKind?: string;
  readonly outcomeUncertain?: boolean;
  readonly reconciliation?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const VAULT_ATTEMPT_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function makeVaultAttemptKey(accountId: string, projectId: string): string {
  const acct = String(accountId ?? '').trim();
  const proj = String(projectId ?? '').trim();
  if (!acct) throw new Error('ACCOUNT_ID_REQUIRED');
  if (!proj) throw new Error('PROJECT_REQUIRED');
  return `${acct}::${proj}`;
}

export function makeVaultAttemptStorageKey(accountId: string, projectId: string): string {
  const acct = String(accountId ?? '').trim();
  const proj = String(projectId ?? '').trim();
  if (!acct) throw new Error('ACCOUNT_ID_REQUIRED');
  if (!proj) throw new Error('PROJECT_REQUIRED');
  return `mf:vault-attempt:${acct}:${proj}`;
}

/**
 * Identifies outcomes where the server may have already committed the provisioning
 * attempt (timeout, network error, abort, 408, 5xx, or malformed/unreadable response).
 * Definitive 4xx rejections return false.
 */
export function isUncertainVaultAttemptResult(result: VaultAttemptResultLike): boolean {
  if (result.ok) return false;
  if (result.outcomeUncertain === true) return true;
  if (
    result.errorKind === 'timeout' ||
    result.errorKind === 'aborted' ||
    result.errorKind === 'network' ||
    result.errorKind === 'server' ||
    result.errorKind === 'malformed' ||
    result.errorKind === 'validation' ||
    result.errorKind === 'unexpected_no_content'
  ) {
    return true;
  }
  if (result.status === 0 || result.status === 408 || result.status >= 500) {
    return true;
  }
  return false;
}

export function toVaultCreatePayload(attempt: VaultProvisioningAttempt): VaultCreatePayload {
  return attempt.recheck
    ? { projectId: attempt.projectId, attemptId: attempt.attemptId, recheck: true }
    : { projectId: attempt.projectId, attemptId: attempt.attemptId };
}

/**
 * Begins or retries a Vault provisioning attempt for (accountId, projectId).
 * - If an uncertain attempt is pending and `deliberateRecheck` is false, reuses
 *   the exact same `attemptId` and `recheck` flag so migration 0066 replays idempotently.
 * - Mints a fresh UUID `attemptId` only when there is no uncertain pending attempt
 *   or when the user explicitly requests a deliberate recheck (`deliberateRecheck: true`).
 */
export function beginVaultProvisioningAttempt(input: {
  attempts: VaultAttemptMap;
  accountId: string;
  projectId: string;
  mode?: VaultAttemptMode;
  deliberateRecheck?: boolean;
  generateId?: () => string;
  now?: number;
}): {
  attempt: VaultProvisioningAttempt;
  nextAttempts: VaultAttemptMap;
  payload: VaultCreatePayload;
  reused: boolean;
} {
  const key = makeVaultAttemptKey(input.accountId, input.projectId);
  const existing = input.attempts[key];
  const deliberateRecheck = input.deliberateRecheck === true;

  if (existing && existing.uncertain && !deliberateRecheck) {
    const retried: VaultProvisioningAttempt = Object.freeze({
      ...existing,
      tries: existing.tries + 1,
    });
    return {
      attempt: retried,
      nextAttempts: Object.freeze({ ...input.attempts, [key]: retried }),
      payload: toVaultCreatePayload(retried),
      reused: true,
    };
  }

  const generateId = input.generateId ?? (() => crypto.randomUUID());
  const attemptId = String(generateId()).trim();
  if (!VAULT_ATTEMPT_UUID_RE.test(attemptId)) {
    throw new Error('INVALID_ATTEMPT_ID');
  }
  const isRecheck = deliberateRecheck || input.mode === 'recheck';
  const fresh: VaultProvisioningAttempt = Object.freeze({
    accountId: input.accountId.trim(),
    projectId: input.projectId.trim(),
    attemptId,
    mode: isRecheck ? 'recheck' : 'create',
    recheck: isRecheck,
    uncertain: false,
    tries: 1,
    lastError: null,
    createdAt: input.now ?? Date.now(),
  });
  return {
    attempt: fresh,
    nextAttempts: Object.freeze({ ...input.attempts, [key]: fresh }),
    payload: toVaultCreatePayload(fresh),
    reused: false,
  };
}

/**
 * Settles a completed Vault attempt response without clobbering a newer attempt
 * started for the same (accountId, projectId).
 */
export function settleVaultProvisioningAttempt(input: {
  attempts: VaultAttemptMap;
  attempt: VaultProvisioningAttempt;
  result: VaultAttemptResultLike;
  errorText?: string | null;
}): {
  outcome: 'succeeded' | 'uncertain' | 'rejected' | 'stale';
  retainedAttempt: VaultProvisioningAttempt | null;
  nextAttempts: VaultAttemptMap;
} {
  const key = makeVaultAttemptKey(input.attempt.accountId, input.attempt.projectId);
  const current = input.attempts[key];
  if (!current || current.attemptId !== input.attempt.attemptId) {
    return {
      outcome: 'stale',
      retainedAttempt: current ?? null,
      nextAttempts: input.attempts,
    };
  }

  if (input.result.ok) {
    const copy: Record<string, VaultProvisioningAttempt> = { ...input.attempts };
    delete copy[key];
    return {
      outcome: 'succeeded',
      retainedAttempt: null,
      nextAttempts: Object.freeze(copy),
    };
  }

  if (isUncertainVaultAttemptResult(input.result)) {
    const retained: VaultProvisioningAttempt = Object.freeze({
      ...current,
      uncertain: true,
      lastError: input.errorText ?? null,
    });
    return {
      outcome: 'uncertain',
      retainedAttempt: retained,
      nextAttempts: Object.freeze({ ...input.attempts, [key]: retained }),
    };
  }

  const copy: Record<string, VaultProvisioningAttempt> = { ...input.attempts };
  delete copy[key];
  return {
    outcome: 'rejected',
    retainedAttempt: null,
    nextAttempts: Object.freeze(copy),
  };
}

export function getPendingVaultAttempt(
  attempts: VaultAttemptMap,
  accountId: string,
  projectId: string,
): VaultProvisioningAttempt | null {
  if (!accountId || !projectId) return null;
  const key = makeVaultAttemptKey(accountId, projectId);
  const item = attempts[key];
  return item && item.accountId === accountId && item.projectId === projectId ? item : null;
}

export function persistVaultAttempt(
  storage: StorageLike | null | undefined,
  attempt: VaultProvisioningAttempt,
): void {
  if (!storage) return;
  try {
    const key = makeVaultAttemptStorageKey(attempt.accountId, attempt.projectId);
    storage.setItem(key, JSON.stringify(attempt));
  } catch {
    // Ignore storage quota/privacy mode failures; in-memory state still preserves attemptId.
  }
}

export function clearStoredVaultAttempt(
  storage: StorageLike | null | undefined,
  accountId: string,
  projectId: string,
  expectedAttemptId?: string,
): void {
  if (!storage) return;
  try {
    const key = makeVaultAttemptStorageKey(accountId, projectId);
    if (expectedAttemptId) {
      const raw = storage.getItem(key);
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as Partial<VaultProvisioningAttempt>;
        if (
          typeof parsed?.attemptId === 'string' &&
          VAULT_ATTEMPT_UUID_RE.test(parsed.attemptId) &&
          parsed.attemptId !== expectedAttemptId
        ) {
          return;
        }
      } catch {
        // Corrupt entry: fall through and remove it.
      }
    }
    storage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

export function loadStoredVaultAttempts(
  storage: StorageLike | null | undefined,
  accountId: string,
  projectIds: readonly string[],
): VaultAttemptMap {
  const result: Record<string, VaultProvisioningAttempt> = {};
  if (!storage || !accountId) return Object.freeze(result);
  for (const projectId of projectIds) {
    if (!projectId) continue;
    try {
      const raw = storage.getItem(makeVaultAttemptStorageKey(accountId, projectId));
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<VaultProvisioningAttempt>;
      if (
        parsed?.accountId !== accountId ||
        parsed?.projectId !== projectId ||
        typeof parsed?.attemptId !== 'string' ||
        !VAULT_ATTEMPT_UUID_RE.test(parsed.attemptId) ||
        typeof parsed?.recheck !== 'boolean' ||
        parsed?.uncertain !== true
      ) {
        continue;
      }
      const key = makeVaultAttemptKey(accountId, projectId);
      result[key] = Object.freeze({
        accountId,
        projectId,
        attemptId: parsed.attemptId,
        mode: parsed.recheck ? 'recheck' : 'create',
        recheck: parsed.recheck,
        uncertain: true,
        tries: Number.isInteger(parsed.tries) && (parsed.tries as number) >= 1 ? (parsed.tries as number) : 1,
        lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
        createdAt: typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt) ? parsed.createdAt : Date.now(),
      });
    } catch {
      // Ignore corrupt persisted entry.
    }
  }
  return Object.freeze(result);
}

/**
 * Distinguishes owner provisioning check states for UI rendering:
 * - 'hidden': viewer is not the Vault owner (never disclose owner probe history)
 * - 'unavailable': server query failed (never render as empty/never checked)
 * - 'never_checked': query succeeded with zero check rows
 * - 'available': query succeeded with one or more check rows
 */
export function getProvisioningChecksViewState(vault: {
  isOwner: boolean;
  provisioningChecks?: readonly unknown[] | null;
  provisioningChecksStatus?: ProvisioningChecksStatus;
}): 'hidden' | ProvisioningChecksStatus {
  if (!vault.isOwner) return 'hidden';
  if (vault.provisioningChecksStatus === 'unavailable' || vault.provisioningChecks === null) {
    return 'unavailable';
  }
  if (vault.provisioningChecksStatus === 'never_checked') {
    return 'never_checked';
  }
  if (Array.isArray(vault.provisioningChecks)) {
    return vault.provisioningChecks.length > 0 ? 'available' : 'never_checked';
  }
  return 'unavailable';
}
