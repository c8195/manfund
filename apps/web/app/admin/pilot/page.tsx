'use client';

import { Activity, AlertTriangle, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';

interface KillSwitchState {
  buildSha: string;
  enrollmentPermitted: boolean;
  stopReasons: string[];
  checks: { openLeakIncidents: number; releaseGateOpen: boolean; recoveryFresh: boolean; budgetPaused: boolean };
}

interface SnapshotRow {
  id: string;
  version_number: number;
  numerator: number;
  denominator: number;
  ratio_pct: string | null;
  passed_60pct: boolean | null;
  excluded_synthetic_count: number;
  excluded_reversal_count: number;
  computed_at: string;
}

interface CostRow {
  id: string;
  service_name: string;
  tier: string;
  monthly_cost_inr: string;
  free_limit_note: string;
  expiry_date: string | null;
}

export default function PilotConsolePage() {
  const [ks, setKs] = useState<KillSwitchState | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotRow[]>([]);
  const [costs, setCosts] = useState<CostRow[]>([]);
  const [totalMonthlyInr, setTotalMonthlyInr] = useState(0);
  const [recoveries, setRecoveries] = useState<Array<{ id: string; measured_rto_ms: number; tombstones_verified: boolean; checked_at: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiFetch<{
      killSwitch: KillSwitchState;
      snapshots: SnapshotRow[];
      costs: CostRow[];
      totalMonthlyInr: number;
      recoveries: Array<{ id: string; measured_rto_ms: number; tombstones_verified: boolean; checked_at: string }>;
    }>('pilot/overview');
    setLoading(false);
    if (!res.ok) return setError(formatApiError(res.error, res.status));
    setKs(res.data.killSwitch);
    setSnapshots(res.data.snapshots ?? []);
    setCosts(res.data.costs ?? []);
    setTotalMonthlyInr(res.data.totalMonthlyInr ?? 0);
    setRecoveries(res.data.recoveries ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const latest = snapshots[0] ?? null;

  return (
    <div style={{ maxWidth: 960, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <p className="mf-eyebrow">B09 · Controlled pilot operations (T14 / AT-B09)</p>
          <h1 className="mf-h1">Pilot Readiness &amp; Kill-Switch</h1>
          <p className="mf-lead">Enrollment stays hard-stopped unless leakage, release approvals, recovery drills, and budget checks all pass.</p>
        </div>
        <div className="mf-row">
          <Link href="/admin/governance" className="mf-btn mf-btn-secondary mf-btn-sm">Governance</Link>
          <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" onClick={() => void load()}>Refresh</button>
        </div>
      </div>

      {error && <Alert tone="warning">{error}</Alert>}

      {loading ? (
        <div className="mf-card">Loading pilot telemetry…</div>
      ) : (
        <div className="mf-stack">
          {ks && (
            <section className="mf-card mf-stack-sm">
              <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
                <h2 className="mf-h2" style={{ margin: 0 }}>
                  {ks.enrollmentPermitted ? <CheckCircle2 size={18} color="#065f46" style={{ verticalAlign: '-3px', marginRight: 6 }} /> : <Lock size={18} color="#9a3412" style={{ verticalAlign: '-3px', marginRight: 6 }} />}
                  Auto-stop kill-switch ({ks.buildSha})
                </h2>
                <Badge tone={ks.enrollmentPermitted ? 'success' : 'danger'}>
                  {ks.enrollmentPermitted ? 'PERMITTED' : 'HARD-STOPPED'}
                </Badge>
              </div>
              <div className="mf-grid-2">
                <div className="mf-card-subtle">Open leak incidents: <strong>{ks.checks.openLeakIncidents}</strong></div>
                <div className="mf-card-subtle">MF-182 release gate: <strong>{ks.checks.releaseGateOpen ? 'OPEN' : 'CLOSED'}</strong></div>
                <div className="mf-card-subtle">7-day recovery drill: <strong>{ks.checks.recoveryFresh ? 'FRESH' : 'MISSING/STALE'}</strong></div>
                <div className="mf-card-subtle">Budget high watermark: <strong>{ks.checks.budgetPaused ? 'PAUSED' : 'OK'}</strong></div>
              </div>
              {ks.stopReasons.length > 0 && (
                <Alert tone="warning">
                  <AlertTriangle size={15} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                  Active stop reasons: {ks.stopReasons.join(', ')}
                </Alert>
              )}
            </section>
          )}

          <section className="mf-card mf-stack-sm">
            <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
              <h2 className="mf-h2" style={{ margin: 0 }}><Activity size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />T14 Pilot Success KPI (target ≥ 60%)</h2>
              <Badge tone={latest?.denominator ? (latest.passed_60pct ? 'success' : 'warning') : 'neutral'}>
                {latest?.denominator ? `${latest.numerator}/${latest.denominator} (${latest.ratio_pct}%)` : 'UNDEFINED (0 enrolled)'}
              </Badge>
            </div>
            <p className="mf-hint" style={{ margin: 0 }}>Counts distinct non-synthetic enrolled productions with a live MemberReady.v1 event inside the observation window. Accepted offers still pending onboarding do not count.</p>
          </section>

          <section className="mf-card mf-stack-sm">
            <div className="mf-row-between">
              <h2 className="mf-h2" style={{ margin: 0 }}><ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />Cost Ledger (₹0/month target)</h2>
              <Badge tone={totalMonthlyInr === 0 ? 'success' : 'warning'}>₹{totalMonthlyInr.toFixed(2)} / mo</Badge>
            </div>
            {costs.length === 0 ? (
              <p className="mf-hint" style={{ margin: 0 }}>No external paid commitments recorded (₹0 local synthetic baseline).</p>
            ) : costs.map((c) => (
              <div key={c.id} className="mf-card-subtle mf-row-between">
                <span><strong>{c.service_name}</strong> ({c.tier}) — {c.free_limit_note}</span>
                <span>₹{c.monthly_cost_inr}</span>
              </div>
            ))}
          </section>

          <section className="mf-card mf-stack-sm">
            <h2 className="mf-h2" style={{ margin: 0 }}>Recent backup/restore drills</h2>
            {recoveries.length === 0 ? (
              <p className="mf-hint" style={{ margin: 0 }}>No live recovery receipt recorded yet (run backup-restore drill and log receipt before pilot).</p>
            ) : recoveries.map((r) => (
              <div key={r.id} className="mf-card-subtle mf-row-between">
                <span>{new Date(r.checked_at).toLocaleString()} · RTO {r.measured_rto_ms}ms</span>
                <Badge tone={r.tombstones_verified ? 'success' : 'danger'}>{r.tombstones_verified ? 'Tombstones OK' : 'Incomplete'}</Badge>
              </div>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}
