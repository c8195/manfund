import { shouldClearPersistedDraft } from './inquiry-messages.ts';

export const LEGACY_INQUIRY_DRAFT_PREFIX = 'mf_msg_draft_';
export const INQUIRY_DRAFT_PREFIX = 'mf_inq_draft_v2';
export const INQUIRY_DRAFT_SCHEMA_VERSION = 2;
export const INQUIRY_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_INQUIRY_DRAFT_LENGTH = 2000;

const ALLOWED_RECORD_KEYS = new Set([
  'schemaVersion',
  'ownerId',
  'applicationId',
  'text',
  'version',
  'updatedAt',
  'expiresAt',
]);

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface InquiryDraftRecord {
  readonly schemaVersion: 2;
  readonly ownerId: string;
  readonly applicationId: string;
  readonly text: string;
  readonly version: number;
  readonly updatedAt: number;
  readonly expiresAt: number;
}

export type DraftConflictKind = 'modified' | 'removed';

export interface DraftConflict {
  readonly kind: DraftConflictKind;
  readonly remoteText: string | null;
  readonly remoteVersion: number | null;
  readonly remoteUpdatedAt: number | null;
}

export type ReadDraftResult =
  | { readonly status: 'ok'; readonly record: InquiryDraftRecord }
  | { readonly status: 'missing' }
  | {
    readonly status:
      | 'expired'
      | 'invalid'
      | 'owner_mismatch'
      | 'resource_mismatch'
      | 'unauthorized'
      | 'unavailable';
  };

export type SaveDraftResult =
  | {
    readonly ok: true;
    readonly record: InquiryDraftRecord | null;
    readonly removed: boolean;
    readonly persisted: true;
  }
  | {
    readonly ok: false;
    readonly reason: 'invalid_scope' | 'invalid_text' | 'unauthorized' | 'storage_unavailable' | 'conflict';
    readonly conflict?: DraftConflict;
  };

export type DraftStorageResolution =
  | { readonly action: 'ignore' }
  | { readonly action: 'clear'; readonly nextVersion: 0 }
  | { readonly action: 'sync_version'; readonly nextVersion: number }
  | { readonly action: 'conflict'; readonly conflict: DraftConflict };

function isValidScopeSegment(value: string | null | undefined): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value || trimmed.length > 160) return false;
  return !/[\u0000-\u001f\u007f]/.test(trimmed);
}

/**
 * Returns true for legacy unpartitioned inquiry draft keys (`mf_msg_draft_*`).
 * Legacy drafts are ambiguous on shared browsers and must never be migrated or hydrated.
 */
export function isLegacyInquiryDraftKey(key: string | null | undefined): boolean {
  return typeof key === 'string' && key.startsWith(LEGACY_INQUIRY_DRAFT_PREFIX);
}

/**
 * Builds an account- and application-partitioned v2 storage key.
 * Uses a distinct prefix (`mf_inq_draft_v2:`) so it never collides with legacy `mf_msg_draft_*` keys.
 */
export function makeInquiryDraftKey(
  accountId: string | null | undefined,
  applicationId: string | null | undefined,
): string | null {
  if (!isValidScopeSegment(accountId) || !isValidScopeSegment(applicationId)) {
    return null;
  }
  return `${INQUIRY_DRAFT_PREFIX}:${encodeURIComponent(accountId)}:${encodeURIComponent(applicationId)}`;
}

/**
 * Safely acquires `window.localStorage` without throwing in private browsing or locked-down contexts.
 */
export function getLocalStorageSafe(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    const store = window.localStorage;
    if (
      !store ||
      typeof store.getItem !== 'function' ||
      typeof store.setItem !== 'function' ||
      typeof store.removeItem !== 'function'
    ) {
      return null;
    }
    return store;
  } catch {
    return null;
  }
}

/**
 * Validates and parses a serialized v2 inquiry draft record.
 * Enforces strict schema allowlist, exact owner/resource binding, version positivity, and expiry.
 */
