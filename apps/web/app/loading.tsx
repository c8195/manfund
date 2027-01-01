export default function AppLoading() {
  return (
    <main className="mf-page" aria-busy="true" aria-label="Loading page">
      <div className="mf-card" style={{ maxWidth: 720, margin: '2rem auto', padding: '1.5rem' }}>
        <div className="mf-skeleton" style={{ height: 24, width: '40%', marginBottom: 16 }} />
        <div className="mf-skeleton" style={{ height: 14, width: '85%', marginBottom: 10 }} />
        <div className="mf-skeleton" style={{ height: 14, width: '70%' }} />
      </div>
    </main>
  );
}
