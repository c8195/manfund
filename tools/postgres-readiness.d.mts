export interface PostgresPool {
  connect(): Promise<{
    query(sql: string): Promise<{ rows: Array<{ ok?: number }> }>;
    release(discard?: boolean): void;
  }>;
  end(): Promise<void>;
  on?(event: 'error', listener: () => void): unknown;
  removeListener?(event: 'error', listener: () => void): unknown;
}

export function postgresReadiness(pool: PostgresPool): (signal: AbortSignal) => Promise<boolean>;
