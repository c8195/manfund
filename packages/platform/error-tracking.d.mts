export interface ParsedErrorTrackerDsn {
  protocol: string;
  host: string;
  hostname: string;
  publicKey: string;
  projectId: string;
  envelopeUrl: string;
}

export interface ErrorTrackerResult {
  captured: boolean;
  deduplicated?: boolean;
  delivered?: string;
  reason?: string;
  status?: number;
  eventId: string;
}

export function parseErrorTrackerDsn(dsn: unknown): ParsedErrorTrackerDsn | null;
export function formatSentryEnvelope(dsnInfo: ParsedErrorTrackerDsn, event: Record<string, unknown>): string;
export function createErrorTracker(options?: {
  service?: string;
  dsn?: string;
  mode?: string;
  maxLocalEvents?: number;
  dedupeWindowMs?: number;
  allowedHosts?: string[];
  fetchImpl?: typeof globalThis.fetch;
  knownSecrets?: string[];
  nowFn?: () => number;
}): {
  captureException(error: unknown, ctx?: {
    service?: string;
    traceId?: string;
    level?: string;
    route?: string;
    tags?: Record<string, unknown>;
    extra?: Record<string, unknown>;
  }): Promise<ErrorTrackerResult>;
  getLocalEvents(): Array<Record<string, unknown>>;
  getStats(): { buffered: number; suppressedDuplicates: number; hasRemoteDsn: boolean };
  clear(): void;
};

export const sharedErrorTracker: ReturnType<typeof createErrorTracker>;
