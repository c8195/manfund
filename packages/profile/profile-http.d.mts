import type { IncomingMessage, ServerResponse } from 'node:http';

export function createProfileHttpHandler(): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
