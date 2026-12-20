'use client';

import { Eye, Lock, Scale, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface TaskRow {
  id: string; title: string; craftId: string; durationMinutes: number;
  paid: boolean; confidential: boolean; requiresAssessmentRoom: boolean;
  status: string; holdReason: string | null;
}
interface OppOpt { id: string; title: string; craftId: string }
interface WatermarkPreview { evaluatorAlias: string; sha256: string; dataUrl: string }

export default function AssessmentsPage() {
  const { account, loading } = useAuth();
  const [opps, setOpps] = useState<OppOpt[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);

  const [opportunityId, setOpportunityId] = useState('');
  const [title, setTitle] = useState('60-minute lighting breakdown');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [paid, setPaid] = useState(false);
  const [confidential, setConfidential] = useState(false);
  const [prodDisallowed, setProdDisallowed] = useState(true);

  const [aliasA, setAliasA] = useState('EV-ALPHA-01');
  const [aliasB, setAliasB] = useState('EV-BETA-02');
  const [previews, setPreviews] = useState<WatermarkPreview[]>([]);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    const [oRes, tRes] = await Promise.all([
      apiFetch<{ opportunities: OppOpt[] }>('opportunities/list'),
      apiFetch<{ tasks: TaskRow[] }>('opportunities/assessments/tasks'),
    ]);
    if (oRes.ok) {
      setOpps(oRes.data.opportunities ?? []);
      const qp = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('opportunityId') : null;
      if (!opportunityId && qp && oRes.data.opportunities?.some(o => o.id === qp)) setOpportunityId(qp);
      else if (!opportunityId && oRes.data.opportunities?.[0]?.id) setOpportunityId(oRes.data.opportunities[0].id);
    }
    if (tRes.ok) setTasks(tRes.data.tasks ?? []);
  }, [opportunityId]);

  useEffect(() => {
    if (account?.status === 'CONTACTS_VERIFIED' && account.ageEligible) {
      void loadAll();
    }
  }, [account, loadAll]);

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    const opp = opps.find(o => o.id === opportunityId);
    if (!opp) {
      setNotice({ tone: 'warning', text: 'Create a role call first on /opportunities.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ status: string; holdReason: string | null }>('opportunities/assessments/tasks', {
      method: 'POST',
      body: {
        opportunityId: opp.id, craftId: opp.craftId, title: title.trim(),
        durationMinutes: Number(durationMinutes), paid, confidential, productionUseDisallowed: prodDisallowed,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await loadAll();
    setNotice({
      tone: res.data.status === 'HELD_FOR_REVIEW' ? 'warning' : 'success',
      text: res.data.status === 'HELD_FOR_REVIEW'
        ? 'Task held for review by anti-free-labor cap (>120 min unpaid or production use enabled).'
        : 'Skill task saved. Never grants reusable credentials.',
    });
  }

  async function handleGenerateWatermarks() {
    setBusy(true);
    setNotice(null);
    const [r1, r2] = await Promise.all([
      apiFetch<WatermarkPreview>('opportunities/assessments/watermark', { method: 'POST', body: { evaluatorAlias: aliasA.trim() } }),
      apiFetch<WatermarkPreview>('opportunities/assessments/watermark', { method: 'POST', body: { evaluatorAlias: aliasB.trim() } }),
    ]);
    setBusy(false);
    if (!r1.ok || !r2.ok) {
      setNotice({ tone: 'danger', text: formatApiError(r1.error ?? r2.error, r1.status) });
      return;
    }
    setPreviews([r1.data, r2.data]);
    setNotice({
      tone: 'success',
      text: r1.data.sha256 !== r2.data.sha256
        ? 'Two cryptographically distinct watermarked PNGs rendered via sharp@0.35.6 (original URL never exposed).'
        : 'Unexpected matching hashes.',
    });
  }

  if (loading) return <div className="mf-card">Loading assessments…</div>;
  if (!account || account.status !== 'CONTACTS_VERIFIED' || !account.ageEligible) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">Verify your account to access assessments</h1>
        <Link href="/signup" className="mf-btn mf-btn-primary">Continue verification</Link>
      </div>
    );
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B05 · Assessment Fairness &amp; Separate Room (MF-089 – MF-091 / MF-150)</p>
          <h1 className="mf-h1">Assessments &amp; watermark previews</h1>
          <p className="mf-lead">Anti-free-labor caps hold excessive unpaid work. Confidential auditions require a separate expiring room (never grants Vault membership).</p>
        </div>
        <Badge tone="info"><Lock size={12} /> Vault isolated</Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <form className="mf-card mf-stack" onSubmit={handleCreateTask}>
          <h2 className="mf-h2">Create opt-in skill task</h2>
          <Field htmlFor="as-opp" label="Role call">
            <select id="as-opp" className="mf-select" value={opportunityId} onChange={e => setOpportunityId(e.target.value)} required>
              {opps.length === 0 && <option value="">Create a role call first</option>}
              {opps.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}
            </select>
          </Field>
          <Field htmlFor="as-title" label="Task title">
            <input id="as-title" className="mf-input" value={title} onChange={e => setTitle(e.target.value)} required />
          </Field>
          <Field htmlFor="as-dur" label="Duration (minutes)" hint="Unpaid tasks over 120 minutes are automatically HELD_FOR_REVIEW.">
            <input id="as-dur" type="number" min={5} max={1000} className="mf-input" value={durationMinutes} onChange={e => setDurationMinutes(Number(e.target.value))} />
          </Field>
          <div className="mf-card-subtle mf-stack-sm">
            <ToggleSwitch id="as-paid" checked={paid} onCheckedChange={setPaid} label="Paid skill task" />
            <ToggleSwitch id="as-conf" checked={confidential} onCheckedChange={setConfidential} label="Confidential audition (requires separate assessment room)" />
            <ToggleSwitch id="as-no-prod" checked={prodDisallowed} onCheckedChange={setProdDisallowed} label="Production use strictly disallowed" />
          </div>
          <button type="submit" className="mf-btn mf-btn-primary" disabled={busy || !opportunityId}>
            <Scale size={16} /> Save assessment task
          </button>
        </form>

        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <h2 className="mf-h2" style={{ margin: 0 }}>Per-evaluator watermark lab (Sharp)</h2>
            <Badge tone="success">MF-090</Badge>
          </div>
          <p className="mf-muted" style={{ margin: 0 }}>Generates two distinct PNG derivatives stamped with separate opaque evaluator aliases — no original file URL is ever exposed.</p>
          <div className="mf-grid-2">
            <Field htmlFor="wm-a" label="Evaluator A alias"><input id="wm-a" className="mf-input mf-mono" value={aliasA} onChange={e => setAliasA(e.target.value)} /></Field>
            <Field htmlFor="wm-b" label="Evaluator B alias"><input id="wm-b" className="mf-input mf-mono" value={aliasB} onChange={e => setAliasB(e.target.value)} /></Field>
          </div>
          <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleGenerateWatermarks}>
            <Eye size={16} /> Render watermarked previews
          </button>
          {previews.length === 2 && (
            <div className="mf-grid-2">
              {previews.map(p => (
                <div key={p.evaluatorAlias} className="mf-card-subtle mf-stack-sm">
                  <strong>{p.evaluatorAlias}</strong>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.dataUrl} alt={`Watermarked sample for ${p.evaluatorAlias}`} style={{ width: '100%', borderRadius: 8 }} />
                  <span className="mf-hint mf-mono" style={{ overflowWrap: 'anywhere' }}>SHA-256: {p.sha256.slice(0, 20)}…</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <section className="mf-card mf-stack">
        <h2 className="mf-h2">Your assessment tasks ({tasks.length})</h2>
        {tasks.length === 0 ? (
          <p className="mf-muted" style={{ margin: 0 }}>No skill tasks created yet.</p>
        ) : tasks.map(t => (
          <div key={t.id} className="mf-card-subtle mf-row-between">
            <div>
              <strong>{t.title}</strong>
              <div className="mf-muted">{t.durationMinutes} min · {t.paid ? 'Paid' : 'Unpaid'} · {t.requiresAssessmentRoom ? 'Separate Room Required' : 'Standard Browser'}</div>
            </div>
            <div className="mf-row">
              {t.holdReason && <Badge tone="warning"><ShieldAlert size={12} /> {t.holdReason}</Badge>}
              <Badge tone={t.status === 'OPEN' ? 'success' : 'warning'}>{t.status}</Badge>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
