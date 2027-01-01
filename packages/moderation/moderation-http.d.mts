import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export const M8_MODERATION_ROUTES: Set<string>;

export function createModerationHttpHandler(
  options?: { authPool?: PostgresPool | null },
): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
