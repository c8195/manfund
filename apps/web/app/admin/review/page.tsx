'use client';

import { CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';

interface AdminProject {
  id: string; ownerId: string; title: string; format: string; region: string;
  primaryLanguage: string; publisherVerified: boolean; photoIdLiveMatch: boolean;
  evidenceStatus: string; evidenceRef: string | null;
}

interface HeldTask {
  id: string; ownerId: string; opportunityId: string; title: string;
  durationMinutes: number; paid: boolean; status: string; holdReason: string | null;
}

export default function OpportunityAdminReviewPage() {
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [heldTasks, setHeldTasks] = useState<HeldTask[]>([]);
  const [evidenceRefs, setEvidenceRefs] = useState<Record<string, string>>({});
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ projects: AdminProject[]; heldTasks: HeldTask[] }>('opportunities/admin/review', {
      method: 'POST',
      body: { action: 'LIST' },
    });
    if (!res.ok) {
      setAllowed(false);
      setNotice({ tone: 'warning', text: 'Access denied (403). Requires an active timed "opportunities" reviewer grant and session-bound TOTP/MFA assertion. Self-approval is always blocked.' });
      return;
    }
    setAllowed(true);
    setProjects(res.data.projects ?? []);
    setHeldTasks(res.data.heldTasks ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function actProject(projectId: string, action: 'APPROVE_PROJECT' | 'WITHDRAW_PROJECT' | 'REJECT_PROJECT') {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('opportunities/admin/review', {
      method: 'POST',
      body: { action, projectId, evidenceRef: (evidenceRefs[projectId] ?? '').trim() || 'rev_evidence_ok' },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await load();
    setNotice({ tone: 'success', text: `Recorded ${action} in immutable admin_event log.` });
  }

  async function actTask(taskId: string, action: 'RELEASE_TASK' | 'CLOSE_TASK') {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('opportunities/admin/review', {
      method: 'POST',
      body: { action, taskId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await load();
    setNotice({ tone: 'success', text: `Assessment task updated (${action}).` });
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B05 · Trusted Reviewer Console (MF-079 / MF-089)</p>
          <h1 className="mf-h1">Project &amp; assessment review</h1>
          <p className="mf-lead">Independent reviewers approve publisher identity + project evidence and resolve anti-free-labor holds. Zero default admins are provisioned.</p>
        </div>
        <div className="mf-row">
          <Link href="/admin/profile" className="mf-btn mf-btn-secondary mf-btn-sm">Taxonomy &amp; Reel Admin</Link>
          <Link href="/projects" className="mf-btn mf-btn-ghost mf-btn-sm">Back to Projects</Link>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {allowed === false && (
        <div className="mf-card mf-stack">
          <div className="mf-row"><ShieldAlert size={22} color="#a6540d" /><h2 className="mf-h2" style={{ margin: 0 }}>Reviewer grant &amp; MFA required</h2></div>
          <p className="mf-muted" style={{ margin: 0 }}>
            Ordinary creator sessions cannot verify their own projects (`publisher_verified` and `evidence_status` are column-locked in PostgreSQL). A trusted operator grants timed `opportunities` capability plus session-bound MFA in `mf_profile.admin_capability`.
          </p>
        </div>
      )}

      {allowed === true && (
        <>
          <section className="mf-card mf-stack">
            <div className="mf-row-between">
              <div className="mf-row"><ShieldCheck size={19} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>Projects ({projects.length})</h2></div>
              <Badge tone="info">Self-approval denied</Badge>
            </div>
            {projects.length === 0 ? <p className="mf-muted">No projects in queue.</p> : projects.map(p => (
              <div key={p.id} className="mf-card-subtle mf-stack-sm">
                <div className="mf-row-between">
                  <strong>{p.title} ({p.format})</strong>
                  <Badge tone={p.evidenceStatus === 'APPROVED' && p.publisherVerified ? 'success' : 'warning'}>{p.evidenceStatus}</Badge>
                </div>
                <div className="mf-muted">{p.region} · {p.primaryLanguage} · Owner: <code className="mf-mono">{p.ownerId.slice(0, 8)}…</code></div>
                <Field htmlFor={`ev-${p.id}`} label="Evidence reference">
                  <input
                    id={`ev-${p.id}`}
                    className="mf-input mf-mono"
                    placeholder="ev_verified_callsheet_01"
                    value={evidenceRefs[p.id] ?? p.evidenceRef ?? ''}
                    onChange={e => setEvidenceRefs(prev => ({ ...prev, [p.id]: e.target.value }))}
                  />
                </Field>
                <div className="mf-row">
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => actProject(p.id, 'APPROVE_PROJECT')}>
                    <CheckCircle2 size={14} /> Approve Publisher &amp; Evidence
                  </button>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => actProject(p.id, 'WITHDRAW_PROJECT')}>
                    Withdraw Evidence
                  </button>
                  <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => actProject(p.id, 'REJECT_PROJECT')}>
                    <XCircle size={14} /> Reject
                  </button>
                </div>
              </div>
            ))}
          </section>

          <section className="mf-card mf-stack">
            <h2 className="mf-h2">Held assessment tasks ({heldTasks.length})</h2>
            {heldTasks.length === 0 ? <p className="mf-muted">No tasks currently held by anti-free-labor caps.</p> : heldTasks.map(t => (
              <div key={t.id} className="mf-card-subtle mf-row-between">
                <div>
                  <strong>{t.title}</strong>
                  <div className="mf-muted">{t.durationMinutes} min · {t.paid ? 'Paid' : 'Unpaid'} · {t.holdReason}</div>
                </div>
                <div className="mf-row">
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => actTask(t.id, 'RELEASE_TASK')}>Release</button>
                  <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => actTask(t.id, 'CLOSE_TASK')}>Close</button>
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
