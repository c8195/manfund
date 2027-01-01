import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export function createHiringHttpHandler(options?: {
  authPool?: PostgresPool | null;
  objectStorage?: unknown;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
