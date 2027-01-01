import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export const M5_ARTICLE_ROUTES: Set<string>;

export function createArticlesHttpHandler(
  options?: { authPool?: PostgresPool | null },
): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
