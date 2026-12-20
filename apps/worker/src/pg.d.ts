declare module 'pg' {
  export class Pool {
    constructor(config: Record<string, unknown>);
    on(event: string, listener: (...args: unknown[]) => void): this;
    connect(): Promise<{
      query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
      release: (destroy?: boolean) => void;
    }>;
    end(): Promise<void>;
  }
}
