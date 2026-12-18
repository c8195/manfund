export function healthHandler(probe?: (signal: AbortSignal) => Promise<boolean>): (
  req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse
) => Promise<void>;
