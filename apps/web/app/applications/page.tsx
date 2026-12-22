'use client';
import { ApplicationAgreement } from '../../components/hiring-completion';
import { useAuth } from '../../lib/auth-context';

import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  EyeOff,
  Lock,
  MessageSquare,
  Send,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Badge, Disclosure, Field, Tabs, TabsContent, TabsList, TabsTrigger, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { canAccessInterviews, resolveApplicationStep } from '../../lib/workflow-machine';

interface ApplicationRow {
  id: string;
  opportunityId: string;
  opportunityTitle: string | null;
  projectId: string;
  projectTitle: string | null;
  applicantId: string;
  applicantStageName: string | null;
  applicantEmail?: string;
  coverNote: string;
  qualifyingBasis: string;
  contactConsentEmail: boolean;
  contactConsentPhone: boolean;
  status: string;
  respectfulMessage: string;
  internalNotes?: string;
  advisorySuggestion?: string | null;
  version: number;
  isOwner: boolean;
  isDelegate?: boolean;
  canCoordinate?: boolean;
  canMessageDelegate?: boolean;
  submittedAt: number | null;
  updatedAt: number | null;
}

interface InterviewRound {
  id: string;
  applicationId: string;
  roundNumber: number;
  title: string;
  interviewerLabel: string;
  scheduledAt: number | null;
  durationMinutes?: number;
  planVersion?: number;
  timezone: string;
  meetingUrl: string | null;
  status: string;
}

interface PlanRevision {
  id: string;
  roundId: string;
  version: number;
  createdAt: number;
  snapshot: { status?: string; scheduledAt?: string | null; durationMinutes?: number };
}

interface InquiryMessage {
  id: string;
  applicationId: string;
  senderId: string;
  body: string;
  mine: boolean;
  createdAt: number;
  deliveredAt?: number | null;
  readAt?: number | null;
  pending?: boolean;
  failed?: boolean;
  requestId?: string;
}

interface DelegateRow {
  id: string;
  projectId: string;
  delegateId: string;
  scope: 'COORDINATOR' | 'INBOX_RESPONDER';
  expiresAt: number;
  revokedAt: number | null;
}

interface AvailabilityRow {
  id: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  timezone: string;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const STATUS_TONE: Record<string, 'info' | 'success' | 'warning' | 'danger'> = {
  SUBMITTED: 'info',
  UNDER_REVIEW: 'info',
  SHORTLISTED: 'success',
  INTERVIEWING: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'warning',
};

function ApplicationsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const tab: 'candidate' | 'owner' = searchParams.get('tab') === 'owner' ? 'owner' : 'candidate';
  const appParam = searchParams.get('app') ?? '';
  const rawStep = searchParams.get('step');

  const [applications, setApplications] = useState<ApplicationRow[]>([]);
  const [rounds, setRounds] = useState<InterviewRound[]>([]);
  const [messages, setMessages] = useState<InquiryMessage[]>([]);
  const [msgCursor, setMsgCursor] = useState<string | null>(null);
  const [delegates, setDelegates] = useState<DelegateRow[]>([]);
  const [availability, setAvailability] = useState<AvailabilityRow[]>([]);
  const [delegateAccountId, setDelegateAccountId] = useState('');
  const [delegateScope, setDelegateScope] = useState<'COORDINATOR' | 'INBOX_RESPONDER'>('COORDINATOR');
  const [availDay, setAvailDay] = useState(1);
  const [availStart, setAvailStart] = useState('10:00');
  const [availEnd, setAvailEnd] = useState('18:00');
  const [draftConflict, setDraftConflict] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const sendId = useRef<string | null>(null);
  const [roundTime, setRoundTime] = useState('');
  const [roundDuration, setRoundDuration] = useState(30);
  const [rescheduleTimes, setRescheduleTimes] = useState<Record<string, string>>({});
  const [revisionsByRound, setRevisionsByRound] = useState<Record<string, PlanRevision[]>>({});
  const [msgText, setMsgText] = useState('');
  const [decisionStatus, setDecisionStatus] = useState('SHORTLISTED');
  const [respectfulMessage, setRespectfulMessage] = useState('');
  const [internalNotes, setInternalNotes] = useState('');

  const [roundTitle, setRoundTitle] = useState('');
  const [roundNumber, setRoundNumber] = useState(1);
  const [meetingUrl, setMeetingUrl] = useState('');

  const loadApplications = useCallback(async () => {
    setLoading(true);
    const res = await apiFetch<{ applications: ApplicationRow[] }>('hiring/applications');
    setLoading(false);
    if (res.ok) {
      setApplications(res.data.applications ?? []);
    } else {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    }
  }, []);

