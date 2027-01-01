'use client';

import { Activity, AlertTriangle, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Disclosure, Field, ResourcePicker, Skeleton } from '../../../components/ui';
import { apiGet, apiPost, formatApiError, type ProxyApiPostEndpoint } from '../../../lib/api';
import { useI18n, type Locale } from '../../../lib/i18n';

interface KillSwitchState {
  buildSha: string;
  enrollmentPermitted: boolean;
  stopReasons: string[];
  checks: { openLeakIncidents: number; releaseGateOpen: boolean; recoveryFresh: boolean; budgetPaused: boolean };
}

interface CohortRow { id: string; name: string; build_sha: string; status: string; observation_start_utc: string; observation_end_utc: string }
interface SnapshotRow { id: string; cohort_id: string; version_number: number; numerator: number; denominator: number; ratio_pct: string | null; passed_60pct: boolean | null; excluded_synthetic_count: number; excluded_reversal_count: number; computed_at: string }
interface CostRow { id: string; service_name: string; tier: string; monthly_cost_inr: string; free_limit_note: string; expiry_date: string | null }
interface EngagementOpt { id: string; role_title: string; project_title: string; state: string }

const PILOT_COPY: Record<
  Locale,
  {
    cohortSelect: string;
    projectEnroll: string;
    engagementSelect: string;
  }
> = {
  en: {
    cohortSelect: 'Cohort',
    projectEnroll: 'Project to enroll',
    engagementSelect: 'Engagement for reversal',
  },
  hi: {
    cohortSelect: 'समूह (कोहोर्ट)',
    projectEnroll: 'नामांकन हेतु प्रोजेक्ट',
    engagementSelect: 'उलटफेर हेतु अनुबंध',
  },
  te: {
    cohortSelect: 'కోహార్ట్',
    projectEnroll: 'నమోదు చేయవలసిన ప్రాజెక్ట్',
    engagementSelect: 'రివర్సల్ కోసం ఒప్పందం',
  },
  ta: {
    cohortSelect: 'குழு (கோஹார்ட்)',
    projectEnroll: 'சேர்க்க வேண்டிய திட்டம்',
    engagementSelect: 'மாற்றத்திற்கான ஒப்பந்தம்',
  },
};

