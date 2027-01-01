'use client';

import { ArrowLeft, CheckCircle2, Clock3, KeyRound, Lock, ShieldCheck, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Disclosure, Field, Skeleton } from '../../../components/ui';
import { apiFetch, apiGet, apiPost, formatApiError } from '../../../lib/api';
import { zonedLocalToUtcIso } from '../../../lib/deadline-time';
import { useI18n } from '../../../lib/i18n';
import { resolveEngagementStep } from '../../../lib/workflow-machine';

interface StepMeta {
  step: number;
  key: string;
  actor: 'CANDIDATE' | 'OWNER';
  title: string;
  summary: string;
}

interface EngagementDetail {
  id: string;
  project_id: string;
  project_title: string;
  vault_id: string;
  candidate_id: string;
  isOwner: boolean;
  department: string;
  role_title: string;
  state: string;
  current_step: number;
  nextStep: number | null;
  confidential_required?: boolean;
  confidential_capability: string;
  deadline_local: string;
  deadline_timezone: string;
  deadline_utc: string;
  version: number;
}

interface CapRow {
  operation: string;
  desktop: string;
  mobile: string;
  requiresLockdown: boolean;
}

function EngagementWizardContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const engagementId = params.id;
  const rawStep = searchParams.get('step');
  const { t } = useI18n();

  const [eng, setEng] = useState<EngagementDetail | null>(null);
  const [steps, setSteps] = useState<StepMeta[]>([]);
  const [matrix, setMatrix] = useState<CapRow[]>([]);
  const [memberRole, setMemberRole] = useState<{ id: string; status: string; access_tier: string; department: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const [firstTaskTitle, setFirstTaskTitle] = useState('Review department onboarding packet');
  const [firstTaskDue, setFirstTaskDue] = useState('');
  const [dlDecision, setDlDecision] = useState<'EXTEND_DEADLINE' | 'CLOSE_ONBOARDING' | 'ESCALATE'>('EXTEND_DEADLINE');
  const [dlNewLocal, setDlNewLocal] = useState('2027-01-10T18:00');
  const [dlNewTz, setDlNewTz] = useState('Asia/Kolkata');
  const [dlReason, setDlReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiGet<'engagements/engagements/detail', {
      engagement: EngagementDetail;
      steps: StepMeta[];
      capabilityMatrix: CapRow[];
      memberRole: { id: string; status: string; access_tier: string; department: string } | null;
    }>('engagements/engagements/detail', { id: engagementId });
    setLoading(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEng(res.data.engagement);
    if (res.data.engagement?.deadline_timezone) {
      setDlNewTz(res.data.engagement.deadline_timezone);
    }
    setSteps(res.data.steps ?? []);
    setMatrix(res.data.capabilityMatrix ?? []);
    setMemberRole(res.data.memberRole ?? null);
  }, [engagementId]);

  useEffect(() => {
    void load();
  }, [load]);

  const resolved = eng
    ? resolveEngagementStep(rawStep, { currentStep: eng.current_step, state: eng.state })
    : { step: 1, redirectUrl: null };

  useEffect(() => {
    if (!loading && eng && resolved.redirectUrl) {
      router.replace(`/engagements/${engagementId}${resolved.redirectUrl}`);
    }
  }, [loading, eng, resolved.redirectUrl, engagementId, router]);

  async function advance(stepNum: number, outcome: 'COMPLETED' | 'DECLINED_PENDING' = 'COMPLETED', extra?: Record<string, unknown>) {
    if (!eng) return;
    setBusy(true);
    setNotice(null);

    // Step 6: owner first authorizes project_member_role grant (MF-100).
    if (stepNum === 6 && eng.isOwner) {
      const accessTier = eng.confidential_required && eng.confidential_capability === 'CONFIDENTIAL_READY'
        ? 'CONFIDENTIAL'
        : 'ROUTINE';
      const roleRes = await apiPost('engagements/members/authorize', {
        engagementId: eng.id,
        accessTier,
        scopes: accessTier === 'CONFIDENTIAL' ? ['READ_METADATA', 'READ_CONFIDENTIAL'] : ['READ_METADATA'],
      });
      if (!roleRes.ok) {
        setBusy(false);
        setNotice({ tone: 'danger', text: formatApiError(roleRes.error, roleRes.status) });
        return;
      }
    }

    // Step 8: owner assigns first responsibility task directly to the candidate (MF-136) before emitting MemberReady.v1.
    if (stepNum === 8 && eng.isOwner && firstTaskTitle.trim()) {
      const taskRes = await apiPost('engagements/tasks', {
        projectId: eng.project_id,
        assigneeMemberId: eng.candidate_id,
        department: eng.department,
        title: firstTaskTitle.trim(),
        isFirstResponsibility: true,
        dueDate: firstTaskDue || null,
      });
      if (!taskRes.ok) {
        setBusy(false);
        setNotice({ tone: 'danger', text: formatApiError(taskRes.error, taskRes.status) });
        return;
      }
    }

    const res = await apiFetch<{ deadlineExpired?: boolean; pendingReason?: string; nextStep?: number | null }>('engagements/engagements/steps', {
      method: 'POST',
      headers: { 'if-match': `"${eng.version}"` },
      body: {
        engagementId: eng.id,
        step: stepNum,
        outcome,
        expectedVersion: eng.version,
        isMobile: typeof window !== 'undefined' ? window.innerWidth < 768 : false,
        detail: stepNum === 7 ? { ...(extra ?? {}), projectId: eng.project_id } : (extra ?? {}),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    if (res.data.deadlineExpired) {
      setNotice({ tone: 'warning', text: 'Onboarding deadline passed. Case moved to owner review without cancelling the accepted offer.' });
    } else if (res.data.pendingReason === 'CONSENT_DECLINED') {
      setNotice({ tone: 'info', text: 'Agreement declined. Onboarding stays pending — you can retry until the deadline.' });
    } else if (res.data.pendingReason === 'LOCKDOWN_PROOF_REQUIRED') {
      setNotice({ tone: 'warning', text: 'Confidential access requires approved lockdown proof (Safe Exam Browser). Essential confidential work stays held at Step 5 until proof is verified.' });
    } else if (stepNum === 8) {
      setNotice({ tone: 'success', text: 'All 8 steps completed. MemberReady.v1 emitted and role-scoped dashboard unlocked.' });
    } else {
      setNotice({ tone: 'success', text: `Step ${stepNum} saved.` });
    }
    await load();
    if (res.data.nextStep) {
      router.replace(`/engagements/${eng.id}?step=${res.data.nextStep}`);
    }
  }

  async function handleDeadlineDecision() {
    if (!eng) return;
    let newDeadlineUtc: string | undefined;
    if (dlDecision === 'EXTEND_DEADLINE') {
      try {
        newDeadlineUtc = zonedLocalToUtcIso(dlNewLocal, dlNewTz);
      } catch (err) {
        const code = err instanceof Error ? err.message : 'INVALID_DEADLINE';
        setNotice({
          tone: 'danger',
          text: code === 'DST_NONEXISTENT_LOCAL_TIME'
            ? 'That local time does not exist in the selected timezone (DST spring-forward gap).'
            : code === 'INVALID_TIMEZONE'
              ? 'Enter a valid IANA timezone (for example, Asia/Kolkata or America/New_York).'
              : 'Enter a valid local deadline date and time.',
        });
        return;
      }
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('engagements/engagements/deadline', {
      method: 'POST',
      headers: { 'if-match': `"${eng.version}"` },
      body: {
        engagementId: eng.id,
        decision: dlDecision,
        expectedVersion: eng.version,
        newDeadlineLocal: dlDecision === 'EXTEND_DEADLINE' ? dlNewLocal : undefined,
        newDeadlineTimezone: dlDecision === 'EXTEND_DEADLINE' ? dlNewTz : undefined,
        newDeadlineUtc,
        reason: dlReason || 'Owner deadline review decision',
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Deadline decision recorded: ${dlDecision.replaceAll('_', ' ')}.` });
    await load();
  }

  const activeMeta = steps.find((s) => s.step === resolved.step) ?? steps[0];
  const isTurn = activeMeta && eng && ((activeMeta.actor === 'OWNER' && eng.isOwner) || (activeMeta.actor === 'CANDIDATE' && !eng.isOwner));

  return (
    <div style={{ maxWidth: 920, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <Link href="/engagements" className="mf-btn mf-btn-ghost mf-btn-sm">
          <ArrowLeft size={14} /> Offers &amp; Onboarding
        </Link>
        {eng && (
          <Link href="/settings/security" className="mf-btn mf-btn-secondary mf-btn-sm">
            <KeyRound size={14} /> Security &amp; MFA
          </Link>
        )}
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {loading ? (
        <div className="mf-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : !eng ? (
        <div className="mf-card">{t('emptyTitle')}</div>
      ) : (
        <div className="mf-stack">
          <section className="mf-card mf-stack">
            <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <p className="mf-eyebrow">{eng.project_title} · {eng.department}</p>
                <h1 className="mf-h1" style={{ margin: 0 }}>{eng.role_title}</h1>
                <p className="mf-hint">
                  <Clock3 size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  Step {eng.current_step} of 8 · Deadline {eng.deadline_local} ({eng.deadline_timezone} · UTC {eng.deadline_utc})
                </p>
              </div>
              <div className="mf-row">
                <Badge tone={eng.state === 'MEMBER_READY' ? 'success' : eng.state === 'DEADLINE_REVIEW' ? 'warning' : 'info'}>
                  {eng.state.replaceAll('_', ' ')}
                </Badge>
                {eng.confidential_capability && eng.confidential_capability !== 'NOT_CHECKED' && (
                  <Badge tone={eng.confidential_capability === 'CONFIDENTIAL_READY' ? 'success' : eng.confidential_capability === 'GAP_PENDING' ? 'warning' : 'neutral'}>
                    {eng.confidential_capability.replaceAll('_', ' ')}
                  </Badge>
                )}
                {memberRole && <Badge tone={memberRole.status === 'ACTIVE' ? 'success' : 'neutral'}>Role: {memberRole.status}</Badge>}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
              {steps.map((s) => {
                const done = eng.current_step >= s.step;
                const unlocked = eng.state === 'PENDING_ONBOARDING' && s.step === eng.current_step + 1;
                return (
                  <button
                    key={s.step}
                    type="button"
                    disabled={!done && !unlocked}
                    onClick={() => router.replace(`/engagements/${eng.id}?step=${s.step}`)}
                    className={`mf-btn mf-btn-sm ${resolved.step === s.step ? 'mf-btn-primary' : done ? 'mf-btn-secondary' : 'mf-btn-ghost'}`}
                  >
                    {done ? <CheckCircle2 size={13} /> : <Lock size={12} />}
                    {s.step}
                  </button>
                );
              })}
            </div>
          </section>

          {eng.state === 'DEADLINE_REVIEW' && (
            <section className="mf-card mf-stack">
              <h2 className="mf-h2" style={{ margin: 0 }}>Deadline review required</h2>
              <p className="mf-muted">Expiry never cancels the accepted offer automatically. Protected access remains blocked until onboarding resumes and completes.</p>
              {eng.isOwner ? (
                <div className="mf-stack">
                  <div className="mf-grid-2">
                    <Field htmlFor="dl-dec" label="Decision">
                      <select id="dl-dec" className="mf-select" value={dlDecision} onChange={(e) => setDlDecision(e.target.value as 'EXTEND_DEADLINE' | 'CLOSE_ONBOARDING' | 'ESCALATE')}>
                        <option value="EXTEND_DEADLINE">Extend deadline (resume from step {eng.current_step + 1})</option>
                        <option value="CLOSE_ONBOARDING">Close onboarding (keep offer history)</option>
                        <option value="ESCALATE">Escalate to MAN-FUND</option>
                      </select>
                    </Field>
                    {dlDecision === 'EXTEND_DEADLINE' && (
                      <Field htmlFor="dl-new" label="New local deadline">
                        <input id="dl-new" type="datetime-local" className="mf-input" value={dlNewLocal} onChange={(e) => setDlNewLocal(e.target.value)} />
                      </Field>
                    )}
                  </div>
                  <Field htmlFor="dl-reason" label="Reason">
                    <input id="dl-reason" className="mf-input" value={dlReason} onChange={(e) => setDlReason(e.target.value)} placeholder="Explain the deadline decision" />
                  </Field>
                  {dlDecision === 'EXTEND_DEADLINE' && (
                    <Field htmlFor="dl-tz" label="Timezone">
                      <input id="dl-tz" className="mf-input" value={dlNewTz} onChange={(e) => setDlNewTz(e.target.value)} />
                    </Field>
                  )}
                  <div>
                    <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || dlReason.trim().length < 3} onClick={() => void handleDeadlineDecision()}>
                      Record decision
                    </button>
                  </div>
                </div>
              ) : (
                <Alert tone="warning">Waiting for the project owner to extend the deadline, close onboarding, or escalate.</Alert>
              )}
            </section>
          )}

          {eng.state === 'ONBOARDING_CLOSED' ? (
            <section className="mf-card mf-stack">
              <h2 className="mf-h2" style={{ margin: 0 }}>Onboarding closed</h2>
              <p className="mf-muted">Active role grants and preview tokens have been revoked. The accepted offer record remains preserved — expiry or closure never triggers automatic cancellation.</p>
            </section>
          ) : eng.state === 'ESCALATED' ? (
            <section className="mf-card mf-stack">
              <h2 className="mf-h2" style={{ margin: 0 }}>Escalated to MAN-FUND review</h2>
              <p className="mf-muted">This onboarding case has been escalated after deadline review. Protected access remains blocked and the accepted offer record remains preserved.</p>
            </section>
          ) : eng.state === 'MEMBER_READY' ? (
            <section className="mf-card mf-stack">
              <div className="mf-row" style={{ gap: '0.5rem' }}>
                <ShieldCheck size={20} color="#065f46" />
                <h2 className="mf-h2" style={{ margin: 0 }}>Onboarding complete — MemberReady.v1 emitted</h2>
              </div>
              <p className="mf-muted">Your department-scoped Vault folders, watermarked previews, crew roster, and first task are now available.</p>
              <div>
                <Link href={`/vault?project=${eng.project_id}`} className="mf-btn mf-btn-primary mf-btn-sm">
                  Open Studio Vault workspace
                </Link>
              </div>
            </section>
          ) : eng.state === 'PENDING_ONBOARDING' && activeMeta && (
            <section className="mf-card mf-stack">
              <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>
                  <p className="mf-eyebrow">Step {activeMeta.step} of 8 · {activeMeta.actor === 'OWNER' ? 'Project owner action' : 'Crew member action'}</p>
                  <h2 className="mf-h2" style={{ margin: 0 }}>{activeMeta.title}</h2>
                </div>
                <Badge tone={eng.current_step >= activeMeta.step ? 'success' : 'info'}>
                  {eng.current_step >= activeMeta.step ? 'Completed' : 'Current'}
                </Badge>
              </div>
              <p className="mf-lead" style={{ margin: 0 }}>{activeMeta.summary}</p>

              {activeMeta.step === 5 && (
                <Disclosure summary="Supported device & DLP capability matrix (zero camera/mic/location)">
                  <div className="mf-stack-sm">
                    <p className="mf-hint">
                      <Smartphone size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      MAN-FUND never requests camera, microphone, or location permissions for routine onboarding or coordination.
                    </p>
                    {matrix.map((row) => (
                      <div key={row.operation} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                        <span>{row.operation}</span>
                        <div className="mf-row">
                          <Badge tone={row.requiresLockdown ? 'warning' : 'success'}>Desktop: {row.desktop}</Badge>
                          <Badge tone={row.requiresLockdown ? 'warning' : 'success'}>Mobile: {row.mobile}</Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                </Disclosure>
              )}

              {activeMeta.step === 8 && eng.isOwner && (
                <div className="mf-grid-2">
                  <Field htmlFor="first-task" label="First responsibility title">
                    <input id="first-task" className="mf-input" value={firstTaskTitle} onChange={(e) => setFirstTaskTitle(e.target.value)} />
                  </Field>
                  <Field htmlFor="first-due" label="Due date (optional)">
                    <input id="first-due" type="date" className="mf-input" value={firstTaskDue} onChange={(e) => setFirstTaskDue(e.target.value)} />
                  </Field>
                </div>
              )}

              {eng.current_step < activeMeta.step && (
                isTurn ? (
                  <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                    <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void advance(activeMeta.step, 'COMPLETED')}>
                      {activeMeta.step === 8 ? 'Confirm intro, assign task & emit MemberReady.v1' : `Complete Step ${activeMeta.step}`}
                    </button>
                    {activeMeta.step === 4 && (
                      <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void advance(4, 'DECLINED_PENDING', { note: 'Needs clarification before signing' })}>
                        Decline for now (keep pending)
                      </button>
                    )}
                  </div>
                ) : (
                  <Alert tone="info">Waiting for the {activeMeta.actor === 'OWNER' ? 'project owner' : 'crew member'} to complete Step {activeMeta.step}.</Alert>
                )
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export default function EngagementDetailPage() {
  return (
    <Suspense fallback={<div className="mf-card">Loading onboarding…</div>}>
      <EngagementWizardContent />
    </Suspense>
  );
}