  const visibleApps = applications.filter((a) => (tab === 'owner' ? (a.isOwner || a.isDelegate) : (!a.isOwner && !a.isDelegate)));
  const selected = appParam ? visibleApps.find((a) => a.id === appParam) ?? null : null;
  const { step, redirectUrl } = resolveApplicationStep(rawStep, selected, tab);
  const canManageTeam = Boolean(selected?.isOwner);
  const canManageInterviews = Boolean(selected?.isOwner || selected?.canCoordinate);

  useEffect(() => {
    void loadApplications();
  }, [loadApplications]);

  useEffect(() => {
    if (!loading && redirectUrl) {
      router.replace(redirectUrl);
    }
  }, [loading, redirectUrl, router]);

  const loadDetail = useCallback(async (appId: string, projectId?: string, ownerOnly?: boolean) => {
    if (!appId) {
      setRounds([]);
      setMessages([]);
      setMsgCursor(null);
      return;
    }
    const [rRes, mRes] = await Promise.all([
      apiFetch<{ rounds: InterviewRound[] }>(`hiring/interviews?applicationId=${encodeURIComponent(appId)}`),
      apiFetch<{ messages: InquiryMessage[]; nextCursor: string | null }>(`hiring/messages?applicationId=${encodeURIComponent(appId)}&limit=30`),
    ]);
    if (rRes.ok) {
      const nextRounds = rRes.data.rounds ?? [];
      setRounds(nextRounds);
      setRoundNumber(nextRounds.length + 1);
    }
    if (mRes.ok) {
      setMessages(mRes.data.messages ?? []);
      setMsgCursor(mRes.data.nextCursor ?? null);
    }
    if (projectId && ownerOnly) {
      const dRes = await apiFetch<{ delegates: DelegateRow[] }>(`hiring/delegates?projectId=${encodeURIComponent(projectId)}`);
      if (dRes.ok) setDelegates(dRes.data.delegates ?? []);
    }
    const aRes = await apiFetch<{ windows: AvailabilityRow[] }>(`hiring/availability${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`);
    if (aRes.ok) setAvailability(aRes.data.windows ?? []);
    if (!rRes.ok || !mRes.ok) {
      if (!rRes.ok) setRounds([]);
      if (!mRes.ok) setMessages([]);
      const failed = !rRes.ok ? rRes : mRes;
      setNotice({ tone: 'warning', text: formatApiError(failed.error, failed.status) });
    }
  }, []);

  useEffect(() => {
    if (selected?.id) void loadDetail(selected.id, selected.projectId, selected.isOwner);
  }, [selected?.id, selected?.projectId, selected?.isOwner, loadDetail]);

  // REC-14: Separate read-receipt call when opening the messages tab.
  useEffect(() => {
    if (step !== 'messages' || !selected?.id) return;
    if (messages.some((m) => !m.mine && !m.readAt && !m.pending)) {
      void apiFetch('hiring/messages/read', { method: 'POST', body: { applicationId: selected.id } });
    }
  }, [step, selected?.id, messages]);

