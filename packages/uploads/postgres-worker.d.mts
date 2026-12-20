export function processNextUpload(
  pool: {
    connect: () => Promise<{
      query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
      release: (destroy?: boolean) => void;
    }>;
  },
  scanner?: (bytes: Buffer) => Promise<'CLEAN' | 'MALWARE' | 'UNAVAILABLE'>,
): Promise<{ status: string; id?: string }>;
