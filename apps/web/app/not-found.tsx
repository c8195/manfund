import Link from 'next/link';

export default function NotFoundPage() {
  return (
    <main className="mf-page">
      <div className="mf-card" style={{ maxWidth: 520, margin: '3rem auto', padding: '2rem' }}>
        <h1 style={{ marginTop: 0 }}>Page not found</h1>
        <p style={{ color: 'var(--mf-ink-muted)' }}>
          The page you requested does not exist or may have moved.
        </p>
        <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.25rem' }}>
          <Link href="/" className="mf-btn mf-btn-primary">
            Return home
          </Link>
          <Link href="/discover" className="mf-btn mf-btn-secondary">
            Explore projects
          </Link>
        </div>
      </div>
    </main>
  );
}
