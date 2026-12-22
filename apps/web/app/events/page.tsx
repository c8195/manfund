'use client';

import { Calendar, Lock } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '../../components/ui';
import { apiFetch } from '../../lib/api';

interface EventRow { id: string; title: string; starts_at: string; capacity: number; is_online: boolean; public_area: string }
interface GateRow { source_key: string; enabled: boolean; entitlement_status: string }

export default function EventsPage() {
  const [events, setEvents] = useState<EventRow[]>([]);
  const [gates, setGates] = useState<GateRow[]>([]);

  const load = useCallback(async () => {
    const [eRes, gRes] = await Promise.all([
      apiFetch<{ events: EventRow[] }>('events/list'),
      apiFetch<{ gates: GateRow[] }>('events/catalog-gates'),
    ]);
    if (eRes.ok) setEvents(eRes.data.events ?? []);
    if (gRes.ok) setGates(gRes.data.gates ?? []);
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Phase L5 · Free Events &amp; Licensed Catalog Gates</p>
          <h1 className="mf-h1">Free film meetups &amp; catalog gates</h1>
          <p className="mf-lead">Paid ticketing is disabled (ADR-012). Exact venue and meeting links unlock only after a confirmed RSVP. External catalogs stay disabled pending license approval.</p>
        </div>
        <Badge tone="info"><Calendar size={12} /> Free RSVP only</Badge>
      </div>
      <div className="mf-grid-2">
        <section className="mf-card mf-stack">
          <h2 className="mf-h2">Upcoming free events ({events.length})</h2>
          {events.length === 0 ? <p className="mf-muted" style={{ margin: 0 }}>No published free events yet.</p> : events.map(e => (
            <div key={e.id} className="mf-card-subtle mf-row-between">
              <div><strong>{e.title}</strong><div className="mf-muted">{new Date(e.starts_at).toLocaleString()} · {e.is_online ? 'Online' : e.public_area}</div></div>
              <Badge tone="success">Cap {e.capacity}</Badge>
            </div>
          ))}
        </section>
        <section className="mf-card mf-stack">
          <h2 className="mf-h2"><Lock size={16} /> External catalog license gates</h2>
          {gates.map(g => (
            <div key={g.source_key} className="mf-card-subtle mf-row-between">
              <span className="mf-mono">{g.source_key}</span>
              <Badge tone={g.enabled ? 'success' : 'warning'}>{g.enabled ? 'ACTIVE' : g.entitlement_status}</Badge>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
