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
interface RoomInviteRow { id: string; taskId: string; applicantId: string; assignedAssetIds: string[]; expiresAt: number; confersVaultMembership: boolean }
interface WatermarkPreview { evaluatorAlias: string; sha256: string; dataUrl: string }

export default function AssessmentsPage() {
  const { account, loading } = useAuth();
  const [opps, setOpps] = useState<OppOpt[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [invites, setInvites] = useState<RoomInviteRow[]>([]);

  const [opportunityId, setOpportunityId] = useState('');
  const [title, setTitle] = useState('60-minute lighting breakdown');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [paid, setPaid] = useState(false);
  const [confidential, setConfidential] = useState(false);
  const [prodDisallowed, setProdDisallowed] = useState(true);

  const [aliasA, setAliasA] = useState('EV-ALPHA-01');
  const [aliasB, setAliasB] = useState('EV-BETA-02');
  const [previews, setPreviews] = useState<WatermarkPreview[]>([]);

  const [inviteTaskId, setInviteTaskId] = useState('');
  const [inviteApplicantId, setInviteApplicantId] = useState('');
  const [inviteAssets, setInviteAssets] = useState('');
  const [inviteTtl, setInviteTtl] = useState(60);
  const [openAssetByInvite, setOpenAssetByInvite] = useState<Record<string, string>>({});

  const [evalAttemptId, setEvalAttemptId] = useState('');
  const [evalScore, setEvalScore] = useState(80);
  const [evalNotes, setEvalNotes] = useState('');
  const [evalConflict, setEvalConflict] = useState(false);
  const [appealAttemptId, setAppealAttemptId] = useState('');
  const [appealReason, setAppealReason] = useState('');

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    const [oRes, tRes] = await Promise.all([
      apiFetch<{ opportunities: OppOpt[] }>('opportunities/list'),
      apiFetch<{ tasks: TaskRow[]; invites?: RoomInviteRow[] }>('opportunities/assessments/tasks'),
    ]);
    if (oRes.ok) {
      setOpps(oRes.data.opportunities ?? []);
      const qp = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('opportunityId') : null;
      if (!opportunityId && qp && oRes.data.opportunities?.some(o => o.id === qp)) setOpportunityId(qp);
      else if (!opportunityId && oRes.data.opportunities?.[0]?.id) setOpportunityId(oRes.data.opportunities[0].id);
    }
    if (tRes.ok) {
      const nextTasks = tRes.data.tasks ?? [];
      setTasks(nextTasks);
      setInvites(tRes.data.invites ?? []);
      if (!inviteTaskId && nextTasks[0]?.id) setInviteTaskId(nextTasks[0].id);
    }
  }, [opportunityId, inviteTaskId]);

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

  async function handleRoomInvite(e: React.FormEvent) {
    e.preventDefault();
    const assets = inviteAssets.split(',').map(v => v.trim()).filter(Boolean);
    if (!inviteTaskId || assets.length === 0) return;
    setBusy(true); setNotice(null);
    const res = await apiFetch<{ id: string }>('opportunities/assessments/room-invite', {
      method: 'POST',
      body: { taskId: inviteTaskId, applicantId: inviteApplicantId.trim() || undefined, assignedAssetIds: assets, ttlMinutes: Number(inviteTtl) || 60 },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setInviteAssets('');
    await loadAll();
    setNotice({ tone: 'success', text: `Separate assessment room invite created (${res.data.id.slice(0, 8)}…). Zero Vault membership granted.` });
  }

  async function handleRoomOpen(inv: RoomInviteRow) {
    const assetId = (openAssetByInvite[inv.id] ?? inv.assignedAssetIds[0] ?? '').trim();
    if (!assetId) return;
    setBusy(true); setNotice(null);
    const res = await apiFetch<{ allowed: boolean; assetId: string; confersVaultMembership: boolean }>('opportunities/assessments/room-open', {
      method: 'POST', body: { inviteId: inv.id, assetId },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setNotice({ tone: 'success', text: `Assigned asset "${res.data.assetId}" unlocked in isolated assessment room (confersVaultMembership=${String(res.data.confersVaultMembership)}).` });
  }

  async function handleEvaluateAttempt(e: React.FormEvent) {
    e.preventDefault();
    if (!evalAttemptId.trim()) return;
    setBusy(true); setNotice(null);
    const res = await apiFetch<{ status: string }>('opportunities/assessments/evaluate', {
      method: 'POST',
      body: evalConflict
        ? { attemptId: evalAttemptId.trim(), conflictDeclared: true }
        : { attemptId: evalAttemptId.trim(), score: Number(evalScore), notes: evalNotes.trim() },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setNotice({ tone: 'success', text: res.data.status === 'RECUSED' ? 'Conflict declared — evaluator recused from this attempt.' : 'Human evaluation recorded separately from automated suggestions.' });
  }

  async function handleAppealAttempt(e: React.FormEvent) {
    e.preventDefault();
    if (!appealAttemptId.trim() || appealReason.trim().length < 3) return;
    setBusy(true); setNotice(null);
    const res = await apiFetch<{ id?: string; status?: string }>('opportunities/assessments/appeal', {
      method: 'POST', body: { attemptId: appealAttemptId.trim(), reason: appealReason.trim() },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setAppealReason('');
    setNotice({ tone: 'success', text: 'Independent appeal submitted. Original evaluator cannot review it.' });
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

      <div className="mf-grid-2">
        <form className="mf-card mf-stack" onSubmit={handleRoomInvite}>
          <h2 className="mf-h2">Invite to separate assessment room</h2>
          <p className="mf-muted" style={{ margin: 0 }}>Assigns expiring audition assets only — never grants Studio Vault membership (MF-150).</p>
          <Field htmlFor="ri-task" label="Assessment task">
            <select id="ri-task" className="mf-select" value={inviteTaskId} onChange={e => setInviteTaskId(e.target.value)} required>
              {tasks.length === 0 && <option value="">Create a task first</option>}
              {tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </Field>
          <Field htmlFor="ri-app" label="Applicant account ID (optional UUID)">
            <input id="ri-app" className="mf-input mf-mono" value={inviteApplicantId} onChange={e => setInviteApplicantId(e.target.value)} placeholder="Defaults to self for sandbox check" />
          </Field>
          <div className="mf-grid-2">
            <Field htmlFor="ri-assets" label="Assigned asset IDs (comma-separated)">
              <input id="ri-assets" className="mf-input mf-mono" value={inviteAssets} onChange={e => setInviteAssets(e.target.value)} placeholder="scene-01-sides" required />
            </Field>
            <Field htmlFor="ri-ttl" label="TTL (minutes)">
              <input id="ri-ttl" type="number" min={1} max={10080} className="mf-input" value={inviteTtl} onChange={e => setInviteTtl(Number(e.target.value))} />
            </Field>
          </div>
          <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !inviteTaskId}>Create expiring room invite</button>
          {invites.length > 0 && (
            <div className="mf-stack-sm">
              <h3 className="mf-h3" style={{ margin: 0 }}>Active room invites ({invites.length})</h3>
              {invites.map(inv => (
                <div key={inv.id} className="mf-card-subtle mf-stack-sm">
                  <div className="mf-hint mf-mono">Invite {inv.id.slice(0, 8)}… · Expires {new Date(inv.expiresAt).toLocaleString()}</div>
                  <div className="mf-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                    <input
                      aria-label={`Asset ID for invite ${inv.id.slice(0, 8)}`}
                      className="mf-input mf-mono"
                      style={{ flex: 1, minWidth: 140 }}
                      value={openAssetByInvite[inv.id] ?? inv.assignedAssetIds[0] ?? ''}
                      onChange={e => setOpenAssetByInvite(prev => ({ ...prev, [inv.id]: e.target.value }))}
                    />
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void handleRoomOpen(inv)}>Open room asset</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </form>

        <div className="mf-card mf-stack">
          <form className="mf-stack" onSubmit={handleEvaluateAttempt}>
            <h2 className="mf-h2">Human evaluation &amp; recusal (MF-091)</h2>
            <p className="mf-muted" style={{ margin: 0 }}>Task owners record human scores separately from automated suggestions. Self-evaluation is blocked server-side.</p>
            <Field htmlFor="ev-id" label="Attempt ID (UUID)"><input id="ev-id" className="mf-input mf-mono" value={evalAttemptId} onChange={e => setEvalAttemptId(e.target.value)} required /></Field>
            <ToggleSwitch id="ev-recuse" checked={evalConflict} onCheckedChange={setEvalConflict} label="Declare conflict & recuse myself" />
            {!evalConflict && (
              <div className="mf-grid-2">
                <Field htmlFor="ev-score" label="Human score (0–100)"><input id="ev-score" type="number" min={0} max={100} className="mf-input" value={evalScore} onChange={e => setEvalScore(Number(e.target.value))} /></Field>
                <Field htmlFor="ev-notes" label="Notes"><input id="ev-notes" className="mf-input" value={evalNotes} onChange={e => setEvalNotes(e.target.value)} /></Field>
              </div>
            )}
            <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !evalAttemptId.trim()}>{evalConflict ? 'Recuse evaluator' : 'Save human evaluation'}</button>
          </form>
          <hr style={{ border: 0, borderTop: '1px solid var(--mf-border)' }} />
          <form className="mf-stack" onSubmit={handleAppealAttempt}>
            <h3 className="mf-h3" style={{ margin: 0 }}>Appeal an assessment outcome</h3>
            <Field htmlFor="ap-id" label="Attempt ID (UUID)"><input id="ap-id" className="mf-input mf-mono" value={appealAttemptId} onChange={e => setAppealAttemptId(e.target.value)} required /></Field>
            <Field htmlFor="ap-reason" label="Reason"><input id="ap-reason" className="mf-input" value={appealReason} onChange={e => setAppealReason(e.target.value)} required minLength={3} /></Field>
            <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !appealAttemptId.trim() || appealReason.trim().length < 3}>Submit independent appeal</button>
          </form>
        </div>
      </div>
    </div>
  );
}
