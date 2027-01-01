export interface WorkerHealthServerOptions {
  host?: string;
  port?: number;
  getStatus?: () => Record<string, unknown>;
  isHealthy?: ((status: Record<string, unknown>) => boolean) | null;
  isReady?: ((status: Record<string, unknown>) => boolean) | null;
  logger?: {
    log(level: string, event: string, data?: Record<string, unknown>): unknown;
  } | null;
}

export interface WorkerHealthServer {
  readonly port: number;
  start(): Promise<{ host: string; port: number; url: string }>;
  close(): Promise<void>;
}

export function createWorkerHealthServer(options?: WorkerHealthServerOptions): WorkerHealthServer;
