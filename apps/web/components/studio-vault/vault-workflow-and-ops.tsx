'use client';

import { BarChart3, CheckCircle2, Mail, RotateCcw, Search, ShieldCheck, UserCheck } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Field } from '../ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';

interface WorkflowStep {
  id: string;
  stepOrder: number;
  stepKey: string;
  title: string;
  phaseGroup: string;
  checklistItems: string[];
  loopTargetStepKey?: string | null;
  status: string;
  loopCount: number;
  lastNote: string;
}

interface WorkflowState {
  initialized: boolean;
  templateType?: string;
  currentStepKey?: string;
  totalLoops?: number;
  steps: WorkflowStep[];
}

interface SearchResult {
  docs: Array<{ id: string; title: string; docKind: string; folderName: string }>;
  tasks: Array<{ id: string; title: string; department: string; status: string }>;
  roster: Array<{ memberId: string; handle: string; department: string; roleTitle: string }>;
  workflowSteps: Array<{ stepKey: string; title: string; phaseGroup: string; status: string }>;
  expenses: Array<{ id: string; description: string; amount: number; status: string }>;
}

interface AnalyticsData {
  taskProgress: { total: number; done: number; percent: number };
  workflowProgress: { total: number; approved: number; percent: number };
  budget: { planned: number; approvedNoPayout: number; pending: number; burnPercent: number; paymentExecutionEnabled: boolean };
  pendingApprovals: { docChanges: number; expenses: number; nsfwIncidents: number; total: number };
  grants: { active: number; revoked: number };
  activeUploadFreezes: number;
  activeLockdownSessions: number;
}

interface AdvisoryData {
  advisoryOnly: boolean;
  automatedRejectionAllowed: boolean;
  requiresHumanReview: boolean;
  applicationStatusCounts: Record<string, number>;
  interviewRoundCount: number;
  humanEvaluatedAttempts: number;
  openAppealsCount: number;
  policyNote: string;
}

