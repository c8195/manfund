export const SCROLL_STORAGE_PREFIX = 'mf_scroll_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function normalizeSegment(value: string | null | undefined, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

export function makeScrollStorageKey(
  accountId: string | null | undefined,
  scrollKey: string,
): string {
  const accountSegment = normalizeSegment(accountId, 'anon');
  const keySegment = normalizeSegment(scrollKey, 'default');
  return `${SCROLL_STORAGE_PREFIX}:${accountSegment}:${keySegment}`;
}

export function getSessionStorageSafe(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function readScrollOffset(
  storage: StorageLike | null | undefined,
  accountId: string | null | undefined,
  scrollKey: string,
): number {
  if (!storage) return 0;
  try {
    const raw = storage.getItem(makeScrollStorageKey(accountId, scrollKey));
    if (raw === null) return 0;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return Math.round(parsed);
  } catch {
    return 0;
  }
}

export function writeScrollOffset(
  storage: StorageLike | null | undefined,
  accountId: string | null | undefined,
  scrollKey: string,
  offset: number,
): void {
  if (!storage) return;
  if (typeof offset !== 'number' || !Number.isFinite(offset)) return;
  const clamped = Math.max(0, Math.round(offset));
  try {
    storage.setItem(makeScrollStorageKey(accountId, scrollKey), String(clamped));
  } catch {
    // Ignore quota or private-browsing storage errors
  }
}

export function clearScrollOffset(
  storage: StorageLike | null | undefined,
  accountId: string | null | undefined,
  scrollKey: string,
): void {
  if (!storage) return;
  try {
    storage.removeItem(makeScrollStorageKey(accountId, scrollKey));
  } catch {
    // Ignore storage errors
  }
}
