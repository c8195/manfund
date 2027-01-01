export function computeRolloutBucket(flag: string, subjectId: string | null | undefined): number;

export class FeatureFlags {
  constructor(options: {
    config: Record<string, boolean> | null;
    environment: string;
    auditLog?: { append(entry: Record<string, unknown>): unknown } | null;
    rules?: Record<string, { enabled: boolean; rolloutPercent: number; targetActors?: string[]; targetGroups?: string[] }> | null;
  });
  setFlag(input: {
    actorId: string;
    isOperator: boolean;
    flag: string;
    enabled: boolean;
    reason?: string;
    rolloutPercent?: number | null;
    targetActors?: string[] | null;
    targetGroups?: string[] | null;
  }): boolean;
  canAccess(input: { flag: string; isAuthorized: boolean; actorId?: string | null; groups?: string[] }): boolean;
}

export function createPgFeatureFlagsStore(options: {
  pool: { query(sql: string, params?: unknown[]): Promise<{ rows?: Array<Record<string, unknown>> }> } | null;
  environment?: string;
  ttlMs?: number;
  nowFn?: () => number;
}): {
  getEvaluator(opts?: { forceRefresh?: boolean }): Promise<FeatureFlags>;
  canAccess(input: { flag: string; isAuthorized: boolean; actorId?: string | null; groups?: string[] }): Promise<boolean>;
  invalidate(): void;
};
