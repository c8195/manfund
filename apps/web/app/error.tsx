'use client';

import { useEffect } from 'react';
import Link from 'next/link';

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    void fetch('/api/error-report', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: error?.name || 'RouteError',
        message: String(error?.message || 'Unexpected page error').slice(0, 512),
        route: typeof window !== 'undefined' ? window.location.pathname : '/',
        digest: error?.digest,
      }),
      keepalive: true,
    }).catch(() => {});
  }, [error]);

  return (
    <main className="mf-page" role="alert" aria-live="assertive">
      <div className="mf-card" style={{ maxWidth: 560, margin: '3rem auto', padding: '2rem' }}>
        <h1 style={{ marginTop: 0 }}>Something went wrong</h1>
        <p style={{ color: 'var(--mf-ink-muted)' }}>
          We captured a redacted diagnostic event and kept your session intact. Try reloading this view or return home.
        </p>
        {error?.digest ? (
          <p style={{ fontSize: '0.85rem', color: 'var(--mf-ink-muted)' }}>
            Reference ID: <code>{error.digest}</code>
          </p>
        ) : null}
        <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.25rem' }}>
          <button type="button" className="mf-btn mf-btn-primary" onClick={() => reset()}>
            Try again
          </button>
          <Link href="/" className="mf-btn mf-btn-secondary">
            Go home
          </Link>
        </div>
      </div>
    </main>
  );
}