export function VaultWorkflowAndOps({ projectId, isOwner }: { projectId: string; isOwner: boolean }) {
  const [wf, setWf] = useState<WorkflowState>({ initialized: false, steps: [] });
  const [tplType, setTplType] = useState('FEATURE_FILM');
  const [searchQ, setSearchQ] = useState('');
  const [searchRes, setSearchRes] = useState<SearchResult | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [advisory, setAdvisory] = useState<AdvisoryData | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    const wfRes = await apiGet<'engagements/vault/workflow', WorkflowState>('engagements/vault/workflow', { projectId });
    if (wfRes.ok) {
      setWf(wfRes.data);
    } else {
      setNotice({ tone: 'danger', text: `Could not load workflow checklist: ${formatApiError(wfRes.error, wfRes.status)}` });
    }
    if (isOwner) {
      const [anRes, adRes] = await Promise.all([
        apiGet<'engagements/vault/analytics', AnalyticsData>('engagements/vault/analytics', { projectId }),
        apiGet<'engagements/vault/hiring-advisory', AdvisoryData>('engagements/vault/hiring-advisory', { projectId }),
      ]);
      if (anRes.ok) setAnalytics(anRes.data);
      else if (wfRes.ok) setNotice({ tone: 'warning', text: `Could not load Vault analytics: ${formatApiError(anRes.error, anRes.status)}` });
      if (adRes.ok) setAdvisory(adRes.data);
    }
  }, [projectId, isOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  async function initWorkflow() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'engagements/vault/workflow/init', WorkflowState>('engagements/vault/workflow/init', {
      projectId,
      templateType: tplType,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setWf(res.data);
    setNotice({ tone: 'success', text: `Workflow initialized from ${tplType} template.` });
    await load();
  }

  async function updateStep(stepKey: string, status: 'APPROVED' | 'REJECTED' | 'INCOMPLETE') {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'engagements/vault/workflow/step', WorkflowState>('engagements/vault/workflow/step', {
      projectId,
      stepKey,
      status,
      note: status === 'APPROVED' ? 'Checklist approved' : 'Loop-back requested for rework',
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setWf(res.data);
    setNotice({ tone: 'success', text: status === 'APPROVED' ? `${stepKey} approved.` : `${stepKey} looped back for revision.` });
    await load();
  }

  async function runSearch(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await apiGet<'engagements/vault/search', SearchResult>('engagements/vault/search', { projectId, q: searchQ });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setSearchRes(res.data);
  }

  async function sendDigest() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'engagements/vault/daily-digest', { enqueuedCount: number; subject: string }>('engagements/vault/daily-digest', { projectId });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Daily digest enqueued for ${res.data.enqueuedCount} active recipient(s) (revoked members & private notes excluded).` });
  }

  return (
    <div className="mf-stack">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {/* Universal Project-Scoped Search */}
      <form onSubmit={runSearch} className="mf-card-subtle mf-stack-sm">
        <h3 className="mf-h3" style={{ margin: 0 }}><Search size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} /> Universal Project-Scoped Vault Search</h3>
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          <input className="mf-input" aria-label="Search Studio Vault" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder="Search docs, tasks, roster, workflow, expenses…" />
          <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm">Search</button>
        </div>
        {searchRes && (
          <div className="mf-stack-sm" style={{ fontSize: '0.84rem' }}>
            <div className="mf-hint">
              Found: <strong>{searchRes.docs.length}</strong> docs · <strong>{searchRes.tasks.length}</strong> tasks · <strong>{searchRes.roster.length}</strong> crew · <strong>{searchRes.workflowSteps.length}</strong> workflow steps
              {isOwner && <> · <strong>{searchRes.expenses.length}</strong> expenses</>}
            </div>
            {(searchRes.docs.length > 0 || searchRes.tasks.length > 0 || searchRes.roster.length > 0 || searchRes.workflowSteps.length > 0 || (isOwner && searchRes.expenses.length > 0)) && (
              <div className="mf-stack-sm" style={{ maxHeight: 220, overflowY: 'auto', padding: '0.45rem 0.65rem', background: 'var(--mf-surface)', borderRadius: 8, border: '1px solid var(--mf-border)' }}>
                {searchRes.docs.map((d) => (
                  <div key={`doc-${d.id}`}><strong>[Doc]</strong> {d.title} <span className="mf-hint">({d.folderName} · {d.docKind})</span></div>
                ))}
                {searchRes.tasks.map((tk) => (
                  <div key={`task-${tk.id}`}><strong>[Task]</strong> {tk.title} <span className="mf-hint">({tk.department} · {tk.status})</span></div>
                ))}
                {searchRes.roster.map((r) => (
                  <div key={`crew-${r.memberId}`}><strong>[Crew]</strong> {r.handle} <span className="mf-hint">({r.roleTitle} · {r.department})</span></div>
                ))}
                {searchRes.workflowSteps.map((ws) => (
                  <div key={`wf-${ws.stepKey}`}><strong>[Workflow]</strong> {ws.title} <span className="mf-hint">({ws.phaseGroup} · {ws.status})</span></div>
                ))}
                {isOwner && searchRes.expenses.map((ex) => (
                  <div key={`exp-${ex.id}`}><strong>[Expense]</strong> {ex.description} <span className="mf-hint">({ex.amount} · {ex.status})</span></div>
                ))}
              </div>
            )}
          </div>
        )}
      </form>

      {/* Project-Type Workflow Templates */}
      <div className="mf-card-subtle mf-stack-sm">
        <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <h3 className="mf-h3" style={{ margin: 0 }}>Project Workflow Flowchart &amp; Checklists</h3>
          {wf.initialized && <Badge tone="info">{wf.templateType} · Loops: {wf.totalLoops ?? 0}</Badge>}
        </div>
        {isOwner && (
          <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <Field htmlFor={`wf-tpl-${projectId}`} label="Template">
              <select id={`wf-tpl-${projectId}`} className="mf-select" value={tplType} onChange={(e) => setTplType(e.target.value)}>
                <option value="FEATURE_FILM">Feature Film</option>
                <option value="SHORT_FILM">Short Film</option>
                <option value="MUSIC_SCORE">Music / Score</option>
                <option value="REELS">Reels / Vertical Series</option>
              </select>
            </Field>
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void initWorkflow()} style={{ alignSelf: 'flex-end' }}>
              {wf.initialized ? 'Reset Template' : 'Initialize Workflow'}
            </button>
          </div>
        )}
        {wf.steps.length > 0 && (
          <div className="mf-stack-sm">
            {wf.steps.map((s) => (
              <div key={s.stepKey} style={{ padding: '0.55rem 0.7rem', background: 'var(--mf-surface)', borderRadius: 8, border: '1px solid var(--mf-border)' }}>
                <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                  <div>
                    <strong>{s.stepOrder}. {s.title}</strong> <span className="mf-hint">({s.phaseGroup})</span>
                    {s.loopCount > 0 && <Badge tone="warning">Looped {s.loopCount}x</Badge>}
                  </div>
                  <Badge tone={s.status === 'APPROVED' ? 'success' : s.status === 'REJECTED' || s.status === 'INCOMPLETE' ? 'danger' : 'info'}>{s.status}</Badge>
                </div>
                <ul className="mf-hint" style={{ margin: '0.3rem 0', paddingLeft: '1.2rem', fontSize: '0.8rem' }}>
                  {s.checklistItems.map((item) => <li key={item}>{item}</li>)}
                </ul>
                {isOwner && (
                  <div className="mf-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                    <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void updateStep(s.stepKey, 'APPROVED')}>
                      <CheckCircle2 size={13} /> Approve Step
                    </button>
                    {s.loopTargetStepKey && (
                      <>
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void updateStep(s.stepKey, 'INCOMPLETE')}>
                          <RotateCcw size={13} /> Incomplete &amp; Loop
                        </button>
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void updateStep(s.stepKey, 'REJECTED')}>
                          <RotateCcw size={13} /> Reject &amp; Loop to {s.loopTargetStepKey}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Owner Analytics + Daily Progress Email Digest */}
      {isOwner && analytics && (
        <div className="mf-card-subtle mf-stack-sm">
          <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 className="mf-h3" style={{ margin: 0 }}><BarChart3 size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} /> Owner Dashboard Analytics</h3>
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void sendDigest()}>
              <Mail size={13} /> Send Daily Progress Digest
            </button>
          </div>
          <div className="mf-grid-2" style={{ fontSize: '0.86rem' }}>
            <div><strong>Tasks Done:</strong> {analytics.taskProgress.done}/{analytics.taskProgress.total} ({analytics.taskProgress.percent}%)</div>
            <div><strong>Workflow Approved:</strong> {analytics.workflowProgress.approved}/{analytics.workflowProgress.total} ({analytics.workflowProgress.percent}%)</div>
            <div><strong>Budget Burn (No Payout):</strong> ₹{analytics.budget.approvedNoPayout} / ₹{analytics.budget.planned} ({analytics.budget.burnPercent}%)</div>
            <div><strong>Pending Approvals:</strong> {analytics.pendingApprovals.total} (Docs {analytics.pendingApprovals.docChanges}, Exp {analytics.pendingApprovals.expenses}, NSFW {analytics.pendingApprovals.nsfwIncidents})</div>
            <div><strong>Vault Grants:</strong> {analytics.grants.active} active / {analytics.grants.revoked} revoked</div>
            <div><strong>Safety State:</strong> {analytics.activeUploadFreezes} upload freeze(s) · {analytics.activeLockdownSessions} active session(s)</div>
          </div>
        </div>
      )}

      {/* MF-098 Advisory Hiring / Assessment Summary */}
      {isOwner && advisory && (
        <div className="mf-card-subtle mf-stack-sm">
          <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 className="mf-h3" style={{ margin: 0 }}><UserCheck size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} /> Advisory Hiring Summary (MF-098)</h3>
            <Badge tone="info"><ShieldCheck size={12} /> Human Review Only</Badge>
          </div>
          <p className="mf-hint" style={{ margin: 0, fontSize: '0.84rem' }}>{advisory.policyNote}</p>
          <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.6rem', fontSize: '0.86rem' }}>
            <span>Interviews: <strong>{advisory.interviewRoundCount}</strong></span>
            <span>Human evaluations: <strong>{advisory.humanEvaluatedAttempts}</strong></span>
            <span>Open appeals: <strong>{advisory.openAppealsCount}</strong></span>
            {Object.entries(advisory.applicationStatusCounts || {}).map(([st, cnt]) => (
              <span key={st}>{st}: <strong>{cnt}</strong></span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