export default function PilotConsolePage() {
  const { locale, t } = useI18n();
  const copy = PILOT_COPY[locale] ?? PILOT_COPY.en;
  const [ks, setKs] = useState<KillSwitchState | null>(null);
  const [cohorts, setCohorts] = useState<CohortRow[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotRow[]>([]);
  const [costs, setCosts] = useState<CostRow[]>([]);
  const [engagements, setEngagements] = useState<EngagementOpt[]>([]);
  const [totalMonthlyInr, setTotalMonthlyInr] = useState(0);
  const [recoveries, setRecoveries] = useState<Array<{ id: string; measured_rto_ms: number; tombstones_verified: boolean; checked_at: string }>>([]);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasAccess, setHasAccess] = useState(false);
  const [busy, setBusy] = useState(false);

  const [cohortName, setCohortName] = useState('Pilot Cohort 1');
  const [buildSha, setBuildSha] = useState('5577fef');
  const [enrollProjectId, setEnrollProjectId] = useState('');
  const [enrollCohortId, setEnrollCohortId] = useState('');
  const [revEngId, setRevEngId] = useState('');
  const [revReason, setRevReason] = useState('');
  const [rtoMs, setRtoMs] = useState('2099');
  const [costSvc, setCostSvc] = useState('PostgreSQL 19');
  const [costInr, setCostInr] = useState('0');

  const load = useCallback(async () => {
    setLoading(true);
    const [res, engRes] = await Promise.all([
      apiGet<'pilot/overview', {
        killSwitch: KillSwitchState;
        cohorts: CohortRow[];
        snapshots: SnapshotRow[];
        costs: CostRow[];
        totalMonthlyInr: number;
        recoveries: Array<{ id: string; measured_rto_ms: number; tombstones_verified: boolean; checked_at: string }>;
      }>('pilot/overview', { buildSha }),
      apiGet<'engagements/engagements', { engagements: EngagementOpt[] }>('engagements/engagements'),
    ]);
    setLoading(false);
    setHasAccess(res.ok);
    if (!res.ok) return setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    setKs(res.data.killSwitch);
    setCohorts(res.data.cohorts ?? []);
    setSnapshots(res.data.snapshots ?? []);
    setCosts(res.data.costs ?? []);
    setTotalMonthlyInr(res.data.totalMonthlyInr ?? 0);
    setRecoveries(res.data.recoveries ?? []);
    if (!enrollCohortId && res.data.cohorts?.[0]?.id) setEnrollCohortId(res.data.cohorts[0].id);
    if (engRes.ok) {
      const list = engRes.data.engagements ?? [];
      setEngagements(list);
      if (!revEngId && list[0]?.id) setRevEngId(list[0].id);
    }
  }, [enrollCohortId, revEngId, buildSha]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(path: ProxyApiPostEndpoint, body: unknown, okText: string) {
    if (!hasAccess) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost(path, body as Record<string, unknown>);
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: okText });
    await load();
  }

  const latest = snapshots[0] ?? null;

  return (
    <div style={{ maxWidth: 960, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <p className="mf-eyebrow">B09 · Controlled pilot operations (T14 / AT-B09)</p>
          <h1 className="mf-h1">Pilot Readiness &amp; Kill-Switch</h1>
          <p className="mf-lead">Requires pilot permission and fresh MFA to view or manage pilot operations. Enrollment stays closed unless all release checks pass.</p>
        </div>
        <div className="mf-row">
          <Link href="/admin/governance" className="mf-btn mf-btn-secondary mf-btn-sm">Governance</Link>
          <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" onClick={() => void load()}>Refresh</button>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {loading ? (
        <div className="mf-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : !hasAccess ? (
        <section className="mf-card mf-stack-sm">
          <h2 className="mf-h2">Pilot permission required</h2>
          <p>Ask an authorized operator for pilot access. If you already have access, complete MFA and refresh this page.</p>
          <Link href="/settings/security" className="mf-btn mf-btn-secondary">Security settings</Link>
        </section>
      ) : (
        <div className="mf-stack">
          {ks && (
            <section className="mf-card mf-stack-sm">
              <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
                <h2 className="mf-h2" style={{ margin: 0 }}>
                  {ks.enrollmentPermitted ? <CheckCircle2 size={18} color="#065f46" style={{ verticalAlign: '-3px', marginRight: 6 }} /> : <Lock size={18} color="#9a3412" style={{ verticalAlign: '-3px', marginRight: 6 }} />}
                  Auto-stop kill-switch ({ks.buildSha})
                </h2>
                <Badge tone={ks.enrollmentPermitted ? 'success' : 'danger'}>{ks.enrollmentPermitted ? 'PERMITTED' : 'HARD-STOPPED'}</Badge>
              </div>
              <div className="mf-grid-2">
                <div className="mf-card-subtle">Open leak incidents: <strong>{ks.checks.openLeakIncidents}</strong></div>
                <div className="mf-card-subtle">MF-182 release gate: <strong>{ks.checks.releaseGateOpen ? 'OPEN' : 'CLOSED'}</strong></div>
                <div className="mf-card-subtle">7-day recovery drill: <strong>{ks.checks.recoveryFresh ? 'FRESH' : 'MISSING/STALE'}</strong></div>
                <div className="mf-card-subtle">Budget high watermark: <strong>{ks.checks.budgetPaused ? 'PAUSED' : 'OK'}</strong></div>
              </div>
              {ks.stopReasons.length > 0 && (
                <Alert tone="warning"><AlertTriangle size={15} style={{ verticalAlign: '-3px', marginRight: 6 }} />Active stop reasons: {ks.stopReasons.join(', ')}</Alert>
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
            {cohorts.map((c) => (
              <div key={c.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap' }}>
                <span><strong>{c.name}</strong> ({c.build_sha}) · <Badge tone="info">{c.status}</Badge></span>
                <div className="mf-row">
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || c.status !== 'DRAFT'} onClick={() => void runAction('pilot/cohorts/freeze', { cohortId: c.id }, 'Cohort frozen before measurement.')}>Freeze</button>
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void runAction('pilot/cohorts/score', { cohortId: c.id }, 'Versioned T14 snapshot computed.')}>Compute T14</button>
                </div>
              </div>
            ))}
            <Disclosure summary="Create cohort, enroll production, or record reversal">
              <div className="mf-stack-sm">
                <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                  <input aria-label="Cohort name" className="mf-input" style={{ maxWidth: 220 }} value={cohortName} onChange={(e) => setCohortName(e.target.value)} />
                  <input aria-label="Cohort build SHA" className="mf-input" style={{ maxWidth: 140 }} value={buildSha} onChange={(e) => setBuildSha(e.target.value)} />
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void runAction('pilot/cohorts', { name: cohortName, buildSha, observationStartUtc: new Date().toISOString(), observationEndUtc: new Date(Date.now() + 60 * 86400_000).toISOString() }, 'Pilot cohort created.')}>Create cohort</button>
                </div>
                <div className="mf-grid-2">
                  <Field htmlFor="pilot-cohort-select" label={copy.cohortSelect}>
                    <select id="pilot-cohort-select" className="mf-select" value={enrollCohortId} onChange={(e) => setEnrollCohortId(e.target.value)}>
                      {cohorts.length === 0 && <option value="">Create a cohort first</option>}
                      {cohorts.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.build_sha})</option>)}
                    </select>
                  </Field>
                  <ResourcePicker
                    id="pilot-project-enroll"
                    label={copy.projectEnroll}
                    resourceType="project"
                    value={enrollProjectId || null}
                    onSelect={(res) => setEnrollProjectId(res?.id ?? '')}
                  />
                </div>
                <div>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !ks?.enrollmentPermitted || !enrollCohortId || !enrollProjectId || cohorts.find((c) => c.id === enrollCohortId)?.build_sha !== ks.buildSha} onClick={() => void runAction('pilot/cohorts/enroll', { cohortId: enrollCohortId, projectId: enrollProjectId, isSynthetic: false }, 'Production enrolled.')}>
                    Enroll live
                  </button>
                </div>
                <div className="mf-grid-2">
                  <Field htmlFor="pilot-rev-eng" label={copy.engagementSelect}>
                    <select id="pilot-rev-eng" className="mf-select" value={revEngId} onChange={(e) => setRevEngId(e.target.value)}>
                      {engagements.length === 0 && <option value="">No active engagements available</option>}
                      {engagements.map((eng) => <option key={eng.id} value={eng.id}>{eng.project_title} · {eng.role_title} ({eng.state})</option>)}
                    </select>
                  </Field>
                  <Field htmlFor="pilot-rev-reason" label="Reversal reason">
                    <input id="pilot-rev-reason" aria-label="Reversal reason" className="mf-input" placeholder="Adjudication reason" value={revReason} onChange={(e) => setRevReason(e.target.value)} />
                  </Field>
                </div>
                <div>
                  <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy || !enrollCohortId || !revEngId || revReason.trim().length < 5} onClick={() => void runAction('pilot/cohorts/reversal', { cohortId: enrollCohortId, engagementId: revEngId, reason: revReason }, 'Reversal recorded (production retained).')}>
                    Record reversal
                  </button>
                </div>
              </div>
            </Disclosure>
            {snapshots.length > 0 && (
              <div className="mf-stack-sm">
                <div className="mf-eyebrow" style={{ margin: 0 }}>Versioned snapshot history</div>
                {snapshots.slice(0, 6).map((s) => (
                  <div key={s.id} className="mf-hint">v{s.version_number}: <strong>{s.denominator ? `${s.numerator}/${s.denominator} (${s.ratio_pct}%)` : 'UNDEFINED'}</strong> · synth excluded: {s.excluded_synthetic_count} · reversals: {s.excluded_reversal_count}</div>
                ))}
              </div>
            )}
          </section>

          <section className="mf-card mf-stack-sm">
            <div className="mf-row-between">
              <h2 className="mf-h2" style={{ margin: 0 }}><ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />Cost Ledger (₹0/month target)</h2>
              <Badge tone={totalMonthlyInr === 0 ? 'success' : 'warning'}>₹{totalMonthlyInr.toFixed(2)} / mo</Badge>
            </div>
            <div className="mf-row" style={{ flexWrap: 'wrap' }}>
              <input aria-label="Service name" className="mf-input" style={{ maxWidth: 220 }} value={costSvc} onChange={(e) => setCostSvc(e.target.value)} />
              <input aria-label="Monthly INR cost" type="number" className="mf-input" style={{ maxWidth: 120 }} value={costInr} onChange={(e) => setCostInr(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void runAction('pilot/costs', { serviceName: costSvc, tier: 'Free', monthlyCostInr: Number(costInr), freeLimitNote: 'Tracked in /admin/pilot' }, 'Cost entry recorded.')}>Log cost</button>
            </div>
            {costs.map((c) => <div key={c.id} className="mf-card-subtle mf-row-between"><span><strong>{c.service_name}</strong> ({c.tier})</span><span>₹{c.monthly_cost_inr}</span></div>)}
          </section>

          <section className="mf-card mf-stack-sm">
            <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
              <h2 className="mf-h2" style={{ margin: 0 }}>Backup/restore drills</h2>
              <div className="mf-row">
                <Field htmlFor="rto-ms" label="RTO (ms)"><input id="rto-ms" type="number" className="mf-input" style={{ width: 110 }} value={rtoMs} onChange={(e) => setRtoMs(e.target.value)} /></Field>
                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void runAction('pilot/recovery-checks', { measuredRtoMs: Number(rtoMs), tombstonesVerified: true, notes: 'Verified drill receipt' }, 'Recovery drill receipt logged.')}>Log drill</button>
              </div>
            </div>
            {recoveries.map((r) => <div key={r.id} className="mf-card-subtle mf-row-between"><span>{new Date(r.checked_at).toLocaleString()} · RTO {r.measured_rto_ms}ms</span><Badge tone={r.tombstones_verified ? 'success' : 'danger'}>{r.tombstones_verified ? 'Tombstones OK' : 'Incomplete'}</Badge></div>)}
          </section>
        </div>
      )}
    </div>
  );
}
