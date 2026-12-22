'use client';

import { MapPin, Package, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface ListingRow {
  id: string; resource_type: string; title: string; description: string;
  region: string; privacy_safe_area: string; inventory_state: string; off_platform_disclaimer: string;
}

export default function MarketplacePage() {
  const { account } = useAuth();
  const [listings, setListings] = useState<ListingRow[]>([]);
  const [regionFilter, setRegionFilter] = useState('');
  const [title, setTitle] = useState('');
  const [resourceType, setResourceType] = useState('EQUIPMENT');
  const [region, setRegion] = useState('Hyderabad');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const q = regionFilter.trim() ? `?region=${encodeURIComponent(regionFilter.trim())}` : '';
    const res = await apiFetch<{ listings: ListingRow[] }>(`marketplace/search${q}`);
    if (res.ok) setListings(res.data.listings ?? []);
  }, [regionFilter]);

  useEffect(() => { void load(); }, [load]);

  async function createDraft(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setNotice(null);
    const res = await apiFetch('marketplace/listings', { method: 'POST', body: { resourceType, title, region } });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setTitle('');
    setNotice({ tone: 'success', text: 'Draft saved. No prices required and no payments handled on-platform.' });
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Phase L2 · Introductions-Only Marketplace (MF-101 – MF-118)</p>
          <h1 className="mf-h1">Locations, equipment &amp; services</h1>
          <p className="mf-lead">No mandatory published prices, no checkout, and no payment custody. Holds prevent overlapping dates safely; contact sharing is consent-gated.</p>
        </div>
        <Badge tone="warning"><ShieldAlert size={12} /> Off-platform terms only</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <div className="mf-row" style={{ gap: '0.5rem' }}>
        <input className="mf-input" placeholder="Filter by region (e.g. Hyderabad)" value={regionFilter} onChange={e => setRegionFilter(e.target.value)} />
        <button type="button" className="mf-btn mf-btn-secondary" onClick={() => void load()}>Search</button>
      </div>
      <div className="mf-grid-2">
        <div className="mf-stack">
          {listings.length === 0 ? (
            <div className="mf-card"><p className="mf-muted" style={{ margin: 0 }}>No published resource listings match yet.</p></div>
          ) : listings.map(l => (
            <div key={l.id} className="mf-card mf-stack-sm">
              <div className="mf-row-between"><strong>{l.title}</strong><Badge tone="info">{l.inventory_state}</Badge></div>
              <div className="mf-muted"><Package size={13} /> {l.resource_type} · <MapPin size={13} /> {l.region}{l.privacy_safe_area ? ` (${l.privacy_safe_area})` : ''}</div>
              <p className="mf-hint" style={{ margin: 0 }}>{l.off_platform_disclaimer}</p>
            </div>
          ))}
        </div>
        {account && (
          <form className="mf-card mf-stack" onSubmit={createDraft}>
            <h2 className="mf-h2">List a resource (draft)</h2>
            <Field htmlFor="mk-type" label="Resource type">
              <select id="mk-type" className="mf-select" value={resourceType} onChange={e => setResourceType(e.target.value)}>
                {['LOCATION', 'EQUIPMENT', 'VEHICLE', 'PROP', 'SERVICE'].map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
            <Field htmlFor="mk-title" label="Title"><input id="mk-title" className="mf-input" value={title} onChange={e => setTitle(e.target.value)} required /></Field>
            <Field htmlFor="mk-region" label="Region"><input id="mk-region" className="mf-input" value={region} onChange={e => setRegion(e.target.value)} required /></Field>
            <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Save listing draft</button>
          </form>
        )}
      </div>
    </div>
  );
}
