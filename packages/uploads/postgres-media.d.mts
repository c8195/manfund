import type { PostgresPool } from '../../tools/postgres-readiness.mjs';
import type { ObjectStorageAdapter } from './object-storage.mjs';

export const M7_MEDIA_ROUTES: Set<string>;

export class MediaValidationError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, extra?: Record<string, unknown>);
}

export function postgresMedia(
  pool: PostgresPool | null | undefined,
  options?: {
    route: string;
    method: string;
    body?: Record<string, unknown>;
    token?: string;
    params?: URLSearchParams | Record<string, unknown>;
    headers?: Record<string, string | string[] | undefined>;
    objectStorage?: ObjectStorageAdapter | null;
  },
): Promise<[number, Record<string, unknown> | Buffer, Record<string, string>?]>;
