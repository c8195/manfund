import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export function createEngagementsHttpHandler(options?: {
  authPool?: PostgresPool | null;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
