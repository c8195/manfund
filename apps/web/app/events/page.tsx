'use client';

import { Bell, Calendar, Download, Flag, Lock } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface EventRow { id: string; title: string; starts_at: string; capacity: number; is_online: boolean; public_area: string }
interface GateRow { source_key: string; enabled: boolean; entitlement_status: string }

export default function EventsPage() {
  const { account } = useAuth();
  const [events, setEvents] = useState<EventRow[]>([]);
  const [gates, setGates] = useState<GateRow[]>([]);
  const [icsText, setIcsText] = useState('');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [title, setTitle] = useState('');
  const [startsAt, setStartsAt] = useState('2026-12-28T10:00');
  const [endsAt, setEndsAt] = useState('2026-12-28T12:00');
  const [capacity, setCapacity] = useState(25);
  const [meetingUrl, setMeetingUrl] = useState('https://meet.google.com/abc-defg-hij');
  const [publicArea, setPublicArea] = useState('Online');

  const [alertLabel, setAlertLabel] = useState('');
  const [alertQuery, setAlertQuery] = useState('');
  const [alertRegion, setAlertRegion] = useState('Hyderabad');

  const [tdSource, setTdSource] = useState('TMDB_CATALOG');
  const [tdReason, setTdReason] = useState('');

  const load = useCallback(async () => {
    const [eRes, gRes] = await Promise.all([
      apiFetch<{ events: EventRow[] }>('events/list'),
      apiFetch<{ gates: GateRow[] }>('events/catalog-gates'),
    ]);
    if (eRes.ok) setEvents(eRes.data.events ?? []);
    if (gRes.ok) setGates(gRes.data.gates ?? []);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function createEvent(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('events/create', {
      method: 'POST',
      body: { title, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), capacity: Number(capacity), publicArea, meetingUrl: meetingUrl.trim() || undefined },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setTitle('');
    await load();
    setNotice({ tone: 'success', text: 'Free event published (paid ticketing disabled per ADR-012).' });
  }

  async function rsvp(eventId: string) {
    setBusy(true); setNotice(null);
    const res = await apiFetch<{ status: string; meetingUrl?: string | null }>('events/rsvp', { method: 'POST', body: { eventId } });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setNotice({ tone: 'success', text: res.data.status === 'CONFIRMED' ? `RSVP CONFIRMED! Meeting link: ${res.data.meetingUrl ?? 'TBD'}` : 'Event full — placed on WAITLIST (private link stays hidden).' });
  }

  async function fetchIcs(eventId: string) {
    const res = await apiFetch<{ ics: string }>(`events/ics?eventId=${encodeURIComponent(eventId)}`);
    if (res.ok) {
      setIcsText(res.data.ics);
      setNotice({ tone: 'success', text: '.ics calendar invite generated below.' });
    }
  }

  async function saveAlert(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('events/alerts', { method: 'POST', body: { label: alertLabel, queryText: alertQuery, region: alertRegion } });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setAlertLabel(''); setAlertQuery('');
    setNotice({ tone: 'success', text: 'Saved search alert created.' });
  }

  async function submitTakedown(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('events/takedown', { method: 'POST', body: { sourceKey: tdSource, reason: tdReason } });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setTdReason('');
    setNotice({ tone: 'success', text: 'Attribution correction/takedown request filed.' });
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Phase L5 · Free Events, Saved Alerts &amp; Licensed Catalog Gates (MF-061–077 / MF-099 / MF-159)</p>
          <h1 className="mf-h1">Free film meetups &amp; catalog gates</h1>
          <p className="mf-lead">Paid ticketing is disabled (ADR-012). Exact venue and meeting links unlock only after a confirmed RSVP. External catalogs stay disabled pending license approval.</p>
        </div>
        <Badge tone="info"><Calendar size={12} /> Free RSVP only</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <div className="mf-stack">
          <section className="mf-card mf-stack-sm">
            <h2 className="mf-h2">Upcoming free events ({events.length})</h2>
            {events.length === 0 ? <p className="mf-muted" style={{ margin: 0 }}>No published free events yet.</p> : events.map(ev => (
              <div key={ev.id} className="mf-card-subtle mf-stack-sm">
                <div className="mf-row-between">
                  <div><strong>{ev.title}</strong><div className="mf-muted">{new Date(ev.starts_at).toLocaleString()} · {ev.is_online ? 'Online' : ev.public_area}</div></div>
                  <Badge tone="success">Cap {ev.capacity}</Badge>
                </div>
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  {account && <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void rsvp(ev.id)}>RSVP / Waitlist</button>}
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => void fetchIcs(ev.id)}><Download size={13} /> .ics</button>
                </div>
              </div>
            ))}
            {icsText && <pre className="mf-card-subtle mf-mono" style={{ fontSize: '0.72rem', overflowX: 'auto' }}>{icsText}</pre>}
          </section>

          {account && (
            <form className="mf-card mf-stack-sm" onSubmit={createEvent}>
              <h2 className="mf-h2">Host a free event (MF-061/068)</h2>
              <Field htmlFor="ev-title" label="Title"><input id="ev-title" className="mf-input" value={title} onChange={e => setTitle(e.target.value)} required /></Field>
              <div className="mf-grid-2">
                <Field htmlFor="ev-s" label="Starts"><input id="ev-s" type="datetime-local" className="mf-input" value={startsAt} onChange={e => setStartsAt(e.target.value)} required /></Field>
                <Field htmlFor="ev-e" label="Ends"><input id="ev-e" type="datetime-local" className="mf-input" value={endsAt} onChange={e => setEndsAt(e.target.value)} required /></Field>
              </div>
              <div className="mf-grid-2">
                <Field htmlFor="ev-c" label="Capacity"><input id="ev-c" type="number" min={1} max={5000} className="mf-input" value={capacity} onChange={e => setCapacity(Number(e.target.value))} /></Field>
                <Field htmlFor="ev-a" label="Public area"><input id="ev-a" className="mf-input" value={publicArea} onChange={e => setPublicArea(e.target.value)} /></Field>
              </div>
              <Field htmlFor="ev-m" label="Approved meeting link (Meet / Teams / Zoom)"><input id="ev-m" className="mf-input" value={meetingUrl} onChange={e => setMeetingUrl(e.target.value)} /></Field>
              <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Publish free event</button>
            </form>
          )}
        </div>

        <div className="mf-stack">
          {account && (
            <form className="mf-card mf-stack-sm" onSubmit={saveAlert}>
              <h2 className="mf-h2"><Bell size={16} /> Saved search alerts (MF-159)</h2>
              <input className="mf-input" placeholder="Alert label" value={alertLabel} onChange={e => setAlertLabel(e.target.value)} required />
              <div className="mf-grid-2">
                <input className="mf-input" placeholder="Query (e.g. cinematographer)" value={alertQuery} onChange={e => setAlertQuery(e.target.value)} required />
                <input className="mf-input" placeholder="Region" value={alertRegion} onChange={e => setAlertRegion(e.target.value)} />
              </div>
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Save alert</button>
            </form>
          )}

          <section className="mf-card mf-stack-sm">
            <h2 className="mf-h2"><Lock size={16} /> External catalog license gates</h2>
            {gates.map(g => (
              <div key={g.source_key} className="mf-card-subtle mf-row-between">
                <span className="mf-mono" style={{ fontSize: '0.82rem' }}>{g.source_key}</span>
                <Badge tone={g.enabled ? 'success' : 'warning'}>{g.enabled ? 'ACTIVE' : g.entitlement_status}</Badge>
              </div>
            ))}
          </section>

          {account && (
            <form className="mf-card mf-stack-sm" onSubmit={submitTakedown}>
              <h2 className="mf-h2"><Flag size={16} /> Attribution correction / takedown (MF-077)</h2>
              <select className="mf-select" value={tdSource} onChange={e => setTdSource(e.target.value)}>
                {gates.map(g => <option key={g.source_key} value={g.source_key}>{g.source_key}</option>)}
              </select>
              <input className="mf-input" placeholder="Reason (min 10 chars)" value={tdReason} onChange={e => setTdReason(e.target.value)} required minLength={10} />
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Submit takedown</button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
