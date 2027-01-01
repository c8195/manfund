import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PostgresPool } from '../../tools/postgres-readiness.mjs';

export const M3_CHANNEL_ROUTES: Set<string>;

export function createChannelsHttpHandler(options?: { authPool?: PostgresPool | null }): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
