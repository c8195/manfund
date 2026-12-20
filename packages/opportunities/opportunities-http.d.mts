import type { IncomingMessage, ServerResponse } from 'node:http';

export function createOpportunitiesHttpHandler(options?: {
  authPool?: import('../../tools/postgres-readiness.mjs').PostgresPool | null;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
