import type { IncomingMessage, ServerResponse } from 'node:http';

export function createAuthHttpHandler(options?: {
  authPool?: import('../../tools/postgres-readiness.mjs').PostgresPool | null;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