  // REC-14: Cross-tab draft conflict guard (Mastodon/Bluesky pattern).
  useEffect(() => {
    if (!selected?.id || typeof window === 'undefined') return;
    const key = `mf_msg_draft_${selected.id}`;
    const saved = window.localStorage.getItem(key);
    if (saved && !msgText) setMsgText(saved);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === key && ev.newValue !== null && ev.newValue !== msgText) {
        setDraftConflict(true);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  async function toggleConsent(app: ApplicationRow, field: 'email' | 'phone', value: boolean) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<ApplicationRow>('hiring/applications/consent', {
      method: 'POST',
      body: {
        applicationId: app.id,
        contactConsentEmail: field === 'email' ? value : app.contactConsentEmail,
        contactConsentPhone: field === 'phone' ? value : app.contactConsentPhone,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Contact sharing consent updated immediately.' });
    await loadApplications();
  }

  async function handleWithdraw(app: ApplicationRow) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('hiring/applications/withdraw', {
      method: 'POST',
      body: { applicationId: app.id },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Application withdrawn. You may re-apply while the call stays open.' });
    await loadApplications();
    await queryClient.invalidateQueries({ queryKey: ['dashboard-progress'] });
  }

  async function handleDecision(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<ApplicationRow>('hiring/applications/decide', {
      method: 'POST',
      body: {
        applicationId: selected.id,
        nextStatus: decisionStatus,
        expectedVersion: selected.version,
        respectfulMessage,
        internalNotes: internalNotes || undefined,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setRespectfulMessage('');
    setNotice({ tone: 'success', text: `Decision recorded by human reviewer: ${res.data.status}.` });
    await loadApplications();
    await queryClient.invalidateQueries({ queryKey: ['dashboard-progress'] });
  }

  async function handleScheduleRound(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('hiring/interviews/schedule', {
      method: 'POST',
      body: {
        applicationId: selected.id,
        roundNumber: Number(roundNumber),
        title: roundTitle,
        meetingUrl: meetingUrl || undefined,
        scheduledAt: new Date(roundTime).toISOString(),
        durationMinutes: Number(roundDuration),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setRoundTime('');
    setRoundTitle('');
    setMeetingUrl('');
    setNotice({ tone: 'success', text: `Interview round ${roundNumber} scheduled.` });
    await loadDetail(selected.id);
  }

  async function handleRescheduleRound(r: InterviewRound) {
    const nextVal = rescheduleTimes[r.id];
    if (!nextVal || !selected) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('hiring/interviews/reschedule', {
      method: 'POST',
      body: { roundId: r.id, planVersion: r.planVersion ?? 1, scheduledAt: new Date(nextVal).toISOString(), durationMinutes: r.durationMinutes ?? 30 },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setRescheduleTimes((prev) => ({ ...prev, [r.id]: '' }));
    setNotice({ tone: 'success', text: `Round ${r.roundNumber} rescheduled.` });
    await loadDetail(selected.id);
  }

  async function handleCancelRound(r: InterviewRound) {
    if (!selected) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('hiring/interviews/cancel', {
      method: 'POST',
      body: { roundId: r.id, planVersion: r.planVersion ?? 1 },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Round ${r.roundNumber} cancelled.` });
    await loadDetail(selected.id);
  }

  async function handleToggleRevisions(roundId: string) {
    if (revisionsByRound[roundId]) {
      setRevisionsByRound((prev) => {
        const copy = { ...prev };
        delete copy[roundId];
        return copy;
      });
      return;
    }
    const res = await apiFetch<{ revisions: PlanRevision[] }>(`hiring/interviews/revisions?roundId=${encodeURIComponent(roundId)}`);
    if (res.ok) {
      setRevisionsByRound((prev) => ({ ...prev, [roundId]: res.data.revisions ?? [] }));
    } else {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    }
  }

  async function loadOlderMessages() {
    if (!selected || !msgCursor) return;
    const res = await apiFetch<{ messages: InquiryMessage[]; nextCursor: string | null }>(
      `hiring/messages?applicationId=${encodeURIComponent(selected.id)}&cursor=${encodeURIComponent(msgCursor)}&limit=30`,
    );
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const older = (res.data.messages ?? []).filter((m) => !seen.has(m.id));
      return [...older, ...prev];
    });
    setMsgCursor(res.data.nextCursor ?? null);
  }

  async function submitMessageText(text: string, requestId: string) {
    if (!selected) return;
    setMessages((prev) => {
      const exists = prev.find((m) => m.id === requestId || m.requestId === requestId);
      if (exists) {
        return prev.map((m) => (m.id === requestId || m.requestId === requestId ? { ...m, pending: true, failed: false } : m));
      }
      return [...prev, { id: requestId, requestId, applicationId: selected.id, senderId: 'me', body: text, mine: true, createdAt: Date.now(), pending: true }];
    });
    const res = await apiFetch<InquiryMessage>('hiring/messages/send', {
      method: 'POST',
      body: { applicationId: selected.id, body: text, requestId },
    });
    if (!res.ok) {
      setMessages((prev) => prev.map((m) => (m.id === requestId ? { ...m, pending: false, failed: true } : m)));
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setMessages((prev) => prev.map((m) => (m.id === requestId ? { ...res.data, pending: false, failed: false } : m)));
    if (typeof window !== 'undefined') window.localStorage.removeItem(`mf_msg_draft_${selected.id}`);
    setDraftConflict(false);
    sendId.current = null;
  }

  async function handleSendMessage(e: FormEvent) {
    e.preventDefault();
    if (busy || !selected || !msgText.trim()) return;
    const reqId = sendId.current ?? crypto.randomUUID();
    sendId.current = reqId;
    const text = msgText.trim();
    setMsgText('');
    setNotice(null);
    await submitMessageText(text, reqId);
  }

  async function handleGrantDelegate(e: FormEvent) {
    e.preventDefault();
    if (!selected || !delegateAccountId.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('hiring/delegates/grant', {
      method: 'POST',
      body: { projectId: selected.projectId, delegateId: delegateAccountId.trim(), scope: delegateScope, ttlMinutes: 480 },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setDelegateAccountId('');
    setNotice({ tone: 'success', text: `Granted ${delegateScope} access for 8 hours.` });
    await loadDetail(selected.id, selected.projectId, selected.isOwner);
  }

  async function handleRevokeDelegate(delegateGrantId: string) {
    if (!selected) return;
    setBusy(true);
    const res = await apiFetch('hiring/delegates/revoke', { method: 'POST', body: { delegateGrantId } });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Delegate access revoked immediately.' });
    await loadDetail(selected.id, selected.projectId, selected.isOwner);
  }

  async function handleAddAvailability(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const [sh, sm] = availStart.split(':').map(Number);
    const [eh, em] = availEnd.split(':').map(Number);
    setBusy(true);
    const res = await apiFetch('hiring/availability', {
      method: 'POST',
      body: { dayOfWeek: availDay, startMinute: sh * 60 + sm, endMinute: eh * 60 + em, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Weekly availability window saved.' });
    await loadDetail(selected.id, selected.projectId, selected.isOwner);
  }

  const interviewsUnlocked = canAccessInterviews(selected?.status);

  return (
    <div style={{ maxWidth: 960, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
        <div>
          <p className="mf-eyebrow">B06 · Progressive Hiring Workflow</p>
          <h1 className="mf-h1">Applications &amp; Interviews</h1>
          <p className="mf-lead">One focused screen per stage. Interviews unlock strictly after a human reviewer shortlists the candidate.</p>
        </div>
        <div className="mf-row">
          <Link href="/settings/notifications" className="mf-btn mf-btn-secondary mf-btn-sm">Notification alerts</Link>
          <Link href="/search" className="mf-btn mf-btn-primary mf-btn-sm">Browse role calls</Link>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Tabs
        value={tab}
        onValueChange={(next) => {
          router.replace(`/applications?tab=${next === 'owner' ? 'owner' : 'candidate'}`);
        }}
      >
        <TabsList>
          <TabsTrigger value="candidate">{`My applications (${applications.filter((a) => !a.isOwner && !a.isDelegate).length})`}</TabsTrigger>
          <TabsTrigger value="owner">{`Incoming & team (${applications.filter((a) => a.isOwner || a.isDelegate).length})`}</TabsTrigger>
        </TabsList>

        <TabsContent value={tab}>
          {loading ? (
            <div className="mf-card">Loading applications…</div>
          ) : !selected || step === 'list' ? (
            visibleApps.length === 0 ? (
              <section className="mf-card mf-stack" style={{ textAlign: 'center', padding: '2rem' }}>
                <h2 className="mf-h2" style={{ margin: 0 }}>
                  {tab === 'candidate' ? 'No applications submitted yet' : 'No incoming candidate applications yet'}
                </h2>
                <p className="mf-muted">
                  {tab === 'candidate'
                    ? 'Open any verified role call from Home or Search to apply step-by-step.'
                    : 'Publish a verified role call to receive candidate applications here.'}
                </p>
                <div className="mf-row" style={{ justifyContent: 'center' }}>
                  <Link href={tab === 'candidate' ? '/search' : '/opportunities'} className="mf-btn mf-btn-primary mf-btn-sm">
                    {tab === 'candidate' ? 'Find open roles' : 'Manage role calls'}
                  </Link>
                </div>
              </section>
            ) : (
              <div className="mf-stack-sm">
                {visibleApps.map((app) => (
                  <Link
                    key={app.id}
                    href={`/applications?tab=${tab}&app=${encodeURIComponent(app.id)}&step=review`}
                    className="mf-card mf-row-between"
                    style={{ textDecoration: 'none', color: 'inherit', flexWrap: 'wrap', gap: '0.5rem' }}
                  >
                    <div>
                      <strong>{app.opportunityTitle || 'Role call'}</strong>
                      <div className="mf-hint">
                        {app.projectTitle || 'Project'} · {app.isOwner ? (app.applicantStageName || 'Candidate') : `Basis: ${app.qualifyingBasis}`}
                      </div>
                    </div>
                    <div className="mf-row">
                      <Badge tone={STATUS_TONE[app.status] ?? 'info'}>{app.status}</Badge>
                      <span className="mf-hint">Open →</span>
                    </div>
                  </Link>
                ))}
              </div>
            )
          ) : (
            <div className="mf-stack">
              <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                <Link href={`/applications?tab=${tab}`} className="mf-btn mf-btn-ghost mf-btn-sm">
                  <ArrowLeft size={14} /> All applications
                </Link>
                <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                  <Link
                    href={`/applications?tab=${tab}&app=${encodeURIComponent(selected.id)}&step=review`}
                    className={`mf-btn mf-btn-sm ${step === 'review' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
                  >
                    1. Review &amp; consent
                  </Link>
                  {interviewsUnlocked ? (
                    <Link
                      href={`/applications?tab=${tab}&app=${encodeURIComponent(selected.id)}&step=interviews`}
                      className={`mf-btn mf-btn-sm ${step === 'interviews' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
                    >
                      2. Interviews ({rounds.length})
                    </Link>
                  ) : (
                    <span className="mf-btn mf-btn-secondary mf-btn-sm" aria-disabled="true" style={{ opacity: 0.55, cursor: 'not-allowed' }}>
                      <Lock size={13} /> 2. Interviews (shortlist first)
                    </span>
                  )}
                  <Link
                    href={`/applications?tab=${tab}&app=${encodeURIComponent(selected.id)}&step=messages`}
                    className={`mf-btn mf-btn-sm ${step === 'messages' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
                  >
                    3. Messages ({messages.length})
                  </Link>
                </div>
              </div>

              {step === 'review' && (
                <section className="mf-card mf-stack">
                  <div className="mf-row-between">
                    <div>
                      <h2 className="mf-h2" style={{ margin: 0 }}>{selected.opportunityTitle || 'Role call'}</h2>
                      <div className="mf-muted">{selected.projectTitle} · v{selected.version}</div>
                    </div>
                    <Badge tone={STATUS_TONE[selected.status] ?? 'info'}>{selected.status}</Badge>
                  </div>

                  <div className="mf-card-subtle">
                    <div className="mf-hint">Cover note</div>
                    <p style={{ margin: '0.25rem 0 0' }}>{selected.coverNote || 'No cover note provided.'}</p>
                    <div className="mf-hint" style={{ marginTop: '0.5rem' }}>Qualifying basis: <strong>{selected.qualifyingBasis}</strong></div>
                  </div>

                  <ApplicationAgreement key={selected.id} applicationId={selected.id} opportunityId={selected.opportunityId} owner={canManageTeam} onChoose={canManageInterviews ? (number,title) => { setRoundNumber(number); setRoundTitle(title); } : undefined} />
                  {selected.respectfulMessage && (
                    <Alert tone="info"><strong>Decision note:</strong> {selected.respectfulMessage}</Alert>
                  )}

                  {canManageTeam ? (
                    <div className="mf-stack-sm">
                      <div className="mf-row" style={{ gap: '0.4rem' }}>
                        {selected.applicantEmail ? (
                          <Badge tone="success"><ShieldCheck size={12} /> Consented email: {selected.applicantEmail}</Badge>
                        ) : (
                          <Badge tone="warning"><EyeOff size={12} /> Email hidden until applicant consents</Badge>
                        )}
                      </div>
                      <form onSubmit={handleDecision} className="mf-stack-sm" style={{ borderTop: '1px solid var(--mf-border)', paddingTop: '0.75rem' }}>
                        <h3 className="mf-h3" style={{ margin: 0 }}><UserCheck size={16} style={{ verticalAlign: '-3px' }} /> Human hiring decision</h3>
                        <Field htmlFor="dec-status" label="Next status">
                          <select id="dec-status" className="mf-select" value={decisionStatus} onChange={(e) => setDecisionStatus(e.target.value)}>
                            <option value="UNDER_REVIEW">Under review</option>
                            <option value="SHORTLISTED">Shortlisted (unlocks Interviews)</option>
                            <option value="INTERVIEWING">Interviewing</option>
                            <option value="REJECTED">Rejected</option>
                          </select>
                        </Field>
                        <Field htmlFor="dec-msg" label="Respectful candidate message" hint="Required (5+ chars) when rejecting.">
                          <textarea id="dec-msg" className="mf-textarea" value={respectfulMessage} onChange={(e) => setRespectfulMessage(e.target.value)} placeholder="Clear, respectful update for the candidate…" />
                        </Field>
                        <Field htmlFor="dec-notes" label="Private owner notes (never shown to applicant or delegates)">
                          <input id="dec-notes" className="mf-input" value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} placeholder="Internal panel notes…" />
                        </Field>
                        <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                          <CheckCircle2 size={15} /> Record human decision
                        </button>
                      </form>
                      <Disclosure summary={`Team delegates (${delegates.filter((d) => !d.revokedAt).length} active)`}>
                        <form onSubmit={handleGrantDelegate} className="mf-stack-sm">
                          {delegates.length > 0 && (
                            <div className="mf-stack-sm">
                              {delegates.map((d) => (
                                <div key={d.id} className="mf-card-subtle mf-row-between" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                                  <span className="mf-hint">{d.scope} · {d.delegateId.slice(0, 8)}… · {d.revokedAt ? 'Revoked' : `until ${new Date(d.expiresAt).toLocaleString()}`}</span>
                                  {!d.revokedAt && (
                                    <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void handleRevokeDelegate(d.id)}>Revoke</button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="mf-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                            <input aria-label="Delegate account UUID" className="mf-input" style={{ flex: 1, minWidth: 200 }} value={delegateAccountId} onChange={(e) => setDelegateAccountId(e.target.value)} placeholder="Delegate account UUID" />
                            <select aria-label="Delegate scope" className="mf-select" style={{ width: 'auto' }} value={delegateScope} onChange={(e) => setDelegateScope(e.target.value as 'COORDINATOR' | 'INBOX_RESPONDER')}>
                              <option value="COORDINATOR">Coordinator (interviews)</option>
                              <option value="INBOX_RESPONDER">Inbox responder (messages)</option>
                            </select>
                            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !delegateAccountId.trim()}>Grant</button>
                          </div>
                        </form>
                      </Disclosure>
                      {['SHORTLISTED', 'INTERVIEWING'].includes(selected.status) && (
                        <Disclosure summary="Draft / issue offer (B07 — outside Studio Vault)">
                          <div className="mf-stack-sm">
                            <p className="mf-hint" style={{ margin: 0 }}>
                              Requires verified identity + READY Studio Vault before issuing. Negotiate exact paid/unpaid terms here, then refine revisions and set the onboarding deadline on the offer screen.
                            </p>
                            <div className="mf-grid-2">
                              <Field htmlFor={`off-type-${selected.id}`} label="Engagement type">
                                <select id={`off-type-${selected.id}`} className="mf-select" defaultValue="CONTRACT">
                                  <option value="CONTRACT">Contract</option>
                                  <option value="FREELANCE">Freelance</option>
                                  <option value="EMPLOYEE">Employee</option>
                                  <option value="INTERNSHIP">Internship</option>
                                  <option value="VOLUNTEER">Volunteer</option>
                                </select>
                              </Field>
                              <Field htmlFor={`off-pay-${selected.id}`} label="Pay status">
                                <select id={`off-pay-${selected.id}`} className="mf-select" defaultValue="PAID">
                                  <option value="PAID">Paid</option>
                                  <option value="UNPAID">Unpaid / credit</option>
                                </select>
                              </Field>
                            </div>
                            <div className="mf-grid-2">
                              <Field htmlFor={`off-amt-${selected.id}`} label="Negotiated amount (if paid)">
                                <input id={`off-amt-${selected.id}`} type="number" min="0" step="0.01" defaultValue="5000" className="mf-input" />
                              </Field>
                              <Field htmlFor={`off-basis-${selected.id}`} label="Pay basis & currency (INR)">
                                <select id={`off-basis-${selected.id}`} className="mf-select" defaultValue="DAY">
                                  <option value="HOUR">Per hour</option>
                                  <option value="DAY">Per day</option>
                                  <option value="WEEK">Per week</option>
                                  <option value="MONTH">Per month</option>
                                  <option value="PROJECT">Per project</option>
                                </select>
                              </Field>
                            </div>
                            <Field htmlFor={`off-duties-${selected.id}`} label="Duties summary">
                              <input id={`off-duties-${selected.id}`} className="mf-input" defaultValue={`Engagement for ${selected.opportunityTitle || 'role call'}`} />
                            </Field>
                            <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="mf-btn mf-btn-primary mf-btn-sm"
                                disabled={busy}
                                onClick={async () => {
                                  const engagementType = (document.getElementById(`off-type-${selected.id}`) as HTMLSelectElement)?.value || 'CONTRACT';
                                  const payStatus = (document.getElementById(`off-pay-${selected.id}`) as HTMLSelectElement)?.value || 'PAID';
                                  const amount = Number((document.getElementById(`off-amt-${selected.id}`) as HTMLInputElement)?.value || 0);
                                  const payBasis = (document.getElementById(`off-basis-${selected.id}`) as HTMLSelectElement)?.value || 'DAY';
                                  const dutiesSummary = (document.getElementById(`off-duties-${selected.id}`) as HTMLInputElement)?.value?.trim() || `Engagement for ${selected.opportunityTitle || 'role call'}`;
                                  setBusy(true);
                                  const res = await apiFetch<{ offer: { id: string } }>('engagements/offers/draft', {
                                    method: 'POST',
                                    body: {
                                      applicationId: selected.id,
                                      engagementType,
                                      payStatus,
                                      currency: payStatus === 'PAID' ? 'INR' : undefined,
                                      amount: payStatus === 'PAID' ? amount : undefined,
                                      payBasis: payStatus === 'PAID' ? payBasis : undefined,
                                      dutiesSummary,
                                      termsText: 'Engagement agreement subject to 8-step Studio Vault onboarding, confidentiality rules, and explicit owner authorization.',
                                    },
                                  });
                                  setBusy(false);
                                  if (res.ok && res.data.offer?.id) {
                                    router.push(`/offers/${res.data.offer.id}`);
                                  } else if (res.error === 'OFFER_ALREADY_EXISTS') {
                                    router.push('/engagements');
                                  } else {
                                    setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
                                  }
                                }}
                              >
                                Create offer draft
                              </button>
                              <Link href="/engagements" className="mf-btn mf-btn-secondary mf-btn-sm">Offers &amp; Onboarding</Link>
                            </div>
                          </div>
                        </Disclosure>
                      )}
                    </div>
                  ) : selected.isDelegate ? (
                    <Alert tone="info">
                      You have scoped delegate access ({selected.canCoordinate ? 'Coordinator' : 'Inbox responder'}). Final hiring decisions, private notes, and candidate contact emails remain owner-only.
                    </Alert>
                  ) : (
                    <div className="mf-stack-sm">
                      <ToggleSwitch
                        id="consent-email"
                        label="Share my verified email with this project owner"
                        checked={selected.contactConsentEmail}
                        disabled={busy}
                        onCheckedChange={(v) => void toggleConsent(selected, 'email', v)}
                      />
                      <ToggleSwitch
                        id="consent-phone"
                        label="Share my verified phone with this project owner"
                        checked={selected.contactConsentPhone}
                        disabled={busy}
                        onCheckedChange={(v) => void toggleConsent(selected, 'phone', v)}
                      />
                      {!['WITHDRAWN', 'REJECTED'].includes(selected.status) && (
                        <div>
                          <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void handleWithdraw(selected)}>
                            <XCircle size={15} /> Withdraw application
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              {step === 'interviews' && (
                <section className="mf-card mf-stack-sm">
                  <h2 className="mf-h2" style={{ margin: 0 }}><CalendarClock size={17} style={{ verticalAlign: '-3px' }} /> Interview rounds</h2>
                  {rounds.length === 0 ? (
                    <p className="mf-muted" style={{ margin: 0 }}>No interview rounds scheduled yet.</p>
                  ) : (
                    <div className="mf-stack-sm">
                      {rounds.map((r) => (
                        <div key={r.id} className="mf-card-subtle mf-stack-sm">
                          <div className="mf-row-between">
                            <strong>Round {r.roundNumber}: {r.title}</strong>
                            <div className="mf-row" style={{ gap: '0.35rem' }}>
                              <Badge tone="neutral">{r.durationMinutes ?? 30} min · v{r.planVersion ?? 1}</Badge>
                              <Badge tone={r.status === 'CANCELLED' ? 'danger' : 'info'}>{r.status}</Badge>
                            </div>
                          </div>
                          {r.scheduledAt && (
                            <time dateTime={new Date(r.scheduledAt).toISOString()}>
                              {new Date(r.scheduledAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' })}
                            </time>
                          )}
                          <div className="mf-hint">
                            {r.meetingUrl ? (
                              <a href={r.meetingUrl} target="_blank" rel="noopener noreferrer">{r.meetingUrl}</a>
                            ) : 'Meeting link pending'}
                          </div>
                          <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => void handleToggleRevisions(r.id)}>
                              {revisionsByRound[r.id] ? 'Hide history' : 'Plan history'}
                            </button>
                            {canManageInterviews && r.status !== 'CANCELLED' && (
                              <>
                                <input
                                  aria-label={`Reschedule time for round ${r.roundNumber}`}
                                  type="datetime-local"
                                  className="mf-input"
                                  style={{ width: 'auto', minWidth: 190 }}
                                  value={rescheduleTimes[r.id] ?? ''}
                                  onChange={(e) => setRescheduleTimes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                                />
                                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !rescheduleTimes[r.id]} onClick={() => void handleRescheduleRound(r)}>
                                  Reschedule
                                </button>
                                <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void handleCancelRound(r)}>
                                  Cancel round
                                </button>
                              </>
                            )}
                          </div>
                          {revisionsByRound[r.id] && (
                            <div className="mf-stack-sm" style={{ borderTop: '1px solid var(--mf-border)', paddingTop: '0.4rem' }}>
                              {revisionsByRound[r.id].map((rev) => (
                                <div key={rev.id} className="mf-hint">
                                  v{rev.version} · {rev.snapshot.status ?? 'UPDATED'} · {new Date(rev.createdAt).toLocaleString()}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {canManageInterviews && !['WITHDRAWN', 'REJECTED'].includes(selected.status) && (
                    <>
                      <Disclosure summary={`My weekly availability windows (${availability.length})`}>
                        <form onSubmit={handleAddAvailability} className="mf-stack-sm">
                          {availability.length > 0 && (
                            <div className="mf-hint">{availability.map((w) => `${DAYS[w.dayOfWeek]} ${fmtMin(w.startMinute)}–${fmtMin(w.endMinute)} (${w.timezone})`).join(' · ')}</div>
                          )}
                          <div className="mf-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                            <select aria-label="Availability day" className="mf-select" style={{ width: 'auto' }} value={availDay} onChange={(e) => setAvailDay(Number(e.target.value))}>
                              {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                            </select>
                            <input aria-label="Start time" type="time" className="mf-input" style={{ width: 'auto' }} value={availStart} onChange={(e) => setAvailStart(e.target.value)} />
                            <input aria-label="End time" type="time" className="mf-input" style={{ width: 'auto' }} value={availEnd} onChange={(e) => setAvailEnd(e.target.value)} />
                            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Save window</button>
                          </div>
                        </form>
                      </Disclosure>
                      <form onSubmit={handleScheduleRound} className="mf-stack-sm" style={{ borderTop: '1px solid var(--mf-border)', paddingTop: '0.75rem' }}>
                      <Field htmlFor="round-title" label={`Schedule round ${roundNumber} title`}>
                        <input id="round-title" className="mf-input" value={roundTitle} onChange={(e) => setRoundTitle(e.target.value)} placeholder="e.g. Director chemistry call" required />
                      </Field>
                      <Field htmlFor="round-time" label="Interview date and time" hint="Use your local time. Overlapping slots are blocked automatically.">
                        <input id="round-time" className="mf-input" type="datetime-local" value={roundTime} onChange={(e) => setRoundTime(e.target.value)} required />
                      </Field>
                      <Field htmlFor="round-duration" label="Duration">
                        <select id="round-duration" className="mf-select" value={roundDuration} onChange={(e) => setRoundDuration(Number(e.target.value))}>
                          <option value={15}>15 minutes</option>
                          <option value={30}>30 minutes</option>
                          <option value={45}>45 minutes</option>
                          <option value={60}>60 minutes</option>
                          <option value={90}>90 minutes</option>
                        </select>
                      </Field>
                      <Field htmlFor="round-url" label="Approved HTTPS meeting link" hint="Google Meet, Microsoft Teams, or Zoom only.">
                        <input id="round-url" className="mf-input" value={meetingUrl} onChange={(e) => setMeetingUrl(e.target.value)} placeholder="https://meet.google.com/abc-defg-hij" />
                      </Field>
                      <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !roundTitle.trim() || !roundTime}>
                        Schedule round {roundNumber}
                      </button>
                    </form>
                    </>
                  )}
                </section>
              )}

              {step === 'messages' && (
                <section className="mf-card mf-stack-sm">
                  <h2 className="mf-h2" style={{ margin: 0 }}><MessageSquare size={17} style={{ verticalAlign: '-3px' }} /> Two-party inquiry inbox</h2>
                  {msgCursor && (
                    <div>
                      <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => void loadOlderMessages()}>
                        Load older messages
                      </button>
                    </div>
                  )}
                  {messages.length === 0 ? (
                    <p className="mf-muted" style={{ margin: 0 }}>No inquiry messages yet. Only authorized parties can view this thread.</p>
                  ) : (
                    <div className="mf-stack-sm">
                      {messages.map((m) => (
                        <div key={m.id} className="mf-card-subtle" style={{ borderLeft: m.mine ? '3px solid var(--mf-accent)' : '3px solid var(--mf-border)', opacity: m.pending ? 0.72 : 1 }}>
                          <div className="mf-row-between">
                            <span className="mf-hint">{m.mine ? 'You' : selected.isOwner || selected.isDelegate ? 'Applicant' : 'Hiring team'}</span>
                            <span className="mf-hint">
                              {m.pending ? 'Sending…' : m.failed ? 'Failed' : m.readAt ? 'Read' : m.deliveredAt ? 'Delivered' : 'Sent'}
                            </span>
                          </div>
                          <div>{m.body}</div>
                          {m.failed && m.requestId && (
                            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" style={{ marginTop: '0.3rem' }} onClick={() => void submitMessageText(m.body, m.requestId!)}>
                              Retry send
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {draftConflict && (
                    <Alert tone="warning">
                      Your message draft was changed in another tab. Reload the saved draft or continue editing carefully before sending.
                    </Alert>
                  )}
                  <form onSubmit={handleSendMessage} className="mf-row" style={{ gap: '0.5rem' }}>
                    <input
                      aria-label="Inquiry message"
                      className="mf-input"
                      style={{ flex: 1 }}
                      value={msgText}
                      disabled={busy}
                      maxLength={2000}
                      onChange={(e) => {
                        const next = e.target.value;
                        sendId.current = null;
                        setMsgText(next);
                        setDraftConflict(false);
                        if (typeof window !== 'undefined' && selected) window.localStorage.setItem(`mf_msg_draft_${selected.id}`, next);
                      }}
                      placeholder="Ask or clarify role details…"
                    />
                    <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !msgText.trim()}>
                      <Send size={14} /> Send
                    </button>
                  </form>
                </section>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

// Reset private notes, pending requests and drafts when the selected application changes.
function ApplicationRoute() {
  const params = useSearchParams();
  const { account } = useAuth();
  return <ApplicationsContent key={JSON.stringify([account?.accountId, params.get('tab'), params.get('app')])} />;
}

export default function ApplicationsPage() {
  return (
    <Suspense fallback={<div className="mf-card">Loading applications…</div>}>
      <ApplicationRoute />
    </Suspense>
  );
}
