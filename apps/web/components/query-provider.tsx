'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo, type ReactNode } from 'react';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Always favor fresh server-authoritative data across accounts & tabs.
        staleTime: 15_000,
        refetchOnWindowFocus: true,
        retry: 1,
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

export function getBrowserQueryClient(): QueryClient | undefined {
  if (typeof window === 'undefined') return undefined;
  if (!browserQueryClient) browserQueryClient = makeQueryClient();
  return browserQueryClient;
}

export function clearAccountQueryCache() {
  browserQueryClient?.clear();
}

export function resetAccountQueryClient(): QueryClient {
  browserQueryClient?.clear();
  browserQueryClient = makeQueryClient();
  return browserQueryClient;
}

export function QueryProvider({ children, accountKey = 'signed-out' }: { children: ReactNode; accountKey?: string }) {
  const client = useMemo(() => {
    if (typeof window === 'undefined') return makeQueryClient();
    browserQueryClient?.clear();
    browserQueryClient = makeQueryClient();
    return browserQueryClient;
    // Intentionally recreate a fresh QueryClient whenever accountKey changes (zero cross-account cache bleed).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountKey]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined') {
        client.clear();
      }
    };
  }, [client]);

  return (
    <QueryClientProvider key={accountKey} client={client}>
      {children}
    </QueryClientProvider>
  );
}
