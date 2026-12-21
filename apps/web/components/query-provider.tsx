'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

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

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() =>
    typeof window === 'undefined'
      ? makeQueryClient()
      : (browserQueryClient ?? (browserQueryClient = makeQueryClient())),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
