'use client';

import { Eye, Lock, Scale, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AccountHandlePicker, Alert, Badge, EmptyState, Field, Skeleton, ToggleSwitch } from '../../components/ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';

interface TaskRow {
  id: string; title: string; craftId: string; durationMinutes: number;
  paid: boolean; confidential: boolean; requiresAssessmentRoom: boolean;
  status: string; holdReason: string | null;
}
interface OppOpt { id: string; title: string; craftId: string }
interface RoomInviteRow { id: string; taskId: string; applicantId: string; assignedAssetIds: string[]; expiresAt: number; confersVaultMembership: boolean }
interface AttemptRow { id: string; taskId: string; applicantHandle?: string | null; status: string; submissionSummary?: string }
interface WatermarkPreview { evaluatorAlias: string; sha256: string; dataUrl: string }

const ASSESS_COPY: Record<
  Locale,
  {
    eyebrow: string;
    title: string;
    subtitle: string;
    vaultIsolated: string;
    applicantPickerLabel: string;
    attemptSelectLabel: string;
    appealAttemptLabel: string;
    noAttemptsOption: string;
  }
> = {
  en: {
    eyebrow: 'B05 · Assessment Fairness & Separate Room (MF-089 – MF-091 / MF-150)',
    title: 'Assessments & watermark previews',
    subtitle: 'Anti-free-labor caps hold excessive unpaid work. Confidential auditions require a separate expiring room (never grants Vault membership).',
    vaultIsolated: 'Vault isolated',
    applicantPickerLabel: 'Applicant @handle (optional)',
    attemptSelectLabel: 'Submitted attempt',
    appealAttemptLabel: 'Attempt to appeal',
    noAttemptsOption: 'No submitted attempts loaded yet',
  },
  hi: {
    eyebrow: 'B05 · मूल्यांकन निष्पक्षता व पृथक कक्ष (MF-089 – MF-091 / MF-150)',
    title: 'मूल्यांकन व वॉटरमार्क पूर्वावलोकन',
    subtitle: 'निःशुल्क श्रम सीमा अत्यधिक अवैतनिक कार्य रोकती है। गोपनीय ऑडिशन के लिए अलग समयबद्ध कक्ष आवश्यक है।',
    vaultIsolated: 'वॉल्ट पृथक',
    applicantPickerLabel: 'आवेदक @हैंडल (वैकल्पिक)',
    attemptSelectLabel: 'सबमिट किया गया प्रयास',
    appealAttemptLabel: 'अपील करने का प्रयास',
    noAttemptsOption: 'अभी कोई सबमिट किया गया प्रयास नहीं',
  },
  te: {
    eyebrow: 'B05 · మూల్యాంకన నిష్పక్షపాతత & ప్రత్యేక గది (MF-089 – MF-091 / MF-150)',
    title: 'మూల్యాంకనాలు & వాటర్‌మార్క్ ప్రివ్యూలు',
    subtitle: 'అధిక ఉచిత శ్రమను పరిమితులు అడ్డుకుంటాయి. రహస్య ఆడిషన్లకు ప్రత్యేక గది అవసరం (వాల్ట్ సభ్యత్వం ఇవ్వదు).',
    vaultIsolated: 'వాల్ట్ వేరు చేయబడింది',
    applicantPickerLabel: 'దరఖాస్తుదారు @హ్యాండిల్ (ఐచ్ఛికం)',
    attemptSelectLabel: 'సమర్పించిన ప్రయత్నం',
    appealAttemptLabel: 'అప్పీల్ చేయవలసిన ప్రయత్నం',
    noAttemptsOption: 'ఇంకా సమర్పించిన ప్రయత్నాలు లేవు',
  },
  ta: {
    eyebrow: 'B05 · மதிப்பீட்டு நேர்மை & தனி அறை (MF-089 – MF-091 / MF-150)',
    title: 'மதிப்பீடுகள் & வாட்டர்மார்க் முன்னோட்டங்கள்',
    subtitle: 'அதிகப்படியான ஊதியமற்ற வேலையை வரம்புகள் தடுக்கின்றன. இரகசிய ஆடிஷன்களுக்கு தனி காலாவதியாகும் அறை தேவை.',
    vaultIsolated: 'வால்ட் தனிமைப்படுத்தப்பட்டது',
    applicantPickerLabel: 'விண்ணப்பதாரர் @பெயர் (விருப்பம்)',
    attemptSelectLabel: 'சமர்ப்பிக்கப்பட்ட முயற்சி',
    appealAttemptLabel: 'மேல்முறையீடு செய்ய வேண்டிய முயற்சி',
    noAttemptsOption: 'இன்னும் சமர்ப்பிக்கப்பட்ட முயற்சிகள் இல்லை',
  },
};

