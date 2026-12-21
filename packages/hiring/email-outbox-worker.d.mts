export function createLoopbackSmtpTransport(opts?: { host?: string; port?: number }): {
  sendMail(mail: Record<string, unknown>): Promise<unknown>;
  close(): void;
};

export function processNextEmailOutbox(
  workerPool: unknown,
  transport: { sendMail(mail: Record<string, unknown>): Promise<unknown> },
  opts?: { maxAttempts?: number; leaseSeconds?: number },
): Promise<{
  processed: boolean;
  eventId?: string;
  status?: 'SENT' | 'PENDING' | 'POISON';
  deduplicated?: boolean;
  errorCode?: string;
}>;