export function parseInquiryDraftRecord(
  raw: string | null,
  expected: { accountId: string; applicationId: string; now?: number },
): ReadDraftResult {
  if (raw === null) return { status: 'missing' };
  if (typeof raw !== 'string' || !raw.trim()) return { status: 'invalid' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: 'invalid' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { status: 'invalid' };
  }
  const obj = parsed as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    if (!ALLOWED_RECORD_KEYS.has(k)) return { status: 'invalid' };
  }
  if (obj.schemaVersion !== INQUIRY_DRAFT_SCHEMA_VERSION) return { status: 'invalid' };
  if (typeof obj.ownerId !== 'string' || !isValidScopeSegment(obj.ownerId)) {
    return { status: 'invalid' };
  }
  if (obj.ownerId !== expected.accountId) return { status: 'owner_mismatch' };
  if (typeof obj.applicationId !== 'string' || !isValidScopeSegment(obj.applicationId)) {
    return { status: 'invalid' };
  }
  if (obj.applicationId !== expected.applicationId) return { status: 'resource_mismatch' };
  if (typeof obj.text !== 'string' || obj.text.length === 0 || obj.text.length > MAX_INQUIRY_DRAFT_LENGTH) {
    return { status: 'invalid' };
  }
  if (typeof obj.version !== 'number' || !Number.isSafeInteger(obj.version) || obj.version < 1) {
    return { status: 'invalid' };
  }
  if (
    typeof obj.updatedAt !== 'number' ||
    !Number.isFinite(obj.updatedAt) ||
    typeof obj.expiresAt !== 'number' ||
    !Number.isFinite(obj.expiresAt) ||
    obj.expiresAt <= obj.updatedAt
  ) {
    return { status: 'invalid' };
  }
  const now = expected.now ?? Date.now();
  if (now >= obj.expiresAt) {
    return { status: 'expired' };
  }
  return {
    status: 'ok',
    record: Object.freeze({
      schemaVersion: INQUIRY_DRAFT_SCHEMA_VERSION,
      ownerId: obj.ownerId,
      applicationId: obj.applicationId,
      text: obj.text,
      version: obj.version,
      updatedAt: obj.updatedAt,
      expiresAt: obj.expiresAt,
    }),
  };
}

function safeRemoveKey(storage: StorageLike | null, key: string): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads an inquiry draft strictly scoped to an authorized `(accountId, applicationId)`.
 * Never reads or migrates legacy unpartitioned keys. Removes corrupt/expired/mismatched slots.
 */
export function readInquiryDraft(
  storage: StorageLike | null | undefined,
  opts: {
    accountId: string | null | undefined;
    applicationId: string | null | undefined;
    authorized: boolean;
    now?: number;
  },
): ReadDraftResult {
  if (!opts.authorized) return { status: 'unauthorized' };
  const key = makeInquiryDraftKey(opts.accountId, opts.applicationId);
  if (!key) return { status: 'unauthorized' };
  if (!storage) return { status: 'unavailable' };
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return { status: 'unavailable' };
  }
  const result = parseInquiryDraftRecord(raw, {
    accountId: opts.accountId!,
    applicationId: opts.applicationId!,
    now: opts.now,
  });
  if (
    result.status === 'expired' ||
    result.status === 'invalid' ||
    result.status === 'owner_mismatch' ||
    result.status === 'resource_mismatch'
  ) {
    safeRemoveKey(storage, key);
  }
  return result;
}

/**
 * Saves (or removes when empty) a versioned, expiring inquiry draft with optimistic concurrency.
 * Rejects stale writes unless `force: true` is explicitly chosen after conflict resolution.
 */
export function saveInquiryDraft(
  storage: StorageLike | null | undefined,
  opts: {
    accountId: string | null | undefined;
    applicationId: string | null | undefined;
    authorized: boolean;
    text: string;
    baseVersion: number;
    force?: boolean;
    now?: number;
    ttlMs?: number;
  },
): SaveDraftResult {
  if (!opts.authorized) return { ok: false, reason: 'unauthorized' };
  const key = makeInquiryDraftKey(opts.accountId, opts.applicationId);
  if (!key) return { ok: false, reason: 'invalid_scope' };
  if (typeof opts.text !== 'string' || opts.text.length > MAX_INQUIRY_DRAFT_LENGTH) {
    return { ok: false, reason: 'invalid_text' };
  }
  if (!storage) return { ok: false, reason: 'storage_unavailable' };

  const now = opts.now ?? Date.now();
  const ttlMs = typeof opts.ttlMs === 'number' && Number.isFinite(opts.ttlMs) && opts.ttlMs > 0
    ? opts.ttlMs
    : INQUIRY_DRAFT_TTL_MS;
  const baseVersion = Number.isSafeInteger(opts.baseVersion) && opts.baseVersion >= 0 ? opts.baseVersion : 0;

  let existingRaw: string | null;
  try {
    existingRaw = storage.getItem(key);
  } catch {
    return { ok: false, reason: 'storage_unavailable' };
  }
  const existing = parseInquiryDraftRecord(existingRaw, {
    accountId: opts.accountId!,
    applicationId: opts.applicationId!,
    now,
  });

  if (existing.status === 'ok') {
    if (!opts.force && existing.record.version > baseVersion && existing.record.text !== opts.text) {
      return {
        ok: false,
        reason: 'conflict',
        conflict: Object.freeze({
          kind: 'modified',
          remoteText: existing.record.text,
          remoteVersion: existing.record.version,
          remoteUpdatedAt: existing.record.updatedAt,
        }),
      };
    }
    if (opts.text === '') {
      if (!safeRemoveKey(storage, key)) {
        return { ok: false, reason: 'storage_unavailable' };
      }
      return { ok: true, record: null, removed: true, persisted: true };
    }
    if (existing.record.version === baseVersion && existing.record.text === opts.text) {
      return { ok: true, record: existing.record, removed: false, persisted: true };
    }
  } else {
    if (opts.text === '') {
      if (!safeRemoveKey(storage, key)) {
        return { ok: false, reason: 'storage_unavailable' };
      }
      return { ok: true, record: null, removed: true, persisted: true };
    }
    if (!opts.force && existing.status === 'missing' && baseVersion > 0) {
      return {
        ok: false,
        reason: 'conflict',
        conflict: Object.freeze({
          kind: 'removed',
          remoteText: null,
          remoteVersion: null,
          remoteUpdatedAt: null,
        }),
      };
    }
  }

  const nextVersion = existing.status === 'ok'
    ? Math.max(existing.record.version, baseVersion) + 1
    : baseVersion + 1;
  const record: InquiryDraftRecord = Object.freeze({
    schemaVersion: INQUIRY_DRAFT_SCHEMA_VERSION,
    ownerId: opts.accountId!,
    applicationId: opts.applicationId!,
    text: opts.text,
    version: nextVersion,
    updatedAt: now,
    expiresAt: now + ttlMs,
  });

  try {
    storage.setItem(key, JSON.stringify(record));
  } catch {
    return { ok: false, reason: 'storage_unavailable' };
  }
  return { ok: true, record, removed: false, persisted: true };
}

