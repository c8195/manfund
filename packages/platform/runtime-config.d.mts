import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export type RuntimeProfile = 'local-synthetic' | 'test-disposable' | 'staging' | 'pilot' | 'production';

export const RUNTIME_PROFILES: readonly RuntimeProfile[];
export const SCHEMA_COMPATIBILITY: Readonly<{ min: number; expected: number; max: number }>;

export interface RuntimeConfigReport {
  ok: boolean;
  profile: string;
  isRelease: boolean;
  sandboxEnabled: boolean;
  syntheticEmailAllowed: boolean;
  schemaCompatibility: Readonly<{ min: number; expected: number; max: number }>;
  dependencies: {
    storageConfigured: boolean;
    emailConfigured: boolean;
    mailMode: string;
  };
  warnings: string[];
  errors: string[];
}

export function containsSyntheticDatabase(raw: unknown): boolean;
export function normalizeRuntimeProfile(env?: NodeJS.ProcessEnv | Record<string, string | undefined>): string;
export function isReleaseProfile(env?: NodeJS.ProcessEnv | Record<string, string | undefined>): boolean;
export function databaseIdentityGuardSql(
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>,
  options?: { spaced?: boolean },
): string;
export function isSandboxEnabled(env?: NodeJS.ProcessEnv | Record<string, string | undefined>): boolean;
export function validateRuntimeConfig(env?: NodeJS.ProcessEnv | Record<string, string | undefined>): RuntimeConfigReport;
export function createSchemaCompatibleReadiness(
  pool: PostgresPool,
  compat?: Readonly<{ min: number; expected: number; max: number }>,
): (signal: AbortSignal) => Promise<boolean>;
