import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export const M7_MEDIA_ROUTES: Set<string>;

export function readMediaBinaryBody(req: IncomingMessage, maxBytes?: number): Promise<Buffer>;
export function readMediaJsonBody(req: IncomingMessage, maxBytes?: number): Promise<unknown>;

export function createMediaHttpHandler(
  options?: { authPool?: PostgresPool | null; objectStorage?: unknown },
): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