/**
 * Removes only the partitioned v2 draft key for `(accountId, applicationId)`.
 * Never removes legacy keys or another user's draft key.
 */
export function removeInquiryDraft(
  storage: StorageLike | null | undefined,
  opts: { accountId: string | null | undefined; applicationId: string | null | undefined },
): boolean {
  const key = makeInquiryDraftKey(opts.accountId, opts.applicationId);
  if (!key || !storage) return false;
  return safeRemoveKey(storage, key);
}

/**
 * On HTTP 403 (e.g. revoked delegate), purge that account's cached draft for the application.
 * On HTTP 401 (expired session), preserve the partitioned draft for recovery after fresh auth.
 */
export function purgeDraftOnAuthFailure(
  storage: StorageLike | null | undefined,
  opts: {
    accountId: string | null | undefined;
    applicationId: string | null | undefined;
    status: number;
  },
): boolean {
  if (opts.status !== 403) return false;
  return removeInquiryDraft(storage, opts);
}

/**
 * Evaluates a cross-tab `storage` event against live composer refs (never stale closures).
 * Handles update events, single-key removal (`newValue === null`), and full `clear()` (`key === null`).
 */
export function resolveDraftStorageEvent(
  event: { key: string | null; newValue: string | null; oldValue: string | null },
  ctx: {
    accountId: string | null | undefined;
    applicationId: string | null | undefined;
    authorized: boolean;
    currentText: string;
    currentVersion: number;
    now?: number;
  },
): DraftStorageResolution {
  if (!ctx.authorized) return { action: 'ignore' };
  const expectedKey = makeInquiryDraftKey(ctx.accountId, ctx.applicationId);
  if (!expectedKey) return { action: 'ignore' };
  if (event.key !== null && event.key !== expectedKey) return { action: 'ignore' };

  // Removal event (single-key removeItem or storage.clear()).
  if (event.newValue === null) {
    if (ctx.currentText.length > 0) {
      return {
        action: 'conflict',
        conflict: Object.freeze({
          kind: 'removed',
          remoteText: null,
          remoteVersion: null,
          remoteUpdatedAt: null,
        }),
      };
    }
    return { action: 'clear', nextVersion: 0 };
  }

  // If `key === null` with non-null `newValue` (malformed synthetic event), ignore.
  if (event.key === null) return { action: 'ignore' };

  const parsed = parseInquiryDraftRecord(event.newValue, {
    accountId: ctx.accountId!,
    applicationId: ctx.applicationId!,
    now: ctx.now,
  });
  if (parsed.status !== 'ok') return { action: 'ignore' };

  if (parsed.record.text === ctx.currentText) {
    return {
      action: 'sync_version',
      nextVersion: Math.max(ctx.currentVersion, parsed.record.version),
    };
  }
  return {
    action: 'conflict',
    conflict: Object.freeze({
      kind: 'modified',
      remoteText: parsed.record.text,
      remoteVersion: parsed.record.version,
      remoteUpdatedAt: parsed.record.updatedAt,
    }),
  };
}

/**
 * Only clear the persisted v2 draft after send ack if revision, draft version, and stored text all match.
 */
export function shouldClearDraftRecordAfterSend(opts: {
  currentRevision: number;
  sentRevision: number;
  sentDraftVersion: number | null;
  storedResult: ReadDraftResult;
  sentRawValue: string;
}): boolean {
  if (opts.storedResult.status !== 'ok') return false;
  if (opts.sentDraftVersion === null || opts.storedResult.record.version !== opts.sentDraftVersion) {
    return false;
  }
  return shouldClearPersistedDraft({
    currentRevision: opts.currentRevision,
    sentRevision: opts.sentRevision,
    currentStoredValue: opts.storedResult.record.text,
    sentRawValue: opts.sentRawValue,
  });
}
