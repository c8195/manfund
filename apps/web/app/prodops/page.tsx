'use client';

import { ClipboardCheck, Download, Film, GitBranch, Lock, Receipt, Save, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface ProjectOpt { id: string; title: string }
interface TimelineItem { id: number; event_type: string; summary: string; created_at: string }

export default function ProdOpsPage() {
  const { account, loading } = useAuth();
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [projectId, setProjectId] = useState('');
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [epkPreview, setEpkPreview] = useState<string>('');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [basePhase, setBasePhase] = useState('PRODUCTION_LOCKED');
  const [baseLabel, setBaseLabel] = useState('Shoot Lock v1');

  const [autoKey, setAutoKey] = useState('script-notes-1');
  const [autoText, setAutoText] = useState('');
  const [autoVersion, setAutoVersion] = useState<number | undefined>(undefined);

  const [dept, setDept] = useState('CAMERA');
  const [cat, setCat] = useState('RENTAL');
  const [planned, setPlanned] = useState('10000');
  const [budgetLineId, setBudgetLineId] = useState('');

  const [expDesc, setExpDesc] = useState('');
  const [expAmt, setExpAmt] = useState('5000');
  const [expRef, setExpRef] = useState('receipt-001');
  const [approveClaimId, setApproveClaimId] = useState('');

  const [shootDate, setShootDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [attConsent, setAttConsent] = useState(false);
  const [attNote, setAttNote] = useState('');

  const [lbTitle, setLbTitle] = useState('');
  const [lbUrl, setLbUrl] = useState('');

  const loadProjectsAndTimeline = useCallback(async (pid?: string) => {
    const pr = await apiFetch<{ projects: ProjectOpt[] }>('opportunities/projects');
    let activePid = pid ?? projectId;
    if (pr.ok) {
      const list = pr.data.projects ?? [];
      setProjects(list);
      if (!activePid && list[0]?.id) { activePid = list[0].id; setProjectId(list[0].id); }
    }
    if (activePid) {
      const g = await apiFetch<{ timeline: TimelineItem[] }>(`prodops/graph?projectId=${encodeURIComponent(activePid)}`);
      if (g.ok) setTimeline(g.data.timeline ?? []);
    }
  }, [projectId]);

  useEffect(() => {
    if (account?.status === 'CONTACTS_VERIFIED' && account.ageEligible) void loadProjectsAndTimeline();
  }, [account, loadProjectsAndTimeline]);

  async function runAction(endpoint: string, body: unknown, okMsg: string, onSuccess?: (data: Record<string, unknown>) => void) {
    setBusy(true); setNotice(null);
    const res = await apiFetch<Record<string, unknown>>(endpoint, { method: 'POST', body });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    onSuccess?.(res.data);
    await loadProjectsAndTimeline(projectId);
    setNotice({ tone: 'success', text: okMsg });
  }

  async function exportEpk() {
    if (!projectId) return;
    setBusy(true); setNotice(null);
    const res = await apiFetch<Record<string, unknown>>(`prodops/epk?projectId=${encodeURIComponent(projectId)}`);
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setEpkPreview(JSON.stringify(res.data, null, 2));
    setNotice({ tone: 'success', text: 'EPK evidence pack generated (legalClearanceCertificate = false).' });
  }

  if (loading) return <div className="mf-card">Loading Vault Ops…</div>;
  if (!account) return <div className="mf-card mf-stack"><h1 className="mf-h1">Sign in to open Production Vault Ops</h1><Link href="/login" className="mf-btn mf-btn-primary">Sign in</Link></div>;

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Phase L3 · Non-Transactional Vault Ops (MF-134–146 / MF-152 / MF-154)</p>
          <h1 className="mf-h1">Production ops, budgets &amp; attendance</h1>
          <p className="mf-lead">Zero payment execution (ADR-012) and zero biometrics (ADR-019). Two-person expense approval blocks self-approval; EPK exports are evidence only.</p>
        </div>
        <Badge tone="warning"><Lock size={12} /> Non-transactional</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Field htmlFor="po-proj" label="Active project">
        <select id="po-proj" className="mf-select" value={projectId} onChange={e => { setProjectId(e.target.value); void loadProjectsAndTimeline(e.target.value); }}>
          {projects.length === 0 && <option value="">Create a project first on /projects</option>}
          {projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
      </Field>

      <div className="mf-grid-2">
        <div className="mf-stack">
          <form className="mf-card mf-stack-sm" onSubmit={e => { e.preventDefault(); void runAction('prodops/baseline', { projectId, phase: basePhase, label: baseLabel }, 'Production baseline recorded.'); }}>
            <h2 className="mf-h2"><ShieldCheck size={16} /> Production lock baseline (MF-135)</h2>
            <select className="mf-select" value={basePhase} onChange={e => setBasePhase(e.target.value)}>
              {['DEVELOPMENT', 'PRE_PRODUCTION', 'PRODUCTION_LOCKED', 'POST_PRODUCTION', 'WRAPPED'].map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <input className="mf-input" value={baseLabel} onChange={e => setBaseLabel(e.target.value)} required />
            <button type="submit" className="mf-btn mf-btn-primary btn-sm" disabled={busy || !projectId}>Save baseline</button>
          </form>

          <form className="mf-card mf-stack-sm" onSubmit={e => { e.preventDefault(); void runAction('prodops/budgets', { projectId, department: dept, category: cat, plannedAmount: Number(planned) }, 'Budget line added.', d => setBudgetLineId(String(d.id ?? ''))); }}>
            <h2 className="mf-h2"><Receipt size={16} /> Non-transactional budget &amp; expenses (MF-141/142/154)</h2>
            <div className="mf-grid-2">
              <input className="mf-input" value={dept} onChange={e => setDept(e.target.value)} placeholder="Department" />
              <input className="mf-input" value={cat} onChange={e => setCat(e.target.value)} placeholder="Category" />
            </div>
            <input className="mf-input" type="number" value={planned} onChange={e => setPlanned(e.target.value)} placeholder="Planned INR" />
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !projectId}>Add budget line</button>
            <hr style={{ border: 0, borderTop: '1px solid var(--mf-border)' }} />
            <input className="mf-input" placeholder="Expense description (min 5 chars)" value={expDesc} onChange={e => setExpDesc(e.target.value)} />
            <div className="mf-grid-2">
              <input className="mf-input" type="number" value={expAmt} onChange={e => setExpAmt(e.target.value)} placeholder="Amount" />
              <input className="mf-input mf-mono" value={expRef} onChange={e => setExpRef(e.target.value)} placeholder="Receipt ref" />
            </div>
            <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !projectId || expDesc.trim().length < 5} onClick={() => void runAction('prodops/expenses', { projectId, budgetLineId: budgetLineId || undefined, description: expDesc, amount: Number(expAmt), receiptRef: expRef }, 'Expense claim submitted (payment_execution_enabled = false).', d => setApproveClaimId(String(d.id ?? '')))}>Submit expense claim</button>
            <input className="mf-input mf-mono" placeholder="Claim UUID for two-person approval" value={approveClaimId} onChange={e => setApproveClaimId(e.target.value)} />
            <div className="mf-row" style={{ gap: '0.4rem' }}>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !approveClaimId.trim()} onClick={() => void runAction('prodops/expenses/approve', { claimId: approveClaimId.trim(), stage: 1 }, 'Stage 1 approved (no self-approval).')}>Approve stage 1</button>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !approveClaimId.trim()} onClick={() => void runAction('prodops/expenses/approve', { claimId: approveClaimId.trim(), stage: 2 }, 'Stage 2 approved (APPROVED_NO_PAYOUT).')}>Approve stage 2</button>
            </div>
          </form>

          <form className="mf-card mf-stack-sm" onSubmit={e => { e.preventDefault(); void runAction('prodops/attendance', { projectId, shootDate, consentOptIn: attConsent, biometricRequested: false, note: attNote }, 'Opt-in attendance logged (zero biometrics collected).'); }}>
            <h2 className="mf-h2"><ClipboardCheck size={16} /> Consent-first attendance (MF-146 / ADR-019)</h2>
            <input className="mf-input" type="date" value={shootDate} onChange={e => setShootDate(e.target.value)} required />
            <input className="mf-input" placeholder="Check-in note" value={attNote} onChange={e => setAttNote(e.target.value)} />
            <ToggleSwitch id="att-opt" checked={attConsent} onCheckedChange={setAttConsent} label="I explicitly opt in (no biometrics / selfies collected)" />
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !projectId || !attConsent}>Log check-in</button>
          </form>
        </div>

        <div className="mf-stack">
          <form className="mf-card mf-stack-sm" onSubmit={e => { e.preventDefault(); void runAction('prodops/autosave', { resourceKey: autoKey, content: { text: autoText }, expectedVersion: autoVersion }, 'Autosave draft stored.', d => setAutoVersion(Number(d.version))); }}>
            <h2 className="mf-h2"><Save size={16} /> Version-checked autosave (MF-138)</h2>
            <input className="mf-input mf-mono" value={autoKey} onChange={e => { setAutoKey(e.target.value); setAutoVersion(undefined); }} />
            <textarea className="mf-textarea" value={autoText} onChange={e => setAutoText(e.target.value)} placeholder="Draft content…" />
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Save draft {autoVersion ? `(v${autoVersion})` : ''}</button>
          </form>

          <form className="mf-card mf-stack-sm" onSubmit={e => { e.preventDefault(); void runAction('prodops/lookbook', { projectId, title: lbTitle, embedUrl: lbUrl }, 'Lookbook mood reel reference added.'); }}>
            <h2 className="mf-h2"><Film size={16} /> Lookbook mood reel embed (MF-152)</h2>
            <input className="mf-input" placeholder="Title" value={lbTitle} onChange={e => setLbTitle(e.target.value)} required />
            <input className="mf-input" placeholder="https://vimeo.com/..." value={lbUrl} onChange={e => setLbUrl(e.target.value)} required />
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !projectId}>Add embed</button>
          </form>

          <section className="mf-card mf-stack-sm">
            <h2 className="mf-h2"><Download size={16} /> EPK &amp; chain-of-title export (MF-144)</h2>
            <p className="mf-hint" style={{ margin: 0 }}>Compiled evidence pack only — never a legal clearance certificate.</p>
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !projectId} onClick={() => void exportEpk()}>Generate EPK JSON</button>
            {epkPreview && <pre className="mf-card-subtle mf-mono" style={{ fontSize: '0.75rem', overflowX: 'auto' }}>{epkPreview}</pre>}
          </section>

          <section className="mf-card mf-stack-sm">
            <h2 className="mf-h2"><GitBranch size={16} /> Activity timeline ({timeline.length})</h2>
            {timeline.length === 0 ? <p className="mf-muted" style={{ margin: 0 }}>No events recorded for this project yet.</p> : timeline.map(t => (
              <div key={t.id} className="mf-card-subtle mf-row-between">
                <span><strong>{t.event_type}</strong> — {t.summary}</span>
                <span className="mf-hint">{new Date(t.created_at).toLocaleString()}</span>
              </div>
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}
