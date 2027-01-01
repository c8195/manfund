export interface SyncSafeLinkCursorOptions {
  cursor?: string | null;
}

export interface SyncSafeLinkCursorResult {
  cursor: string;
  previousCursor: string;
}

export function syncSafeLinkCursor(
  poolOrClient: unknown,
  opts?: SyncSafeLinkCursorOptions,
): Promise<SyncSafeLinkCursorResult>;
