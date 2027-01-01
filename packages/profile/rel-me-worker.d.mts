export function isPublicIpAddress(ip: string): boolean;

export function extractRelMeMatch(
  html: string,
  pageUrl: string,
  expectedProfileUrls: string[],
): string | null;

export function fetchAndVerifyRelMe(opts: {
  url: string;
  expectedProfileUrls?: string[];
  dnsLookup?: (
    hostname: string,
    options: { all: true; verbatim: true },
  ) => Promise<Array<{ address: string; family: number }>>;
  testLoopbackTransport?: unknown;
  maxRedirects?: number;
  maxBytes?: number;
  timeoutMs?: number;
}): Promise<
  | { ok: true; matchedHref: string; finalUrl: string }
  | { ok: false; transient: boolean; reason: string; retryAfterSeconds?: number }
>;

export function processNextRelMeLink(
  poolOrClient: unknown,
  opts?: {
    expectedBaseUrl?: string;
    expectedProfileUrls?: string[];
    dnsLookup?: (
      hostname: string,
      options: { all: true; verbatim: true },
    ) => Promise<Array<{ address: string; family: number }>>;
    testLoopbackTransport?: unknown;
    maxRedirects?: number;
    maxBytes?: number;
    timeoutMs?: number;
    maxAttempts?: number;
  },
): Promise<{
  processed: boolean;
  linkId?: string;
  status: string;
  reason?: string | null;
  matchedHref?: string | null;
}>;