export default function AssessmentsPage() {
  const { account, loading } = useAuth();
  const { locale, t } = useI18n();
  const copy = ASSESS_COPY[locale] ?? ASSESS_COPY.en;
  const [opps, setOpps] = useState<OppOpt[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [invites, setInvites] = useState<RoomInviteRow[]>([]);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);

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
      apiGet<'opportunities/list', { opportunities: OppOpt[] }>('opportunities/list'),
      apiGet<'opportunities/assessments/tasks', { tasks: TaskRow[]; invites?: RoomInviteRow[]; attempts?: AttemptRow[] }>('opportunities/assessments/tasks'),
    ]);
    if (oRes.ok) {
      setOpps(oRes.data.opportunities ?? []);
      const qp = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('opportunityId') : null;
      if (!opportunityId && qp && oRes.data.opportunities?.some((o) => o.id === qp)) setOpportunityId(qp);
      else if (!opportunityId && oRes.data.opportunities?.[0]?.id) setOpportunityId(oRes.data.opportunities[0].id);
    }
    if (tRes.ok) {
      const nextTasks = tRes.data.tasks ?? [];
      setTasks(nextTasks);
      setInvites(tRes.data.invites ?? []);
      const nextAttempts = tRes.data.attempts ?? [];
      setAttempts(nextAttempts);
      if (!inviteTaskId && nextTasks[0]?.id) setInviteTaskId(nextTasks[0].id);
      if (!evalAttemptId && nextAttempts[0]?.id) setEvalAttemptId(nextAttempts[0].id);
      if (!appealAttemptId && nextAttempts[0]?.id) setAppealAttemptId(nextAttempts[0].id);
    }
  }, [opportunityId, inviteTaskId, evalAttemptId, appealAttemptId]);

  useEffect(() => {
    if (account?.status === 'CONTACTS_VERIFIED' && account.ageEligible) {
      void loadAll();
    }
  }, [account, loadAll]);

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    const opp = opps.find((o) => o.id === opportunityId);
    if (!opp) {
      setNotice({ tone: 'warning', text: 'Create a role call first on /opportunities.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'opportunities/assessments/tasks', { status: string; holdReason: string | null }>('opportunities/assessments/tasks', {
      opportunityId: opp.id,
      craftId: opp.craftId,
      title: title.trim(),
      durationMinutes: Number(durationMinutes),
      paid,
      confidential,
      productionUseDisallowed: prodDisallowed,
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
      apiPost<'opportunities/assessments/watermark', WatermarkPreview>('opportunities/assessments/watermark', { evaluatorAlias: aliasA.trim() }),
      apiPost<'opportunities/assessments/watermark', WatermarkPreview>('opportunities/assessments/watermark', { evaluatorAlias: aliasB.trim() }),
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
    const assets = inviteAssets.split(',').map((v) => v.trim()).filter(Boolean);
    if (!inviteTaskId || assets.length === 0) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'opportunities/assessments/room-invite', { id: string }>('opportunities/assessments/room-invite', {
      taskId: inviteTaskId,
      applicantId: inviteApplicantId.trim() || undefined,
      assignedAssetIds: assets,
      ttlMinutes: Number(inviteTtl) || 60,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setInviteAssets('');
    await loadAll();
    setNotice({ tone: 'success', text: `Separate assessment room invite created (${res.data.id.slice(0, 8)}…). Zero Vault membership granted.` });
  }

  async function handleRoomOpen(inv: RoomInviteRow) {
    const assetId = (openAssetByInvite[inv.id] ?? inv.assignedAssetIds[0] ?? '').trim();
    if (!assetId) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'opportunities/assessments/room-open', { allowed: boolean; assetId: string; confersVaultMembership: boolean }>('opportunities/assessments/room-open', {
      inviteId: inv.id,
      assetId,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Assigned asset "${res.data.assetId}" unlocked in isolated assessment room (confersVaultMembership=${String(res.data.confersVaultMembership)}).` });
  }

  async function handleEvaluateAttempt(e: React.FormEvent) {
    e.preventDefault();
    if (!evalAttemptId.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'opportunities/assessments/evaluate', { status: string }>('opportunities/assessments/evaluate',
      evalConflict
        ? { attemptId: evalAttemptId.trim(), conflictDeclared: true }
        : { attemptId: evalAttemptId.trim(), score: Number(evalScore), notes: evalNotes.trim() },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: res.data.status === 'RECUSED' ? 'Conflict declared — evaluator recused from this attempt.' : 'Human evaluation recorded separately from automated suggestions.' });
  }

  async function handleAppealAttempt(e: React.FormEvent) {
    e.preventDefault();
    if (!appealAttemptId.trim() || appealReason.trim().length < 3) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'opportunities/assessments/appeal', { id?: string; status?: string }>('opportunities/assessments/appeal', {
      attemptId: appealAttemptId.trim(),
      reason: appealReason.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setAppealReason('');
    setNotice({ tone: 'success', text: 'Independent appeal submitted. Original evaluator cannot review it.' });
  }

  if (loading) {
    return (
      <div className="mf-card">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }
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
          <p className="mf-eyebrow">{copy.eyebrow}</p>
          <h1 className="mf-h1">{copy.title}</h1>
          <p className="mf-lead">{copy.subtitle}</p>
        </div>
        <Badge tone="info"><Lock size={12} /> {copy.vaultIsolated}</Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <form className="mf-card mf-stack" onSubmit={handleCreateTask}>
          <h2 className="mf-h2">Create opt-in skill task</h2>
          <Field htmlFor="as-opp" label="Role call">
            <select id="as-opp" className="mf-select" value={opportunityId} onChange={(e) => setOpportunityId(e.target.value)} required>
              {opps.length === 0 && <option value="">Create a role call first</option>}
              {opps.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
            </select>
          </Field>
          <Field htmlFor="as-title" label="Task title">
            <input id="as-title" className="mf-input" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </Field>
          <Field htmlFor="as-dur" label="Duration (minutes)" hint="Unpaid tasks over 120 minutes are automatically HELD_FOR_REVIEW.">
            <input id="as-dur" type="number" min={5} max={1000} className="mf-input" value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} />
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
            <Field htmlFor="wm-a" label="Evaluator A alias"><input id="wm-a" className="mf-input mf-mono" value={aliasA} onChange={(e) => setAliasA(e.target.value)} /></Field>
            <Field htmlFor="wm-b" label="Evaluator B alias"><input id="wm-b" className="mf-input mf-mono" value={aliasB} onChange={(e) => setAliasB(e.target.value)} /></Field>
          </div>
          <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleGenerateWatermarks}>
            <Eye size={16} /> Render watermarked previews
          </button>
          {previews.length === 2 && (
            <div className="mf-grid-2">
              {previews.map((p) => (
                <div key={p.evaluatorAlias} className="mf-card-subtle mf-stack-sm">
                  <strong>{p.evaluatorAlias}</strong>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.dataUrl}
                    alt={`Watermarked sample for ${p.evaluatorAlias}`}
                    loading="lazy"
                    decoding="async"
                    width={640}
                    height={360}
                    style={{ width: '100%', height: 'auto', aspectRatio: '640 / 360', borderRadius: 8 }}
                  />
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
          <EmptyState title="No skill tasks created yet" body="Create an opt-in assessment task above to attach to a role call." />
        ) : tasks.map((task) => (
          <div key={task.id} className="mf-card-subtle mf-row-between">
            <div>
              <strong>{task.title}</strong>
              <div className="mf-muted">{task.durationMinutes} min · {task.paid ? 'Paid' : 'Unpaid'} · {task.requiresAssessmentRoom ? 'Separate Room Required' : 'Standard Browser'}</div>
            </div>
            <div className="mf-row">
              {task.holdReason && <Badge tone="warning"><ShieldAlert size={12} /> {task.holdReason}</Badge>}
              <Badge tone={task.status === 'OPEN' ? 'success' : 'warning'}>{task.status}</Badge>
            </div>
          </div>
        ))}
      </section>

      <div className="mf-grid-2">
        <form className="mf-card mf-stack" onSubmit={handleRoomInvite}>
          <h2 className="mf-h2">Invite to separate assessment room</h2>
          <p className="mf-muted" style={{ margin: 0 }}>Assigns expiring audition assets only — never grants Studio Vault membership (MF-150).</p>
          <Field htmlFor="ri-task" label="Assessment task">
            <select id="ri-task" className="mf-select" value={inviteTaskId} onChange={(e) => setInviteTaskId(e.target.value)} required>
              {tasks.length === 0 && <option value="">Create a task first</option>}
              {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>
          </Field>
          <AccountHandlePicker
            id="ri-app"
            label={copy.applicantPickerLabel}
            hint="Defaults to self when left unselected."
            value={inviteApplicantId || null}
            onSelect={(acc) => setInviteApplicantId(acc?.accountId ?? '')}
          />
          <div className="mf-grid-2">
            <Field htmlFor="ri-assets" label="Assigned asset IDs (comma-separated)">
              <input id="ri-assets" className="mf-input mf-mono" value={inviteAssets} onChange={(e) => setInviteAssets(e.target.value)} placeholder="scene-01-sides" required />
            </Field>
            <Field htmlFor="ri-ttl" label="TTL (minutes)">
              <input id="ri-ttl" type="number" min={1} max={10080} className="mf-input" value={inviteTtl} onChange={(e) => setInviteTtl(Number(e.target.value))} />
            </Field>
          </div>
          <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !inviteTaskId}>Create expiring room invite</button>
          {invites.length > 0 && (
            <div className="mf-stack-sm">
              <h3 className="mf-h3" style={{ margin: 0 }}>Active room invites ({invites.length})</h3>
              {invites.map((inv) => (
                <div key={inv.id} className="mf-card-subtle mf-stack-sm">
                  <div className="mf-hint mf-mono">Invite {inv.id.slice(0, 8)}… · Expires {new Date(inv.expiresAt).toLocaleString()}</div>
                  <div className="mf-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                    <input
                      aria-label={`Asset ID for invite ${inv.id.slice(0, 8)}`}
                      className="mf-input mf-mono"
                      style={{ flex: 1, minWidth: 140 }}
                      value={openAssetByInvite[inv.id] ?? inv.assignedAssetIds[0] ?? ''}
                      onChange={(e) => setOpenAssetByInvite((prev) => ({ ...prev, [inv.id]: e.target.value }))}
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
            <Field htmlFor="ev-id" label={copy.attemptSelectLabel}>
              <select id="ev-id" className="mf-select" value={evalAttemptId} onChange={(e) => setEvalAttemptId(e.target.value)}>
                <option value="">{copy.noAttemptsOption}</option>
                {attempts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {(a.applicantHandle ? `@${a.applicantHandle}` : 'Candidate')} · {a.status}{a.submissionSummary ? ` · ${a.submissionSummary.slice(0, 40)}` : ''}
                  </option>
                ))}
              </select>
            </Field>
            <ToggleSwitch id="ev-recuse" checked={evalConflict} onCheckedChange={setEvalConflict} label="Declare conflict & recuse myself" />
            {!evalConflict && (
              <div className="mf-grid-2">
                <Field htmlFor="ev-score" label="Human score (0–100)"><input id="ev-score" type="number" min={0} max={100} className="mf-input" value={evalScore} onChange={(e) => setEvalScore(Number(e.target.value))} /></Field>
                <Field htmlFor="ev-notes" label="Notes"><input id="ev-notes" className="mf-input" value={evalNotes} onChange={(e) => setEvalNotes(e.target.value)} /></Field>
              </div>
            )}
            <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !evalAttemptId.trim()}>{evalConflict ? 'Recuse evaluator' : 'Save human evaluation'}</button>
          </form>
          <hr style={{ border: 0, borderTop: '1px solid var(--mf-border)' }} />
          <form className="mf-stack" onSubmit={handleAppealAttempt}>
            <h3 className="mf-h3" style={{ margin: 0 }}>Appeal an assessment outcome</h3>
            <Field htmlFor="ap-id" label={copy.appealAttemptLabel}>
              <select id="ap-id" className="mf-select" value={appealAttemptId} onChange={(e) => setAppealAttemptId(e.target.value)}>
                <option value="">{copy.noAttemptsOption}</option>
                {attempts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {(a.applicantHandle ? `@${a.applicantHandle}` : 'Attempt')} · {a.status}{a.submissionSummary ? ` · ${a.submissionSummary.slice(0, 40)}` : ''}
                  </option>
                ))}
              </select>
            </Field>
            <Field htmlFor="ap-reason" label="Reason"><input id="ap-reason" className="mf-input" value={appealReason} onChange={(e) => setAppealReason(e.target.value)} required minLength={3} /></Field>
            <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !appealAttemptId.trim() || appealReason.trim().length < 3}>Submit independent appeal</button>
          </form>
        </div>
      </div>
    </div>
  );
}
