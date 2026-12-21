'use client';

import { Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';

interface BudgetState {
  current_invitations: number;
  max_invitations: number;
  current_sessions: number;
  max_sessions: number;
  current_reviewer_backlog: number;
  max_reviewer_backlog: number;
  remaining_budget_inr: string;
  min_budget_reserve_inr: string;
  high_watermark_paused: boolean;
}

export default function GovernanceConsolePage() {
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [budget, setBudget] = useState<BudgetState | null>(null);
  const [pausedOps, setPausedOps] = useState<string[]>([]);
  const [buildSha, setBuildSha] = useState('d4aa0d3');
  const [gateStatus, setGateStatus] = useState<{ enrollmentOpen?: boolean; approvals?: number; requiredApprovals?: number; reason?: string } | null>(null);
  const [queue, setQueue] = useState<Array<{ id: string; category: string; status: string; summary: string }>>([]);
  const [incidentSummary, setIncidentSummary] = useState('');
  const [incidentAlias, setIncidentAlias] = useState('');
  const [busy, setBusy] = useState(false);

  const loadBase = useCallback(async () => {
    const [bRes, gRes] = await Promise.all([
      apiFetch<{ budget: BudgetState; pausedOperations: string[] }>('governance/budget'),
      apiFetch<{ enrollmentOpen: boolean; approvals: number; requiredApprovals: number; reason: string }>(`governance/release/check?buildSha=${encodeURIComponent(buildSha)}`),
    ]);
    if (bRes.ok) {
      setBudget(bRes.data.budget);
      setPausedOps(bRes.data.pausedOperations ?? []);
    }
    if (gRes.data) setGateStatus(gRes.data);
  }, [buildSha]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  async function loadQueuePrivileged() {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ reports: Array<{ id: string; category: string; status: string; summary: string }> }>('governance/whistleblower/queue', {
      headers: { 'x-mf-privileged-session': '1', 'x-mf-client-surface': 'web' },
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    setQueue(res.data.reports ?? []);
    setNotice({ tone: 'success', text: 'Conflict-filtered whistleblower queue loaded.' });
  }

  async function handleLeakIncident() {
    if (incidentSummary.trim().length < 5) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('governance/incidents/leak', {
      method: 'POST',
      headers: { 'x-mf-privileged-session': '1', 'x-mf-client-surface': 'web' },
      body: { severity: 'HIGH', dataCategory: 'VAULT_PREVIEW', watermarkAlias: incidentAlias || null, summary: incidentSummary },
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    setIncidentSummary('');
    setIncidentAlias('');
    setNotice({ tone: 'success', text: 'Incident opened and routed for human attribution review (no automatic ban).' });
  }

  return (
    <div style={{ maxWidth: 960, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <p className="mf-eyebrow">B08 · Web-only privileged control surface (MF-123)</p>
          <h1 className="mf-h1">Governance &amp; Release Gate</h1>
          <p className="mf-lead">Requires a privileged web session plus fresh MFA. Client headers alone never bypass service-side authorization.</p>
        </div>
        <Link href="/settings/security" className="mf-btn mf-btn-secondary mf-btn-sm">Security &amp; MFA</Link>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <section className="mf-card mf-stack-sm">
        <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
          <h2 className="mf-h2" style={{ margin: 0 }}>
            <Lock size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
            Beta enrollment gate (MF-182)
          </h2>
          <Badge tone={gateStatus?.enrollmentOpen ? 'success' : 'danger'}>
            {gateStatus?.enrollmentOpen ? 'OPEN' : 'CLOSED (default)'}
          </Badge>
        </div>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <input aria-label="Build SHA" className="mf-input" style={{ maxWidth: 200 }} value={buildSha} onChange={(e) => setBuildSha(e.target.value)} />
          <span className="mf-hint">
            Approvals: <strong>{gateStatus?.approvals ?? 0}</strong> / {gateStatus?.requiredApprovals ?? 2} · {gateStatus?.reason ?? 'BETA_GATE_CLOSED'}
          </span>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => void loadBase()}>Recheck</button>
        </div>
      </section>

      {budget && (
        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
            <h2 className="mf-h2" style={{ margin: 0 }}>
              <ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
              Cohort budget circuit-breaker (MF-178)
            </h2>
            <Badge tone={budget.high_watermark_paused ? 'warning' : 'success'}>
              {budget.high_watermark_paused ? 'HIGH WATERMARK PAUSED' : 'WITHIN HEADROOM'}
            </Badge>
          </div>
          <div className="mf-grid-2">
            <div className="mf-card-subtle">Invitations: <strong>{budget.current_invitations} / {budget.max_invitations}</strong></div>
            <div className="mf-card-subtle">Concurrent sessions: <strong>{budget.current_sessions} / {budget.max_sessions}</strong></div>
            <div className="mf-card-subtle">Reviewer backlog: <strong>{budget.current_reviewer_backlog} / {budget.max_reviewer_backlog}</strong></div>
            <div className="mf-card-subtle">Budget reserve: <strong>₹{budget.remaining_budget_inr}</strong> (floor ₹{budget.min_budget_reserve_inr})</div>
          </div>
          {pausedOps.length > 0 && (
            <Alert tone="warning">Paused: {pausedOps.join(', ')}. Safety reports, withdrawals, and account recovery remain active.</Alert>
          )}
        </section>
      )}

      <section className="mf-card mf-stack-sm">
        <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
          <h2 className="mf-h2" style={{ margin: 0 }}>
            <ShieldAlert size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
            Whistleblower queue (conflict-filtered)
          </h2>
          <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void loadQueuePrivileged()}>
            Load queue (privileged + MFA)
          </button>
        </div>
        {queue.length === 0 ? (
          <p className="mf-hint" style={{ margin: 0 }}>Queue is empty or requires privileged session + fresh MFA. Accused owners never see reports naming them.</p>
        ) : queue.map((r) => (
          <div key={r.id} className="mf-card-subtle mf-row-between">
            <div><strong>{r.category}</strong> — {r.summary}</div>
            <Badge tone="info">{r.status}</Badge>
          </div>
        ))}
      </section>

      <section className="mf-card mf-stack-sm">
        <h2 className="mf-h2" style={{ margin: 0 }}>Open leak incident (MF-149 / MF-174)</h2>
        <div className="mf-grid-2">
          <Field htmlFor="inc-alias" label="Suspected watermark alias (optional)">
            <input id="inc-alias" className="mf-input" placeholder="MF-XXXXXXXX-XXXXXX" value={incidentAlias} onChange={(e) => setIncidentAlias(e.target.value)} />
          </Field>
          <Field htmlFor="inc-sum" label="Incident summary">
            <input id="inc-sum" className="mf-input" placeholder="Describe disclosure & containment" value={incidentSummary} onChange={(e) => setIncidentSummary(e.target.value)} />
          </Field>
        </div>
        <div>
          <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy || incidentSummary.trim().length < 5} onClick={() => void handleLeakIncident()}>
            Open incident (human attribution review, no auto-ban)
          </button>
        </div>
      </section>
    </div>
  );
}
