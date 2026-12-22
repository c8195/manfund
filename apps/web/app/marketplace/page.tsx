'use client';

import { CalendarClock, Flag, MapPin, MessageSquare, Package, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface ListingRow {
  id: string; owner_id?: string; resource_type: string; title: string; description: string;
  region: string; privacy_safe_area: string; status?: string; inventory_state: string; off_platform_disclaimer: string;
}
interface EnquiryRow {
  id: string; listing_id: string; requester_id: string; owner_id: string; message: string;
  is_in_kind_sponsorship: boolean; contact_consent_email: boolean; contact_consent_phone: boolean;
  status: string; response_note: string | null;
}

export default function MarketplacePage() {
  const { account } = useAuth();
  const [publicListings, setPublicListings] = useState<ListingRow[]>([]);
  const [myListings, setMyListings] = useState<ListingRow[]>([]);
  const [enquiries, setEnquiries] = useState<EnquiryRow[]>([]);
  const [regionFilter, setRegionFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [title, setTitle] = useState('');
  const [resourceType, setResourceType] = useState('EQUIPMENT');
  const [region, setRegion] = useState('Hyderabad');
  const [area, setArea] = useState('');
  const [description, setDescription] = useState('');

  const [holdListingId, setHoldListingId] = useState('');
  const [holdStart, setHoldStart] = useState('2026-12-26T09:00');
  const [holdEnd, setHoldEnd] = useState('2026-12-27T18:00');
  const [holdTtl, setHoldTtl] = useState(24);

  const [enqListingId, setEnqListingId] = useState('');
  const [enqMsg, setEnqMsg] = useState('');
  const [enqInKind, setEnqInKind] = useState(false);
  const [enqConsentEmail, setEnqConsentEmail] = useState(false);
  const [enqConsentPhone, setEnqConsentPhone] = useState(false);
  const [respNote, setRespNote] = useState('');

  const [dispListingId, setDispListingId] = useState('');
  const [dispReason, setDispReason] = useState('');

  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (regionFilter.trim()) qs.set('region', regionFilter.trim());
    if (typeFilter) qs.set('type', typeFilter);
    const pubRes = await apiFetch<{ listings: ListingRow[] }>(`marketplace/search${qs.toString() ? `?${qs}` : ''}`);
    if (pubRes.ok) {
      setPublicListings(pubRes.data.listings ?? []);
      if (!enqListingId && pubRes.data.listings?.[0]?.id) setEnqListingId(pubRes.data.listings[0].id);
      if (!holdListingId && pubRes.data.listings?.[0]?.id) setHoldListingId(pubRes.data.listings[0].id);
    }
    if (account) {
      const [mineRes, enqRes] = await Promise.all([
        apiFetch<{ listings: ListingRow[] }>('marketplace/listings'),
        apiFetch<{ enquiries: EnquiryRow[] }>('marketplace/enquiries'),
      ]);
      if (mineRes.ok) setMyListings(mineRes.data.listings ?? []);
      if (enqRes.ok) setEnquiries(enqRes.data.enquiries ?? []);
    }
  }, [account, regionFilter, typeFilter, enqListingId, holdListingId]);

  useEffect(() => { void load(); }, [load]);

  async function createDraft(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('marketplace/listings', {
      method: 'POST', body: { resourceType, title, region, privacySafeArea: area, description },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setTitle(''); setArea(''); setDescription('');
    await load();
    setNotice({ tone: 'success', text: 'Draft saved. No mandatory prices and no on-platform payments.' });
  }

  async function transition(listingId: string, nextStatus: string, inventoryState?: string) {
    setBusy(true); setNotice(null);
    const res = await apiFetch('marketplace/listings/transition', {
      method: 'POST', body: { listingId, nextStatus, inventoryState },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    await load();
    setNotice({ tone: 'success', text: `Listing updated to ${nextStatus}${inventoryState ? ` / ${inventoryState}` : ''}.` });
  }

  async function placeHold(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('marketplace/holds', {
      method: 'POST',
      body: { listingId: holdListingId, startIso: new Date(holdStart).toISOString(), endIso: new Date(holdEnd).toISOString(), ttlHours: Number(holdTtl) || 24 },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setNotice({ tone: 'success', text: 'Tentative hold placed (overlap-guarded by PostgreSQL tstzrange).' });
  }

  async function sendEnquiry(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('marketplace/enquiries', {
      method: 'POST',
      body: {
        listingId: enqListingId, message: enqMsg.trim(),
        isInKindSponsorship: enqInKind, contactConsentEmail: enqConsentEmail, contactConsentPhone: enqConsentPhone,
      },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setEnqMsg('');
    await load();
    setNotice({ tone: 'success', text: 'Structured enquiry sent (does NOT reserve inventory automatically).' });
  }

  async function respondEnquiry(enquiryId: string, status: 'ACCEPTED' | 'REJECTED' | 'CLOSED') {
    setBusy(true); setNotice(null);
    const res = await apiFetch('marketplace/enquiries/respond', {
      method: 'POST', body: { enquiryId, status, responseNote: respNote.trim() || undefined },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setRespNote('');
    await load();
    setNotice({ tone: 'success', text: `Enquiry marked ${status}.` });
  }

  async function fileDispute(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('marketplace/disputes', {
      method: 'POST', body: { listingId: dispListingId, reason: dispReason.trim() },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setDispReason(''); setDispListingId('');
    setNotice({ tone: 'success', text: 'Listing dispute filed for review.' });
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Phase L2 · Introductions-Only Marketplace (MF-101 – MF-118)</p>
          <h1 className="mf-h1">Locations, equipment &amp; services</h1>
          <p className="mf-lead">No mandatory published prices, no checkout, and no payment custody. Holds block overlapping dates safely; contact reveal is consent-gated.</p>
        </div>
        <Badge tone="warning"><ShieldAlert size={12} /> Off-platform terms only</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
        <input className="mf-input" style={{ flex: 1, minWidth: 180 }} placeholder="Filter by region (e.g. Hyderabad)" value={regionFilter} onChange={e => setRegionFilter(e.target.value)} />
        <select className="mf-select" style={{ width: 180 }} value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
          <option value="">All types</option>
          {['LOCATION', 'EQUIPMENT', 'VEHICLE', 'PROP', 'SERVICE'].map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <button type="button" className="mf-btn mf-btn-secondary" onClick={() => void load()}>Search</button>
      </div>

      <div className="mf-grid-2">
        <div className="mf-stack">
          <h2 className="mf-h2">Published resources ({publicListings.length})</h2>
          {publicListings.length === 0 ? (
            <div className="mf-card"><p className="mf-muted" style={{ margin: 0 }}>No published resource listings match yet.</p></div>
          ) : publicListings.map(l => (
            <div key={l.id} className="mf-card mf-stack-sm">
              <div className="mf-row-between"><strong>{l.title}</strong><Badge tone={l.inventory_state === 'AVAILABLE' ? 'success' : 'warning'}>{l.inventory_state}</Badge></div>
              <div className="mf-muted"><Package size={13} /> {l.resource_type} · <MapPin size={13} /> {l.region}{l.privacy_safe_area ? ` (${l.privacy_safe_area})` : ''}</div>
              {l.description && <p style={{ margin: 0 }}>{l.description}</p>}
              <p className="mf-hint" style={{ margin: 0 }}>{l.off_platform_disclaimer}</p>
              {account && (
                <div className="mf-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setHoldListingId(l.id)}><CalendarClock size={13} /> Hold</button>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setEnqListingId(l.id)}><MessageSquare size={13} /> Enquire</button>
                  <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setDispListingId(l.id)}><Flag size={13} /> Dispute</button>
                </div>
              )}
            </div>
          ))}

          {dispListingId && (
            <form className="mf-card mf-stack-sm" onSubmit={fileDispute}>
              <strong>File dispute on listing {dispListingId.slice(0, 8)}…</strong>
              <input className="mf-input" placeholder="Describe issue (min 10 chars)" value={dispReason} onChange={e => setDispReason(e.target.value)} required minLength={10} />
              <div className="mf-row"><button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Submit dispute</button><button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setDispListingId('')}>Cancel</button></div>
            </form>
          )}

          {account && myListings.length > 0 && (
            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2">Manage my listings ({myListings.length})</h2>
              {myListings.filter(m => m.owner_id === account.accountId).map(m => (
                <div key={m.id} className="mf-card-subtle mf-stack-sm">
                  <div className="mf-row-between"><strong>{m.title}</strong><Badge tone="info">{m.status} · {m.inventory_state}</Badge></div>
                  <div className="mf-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                    {m.status === 'DRAFT' && <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void transition(m.id, 'REVIEW')}>Submit for review</button>}
                    {m.status === 'REVIEW' && <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void transition(m.id, 'PUBLISHED')}>Publish</button>}
                    {m.status === 'PUBLISHED' && (
                      <>
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void transition(m.id, 'PUBLISHED', m.inventory_state === 'AVAILABLE' ? 'RESERVED' : 'AVAILABLE')}>Toggle {m.inventory_state === 'AVAILABLE' ? 'RESERVED' : 'AVAILABLE'}</button>
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void transition(m.id, 'CLOSED')}>Close</button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </section>
          )}
        </div>

        {account && (
          <div className="mf-stack">
            <form className="mf-card mf-stack-sm" onSubmit={createDraft}>
              <h2 className="mf-h2">List a resource (draft)</h2>
              <div className="mf-grid-2">
                <Field htmlFor="mk-type" label="Type">
                  <select id="mk-type" className="mf-select" value={resourceType} onChange={e => setResourceType(e.target.value)}>
                    {['LOCATION', 'EQUIPMENT', 'VEHICLE', 'PROP', 'SERVICE'].map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </Field>
                <Field htmlFor="mk-region" label="Region"><input id="mk-region" className="mf-input" value={region} onChange={e => setRegion(e.target.value)} required /></Field>
              </div>
              <Field htmlFor="mk-title" label="Title"><input id="mk-title" className="mf-input" value={title} onChange={e => setTitle(e.target.value)} required /></Field>
              <Field htmlFor="mk-area" label="Privacy-safe area (never exact street address)"><input id="mk-area" className="mf-input" value={area} onChange={e => setArea(e.target.value)} placeholder="e.g. Jubilee Hills" /></Field>
              <Field htmlFor="mk-desc" label="Description"><textarea id="mk-desc" className="mf-textarea" value={description} onChange={e => setDescription(e.target.value)} /></Field>
              <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Save listing draft</button>
            </form>

            <form className="mf-card mf-stack-sm" onSubmit={placeHold}>
              <h2 className="mf-h2">Place tentative hold (MF-106/107)</h2>
              <select className="mf-select" value={holdListingId} onChange={e => setHoldListingId(e.target.value)} required>
                <option value="">Select published listing</option>
                {publicListings.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
              </select>
              <div className="mf-grid-2">
                <Field htmlFor="h-start" label="Start"><input id="h-start" type="datetime-local" className="mf-input" value={holdStart} onChange={e => setHoldStart(e.target.value)} required /></Field>
                <Field htmlFor="h-end" label="End"><input id="h-end" type="datetime-local" className="mf-input" value={holdEnd} onChange={e => setHoldEnd(e.target.value)} required /></Field>
              </div>
              <Field htmlFor="h-ttl" label="Hold expiry (hours, max 168)"><input id="h-ttl" type="number" min={1} max={168} className="mf-input" value={holdTtl} onChange={e => setHoldTtl(Number(e.target.value))} /></Field>
              <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !holdListingId}>Place overlap-guarded hold</button>
            </form>

            <form className="mf-card mf-stack-sm" onSubmit={sendEnquiry}>
              <h2 className="mf-h2">Send structured enquiry (MF-108–110 / MF-116)</h2>
              <select className="mf-select" value={enqListingId} onChange={e => setEnqListingId(e.target.value)} required>
                <option value="">Select published listing</option>
                {publicListings.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
              </select>
              <textarea className="mf-textarea" placeholder="Describe shoot dates & needs (min 10 chars)" value={enqMsg} onChange={e => setEnqMsg(e.target.value)} required minLength={10} />
              <ToggleSwitch id="enq-ik" checked={enqInKind} onCheckedChange={setEnqInKind} label="In-kind sponsorship proposal (MF-116)" />
              <ToggleSwitch id="enq-em" checked={enqConsentEmail} onCheckedChange={setEnqConsentEmail} label="Share my email if accepted" />
              <ToggleSwitch id="enq-ph" checked={enqConsentPhone} onCheckedChange={setEnqConsentPhone} label="Share my phone if accepted" />
              <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !enqListingId}>Send enquiry</button>
            </form>

            {enquiries.length > 0 && (
              <section className="mf-card mf-stack-sm">
                <h2 className="mf-h2">Enquiries inbox ({enquiries.length})</h2>
                <input className="mf-input" placeholder="Optional response note" value={respNote} onChange={e => setRespNote(e.target.value)} />
                {enquiries.map(eq => (
                  <div key={eq.id} className="mf-card-subtle mf-stack-sm">
                    <div className="mf-row-between"><strong>{eq.is_in_kind_sponsorship ? 'In-kind proposal' : 'Enquiry'}</strong><Badge tone={eq.status === 'ACCEPTED' ? 'success' : 'info'}>{eq.status}</Badge></div>
                    <p style={{ margin: 0 }}>{eq.message}</p>
                    {eq.owner_id === account.accountId && eq.status === 'OPEN' && (
                      <div className="mf-row" style={{ gap: '0.35rem' }}>
                        <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void respondEnquiry(eq.id, 'ACCEPTED')}>Accept</button>
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void respondEnquiry(eq.id, 'REJECTED')}>Reject</button>
                        <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" disabled={busy} onClick={() => void respondEnquiry(eq.id, 'CLOSED')}>Close</button>
                      </div>
                    )}
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
