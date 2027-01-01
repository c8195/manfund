'use client';

import { useEffect } from 'react';

export default function GlobalError({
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
        name: error?.name || 'GlobalError',
        message: String(error?.message || 'Root layout error').slice(0, 512),
        route: typeof window !== 'undefined' ? window.location.pathname : '/',
        digest: error?.digest,
      }),
      keepalive: true,
    }).catch(() => {});
  }, [error]);

  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0, padding: '3rem 1.5rem', background: '#f5f5f7', color: '#1d1d1f' }}>
        <main role="alert" style={{ maxWidth: 520, margin: '0 auto', background: '#fff', borderRadius: 12, padding: '2rem', border: '1px solid #d2d2d7' }}>
          <h1 style={{ marginTop: 0 }}>Unable to load MAN-FUND</h1>
          <p style={{ color: '#5b6661' }}>
            A root application error occurred. A redacted diagnostic event has been recorded.
          </p>
          {error?.digest ? (
            <p style={{ fontSize: '0.85rem', color: '#5b6661' }}>
              Reference ID: <code>{error.digest}</code>
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => reset()}
            style={{ padding: '0.6rem 1.2rem', borderRadius: 8, border: 'none', background: '#0f3d2e', color: '#fff', cursor: 'pointer' }}
          >
            Reload application
          </button>
        </main>
      </body>
    </html>
  );
}
