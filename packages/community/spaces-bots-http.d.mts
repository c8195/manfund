import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export const M9_SPACES_BOTS_ROUTES: Set<string>;

export function createSpacesBotsHttpHandler(options?: {
  authPool?: PostgresPool | null;
  dnsLookup?: (...args: unknown[]) => Promise<unknown>;
  testLoopbackTransport?: unknown;
  executeSlashRequest?: (opts?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
