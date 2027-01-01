import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export const SANDBOX_ROUTES: Set<string>;
export function createSandboxHttpHandler(options?: {
  authPool?: PostgresPool | null;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
