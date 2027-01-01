import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export const M6_DISCOVERY_ROUTES: Set<string>;

export function createDiscoveryHttpHandler(
  options?: { authPool?: PostgresPool | null },
): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
