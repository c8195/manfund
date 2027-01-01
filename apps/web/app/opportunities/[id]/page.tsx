'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, Save, Send, ShieldCheck, Users } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { OpeningPlanEditor } from '../../../components/hiring-completion';
import { Alert, Badge, ErrorBoundary, Field, Skeleton, Stepper, ToggleSwitch } from '../../../components/ui';
import { apiGet, apiPost, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n } from '../../../lib/i18n';
import { resolveApplyWizardStep } from '../../../lib/workflow-machine';

interface DetailOpportunity {
  id: string; projectId: string; projectTitle: string; projectFormat: string;
  department: string; craftId: string; craftLabel: string;
  title: string; duties: string; language: string; region: string;
  engagementType: string; payStatus: string; currency: string | null;
  amountMin: number | null; amountMax: number | null; payBasis: string | null;
  compensationPeriod: string | null; expensesNote: string;
  status: string; version: number; publisherVerified: boolean;
  assessmentTasks: { id: string; title: string; minutes: number; materials: string; submitted: boolean }[];
  projectEvidenceStatus: string; isOwner: boolean;
}

interface DraftState { version: number; qualifyingBasis?: string; id: string; coverNote: string; status: string; updatedAt: number }
interface ExistingApp { id: string; opportunityId: string; status: string; qualifyingBasis: string }

const CURRENCY_SYM: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };
const BASIS_TEXT: Record<string, string> = { HOUR: 'per hour', DAY: 'per day', WEEK: 'per week', MONTH: 'per month', PROJECT: 'per project' };

function formatPay(o: DetailOpportunity) {
  if (o.payStatus === 'UNPAID') return `UNPAID · ${o.engagementType}`;
  const sym = CURRENCY_SYM[o.currency ?? 'INR'] ?? `${o.currency} `;
  const fmt = (n: number | null) => new Intl.NumberFormat('en-IN').format(Number(n ?? 0));
  return `${sym}${fmt(o.amountMin)}–${fmt(o.amountMax)} ${BASIS_TEXT[o.payBasis ?? 'DAY'] ?? ''}`;
}

export default function OpportunityDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? '';
  const { account } = useAuth();
  const { t } = useI18n();
  const accountId = account?.accountId;
  const queryClient = useQueryClient();

  const [opp, setOpp] = useState<DetailOpportunity | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [existingApp, setExistingApp] = useState<ExistingApp | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [coverNote, setCoverNote] = useState('');
  const [qualifyingBasis, setQualifyingBasis] = useState('PROVISIONAL_PENDING_REVIEW');
  const [consentEmail, setConsentEmail] = useState(false);
  const [consentPhone, setConsentPhone] = useState(false);
  const [requestedStep, setRequestedStep] = useState<'draft' | 'consent'>('draft');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [detailRes, appsRes] = await Promise.all([
      apiGet<'opportunities/detail', { opportunity: DetailOpportunity; draft: DraftState | null }>('opportunities/detail', { id }),
      accountId ? apiGet<'hiring/applications', { applications?: ExistingApp[] }>('hiring/applications') : Promise.resolve(null),
    ]);
    setLoading(false);
    if (detailRes.ok) {
      setOpp(detailRes.data.opportunity);
      setDraft(detailRes.data.draft);
      if (detailRes.data.draft?.coverNote) setCoverNote(detailRes.data.draft.coverNote);
      if (detailRes.data.draft?.qualifyingBasis) {
        setQualifyingBasis(detailRes.data.draft.qualifyingBasis);
        setRequestedStep('consent');
      }
    } else {
      setOpp(null);
    }
    if (appsRes?.ok) {
      const match = (appsRes.data.applications ?? []).find(
        (a) => a.opportunityId === id && a.status !== 'WITHDRAWN',
      );
      setExistingApp(match ?? null);
    }
  }, [id, accountId]);

  useEffect(() => {
    if (id) void load();
  }, [id, load]);

  async function submitAssessment(taskId: string) {
    if (busy || !answers[taskId]?.trim()) return;
    setBusy(true);
    const res = await apiPost('opportunities/assessments/attempt', {
      taskId,
      submissionSummary: answers[taskId].trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice(null);
    setOpp((current) => current && ({
      ...current,
      assessmentTasks: current.assessmentTasks.map((task) =>
        task.id === taskId ? { ...task, submitted: true } : task,
      ),
    }));
  }

  async function saveDraftAndContinue() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'opportunities/drafts', DraftState>('opportunities/drafts', {
      opportunityId: id,
      coverNote,
      qualifyingBasis,
      expectedVersion: draft?.version,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setDraft(res.data);
    setRequestedStep('consent');
    setNotice({ tone: 'success', text: 'Draft saved safely. Now confirm contact-sharing consent and submit.' });
  }

  async function submitFormalApplication() {
    if (!draft) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'hiring/applications/submit', ExistingApp>('hiring/applications/submit', {
      opportunityId: id,
      coverNote: coverNote.trim(),
      qualifyingBasis,
      contactConsentEmail: consentEmail,
      contactConsentPhone: consentPhone,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setExistingApp(res.data);
    if (draft.status === 'DRAFT') {
      const draftRes = await apiPost<'opportunities/drafts/submit', DraftState>('opportunities/drafts/submit', {
        draftId: draft.id,
      });
      if (draftRes.ok) setDraft(draftRes.data);
    }
    await queryClient.invalidateQueries({ queryKey: ['dashboard-progress'] });
    await queryClient.invalidateQueries({ queryKey: ['applications'] });
    setNotice({ tone: 'success', text: 'Formal application submitted! The project owner has been notified.' });
  }

  if (loading) {
    return (
      <div className="mf-card" style={{ maxWidth: 860, margin: '0 auto' }}>
        <Skeleton count={5} label={t('loading')} />
      </div>
    );
  }
  if (!opp) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '2rem auto', textAlign: 'center' }}>
        <h1 className="mf-h1">Role call not available</h1>
        <p className="mf-lead">Only published role calls on verified projects appear publicly. Drafts, paused calls, and blocked creators stay hidden.</p>
        <div className="mf-row" style={{ justifyContent: 'center' }}>
          <Link href="/search" className="mf-btn mf-btn-secondary">Back to search</Link>
        </div>
      </div>
    );
  }

  const wizardStep = resolveApplyWizardStep(Boolean(draft), Boolean(existingApp), requestedStep);

  return (
    <div style={{ maxWidth: 860, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between">
        <Link href="/search" className="mf-btn mf-btn-ghost mf-btn-sm"><ArrowLeft size={14} /> Back to search</Link>
        {opp.isOwner && (
          <div className="mf-row">
            <Link href="/applications?tab=owner" className="mf-btn mf-btn-primary mf-btn-sm">
              <Users size={14} /> Incoming candidates
            </Link>
            <Link href={`/assessments?opportunityId=${encodeURIComponent(opp.id)}`} className="mf-btn mf-btn-secondary mf-btn-sm">
              + Add skill task
            </Link>
          </div>
        )}
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <section className="mf-card mf-stack">
        <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <p className="mf-eyebrow">{opp.projectTitle} · {opp.projectFormat}</p>
            <h1 className="mf-h1">{opp.title}</h1>
            <div className="mf-muted">{opp.craftLabel} · {opp.region} · {opp.language}</div>
          </div>
          <div className="mf-row">
            <Badge tone={opp.payStatus === 'PAID' ? 'success' : 'warning'}>{opp.payStatus} · {opp.engagementType}</Badge>
            <Badge tone={opp.status === 'PUBLISHED' ? 'success' : 'info'}>{opp.status} v{opp.version}</Badge>
          </div>
        </div>

        {opp.payStatus === 'UNPAID' && (
          <Alert tone="warning">
            This role is explicitly labeled <strong>UNPAID · {opp.engagementType}</strong> before you apply. {opp.expensesNote && `Expenses: ${opp.expensesNote}`}
          </Alert>
        )}

        <div className="mf-grid-2">
          <div className="mf-card-subtle">
            <div className="mf-hint">Compensation</div>
            <strong style={{ fontSize: '1.15rem' }}>{formatPay(opp)}</strong>
            {opp.compensationPeriod && <div className="mf-hint">Period: {opp.compensationPeriod}</div>}
          </div>
          <div className="mf-card-subtle">
            <div className="mf-hint">Verification &amp; Vault</div>
            <div className="mf-row" style={{ gap: '0.4rem', marginTop: 2 }}>
              <ShieldCheck size={16} color={opp.publisherVerified ? '#0f6b53' : '#a6540d'} />
              <strong>{opp.publisherVerified && opp.projectEvidenceStatus === 'APPROVED' ? 'Verified Publisher & Evidence' : `Pending (${opp.projectEvidenceStatus})`}</strong>
            </div>
            <div className="mf-hint">No Vault required to apply or publish.</div>
          </div>
        </div>

        <div>
          <h2 className="mf-h3">Duties &amp; expectations</h2>
          <p style={{ margin: '0.35rem 0 0' }}>{opp.duties || 'No additional duties listed.'}</p>
        </div>
        {opp.expensesNote && opp.payStatus === 'PAID' && (
          <div className="mf-hint">Expenses: {opp.expensesNote}</div>
        )}
      </section>

      <ErrorBoundary>
        <OpeningPlanEditor key={`${id}:${accountId}`} opportunityId={id} editable={opp.isOwner} tasks={opp.assessmentTasks} />
      </ErrorBoundary>

      {opp.isOwner ? (
        <section className="mf-card mf-row-between">
          <div>
            <h2 className="mf-h3" style={{ margin: 0 }}>You own this role call</h2>
            <p className="mf-muted" style={{ margin: '0.2rem 0 0' }}>Manage incoming applicants, shortlist decisions, interviews, and inquiries from your Applications workspace.</p>
          </div>
          <Link href="/applications?tab=owner" className="mf-btn mf-btn-primary mf-btn-sm">
            Open inbox <ArrowRight size={14} />
          </Link>
        </section>
      ) : (
        <section className="mf-card mf-stack">
          <div className="mf-row-between">
            <h2 className="mf-h2" style={{ margin: 0 }}>Apply step-by-step</h2>
            {existingApp && <Badge tone="success">{existingApp.status}</Badge>}
          </div>

          {!account ? (
            <div className="mf-row">
              <span className="mf-muted">Sign in to save a draft and submit a formal application.</span>
              <Link href={`/login?next=${encodeURIComponent(`/opportunities/${id}`)}`} className="mf-btn mf-btn-primary mf-btn-sm">Sign in</Link>
            </div>
          ) : wizardStep === 'submitted' && existingApp ? (
            <div className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
              <div className="mf-row">
                <CheckCircle2 size={20} color="#0f6b53" />
                <div>
                  <strong>Application submitted ({existingApp.status})</strong>
                  <div className="mf-hint">Qualifying basis: {existingApp.qualifyingBasis}. The project owner can review it in Applications.</div>
                </div>
              </div>
              <Link href={`/applications?tab=candidate&app=${encodeURIComponent(existingApp.id)}&step=review`} className="mf-btn mf-btn-primary mf-btn-sm">
                Manage application <ArrowRight size={14} />
              </Link>
            </div>
          ) : (
            <div className="mf-stack">
              <Stepper steps={['1. Draft & basis', '2. Consent & submit']} currentIndex={wizardStep === 'draft' ? 0 : 1} />

              {wizardStep === 'draft' ? (
                <div className="mf-stack">
                  <Field htmlFor="app-basis" label="Qualifying basis" hint="You need verified identity and either cleared work or a submitted assessment awaiting expert review.">
                    <select id="app-basis" className="mf-select" value={qualifyingBasis} onChange={(e) => setQualifyingBasis(e.target.value)}>
                      <option value="PROVISIONAL_PENDING_REVIEW">Provisional pending review</option>
                      <option value="CLEARED_PORTFOLIO">Cleared portfolio item</option>
                      <option value="ASSESSMENT_PASS">Independently reviewed craft qualification</option>
                    </select>
                  </Field>
                  {qualifyingBasis === 'PROVISIONAL_PENDING_REVIEW' && (
                    opp.assessmentTasks.length === 0 ? (
                      <p>No public assessment is available for this role. You can save a draft or use cleared work.</p>
                    ) : opp.assessmentTasks.map((task) => (
                      <section className="mf-card-subtle mf-stack-sm" key={task.id}>
                        <strong>{task.title} · {task.minutes} minutes</strong>
                        {task.materials && <p>{task.materials}</p>}
                        {task.submitted ? <p role="status">Submitted for expert review.</p> : (
                          <>
                            <Field htmlFor={task.id} label="Assessment submission">
                              <textarea id={task.id} className="mf-textarea" disabled={busy}
                                value={answers[task.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [task.id]: e.target.value })} />
                            </Field>
                            <button type="button" className="mf-btn mf-btn-secondary"
                              disabled={busy || !answers[task.id]?.trim()} onClick={() => submitAssessment(task.id)}>
                              Submit for expert review
                            </button>
                          </>
                        )}
                      </section>
                    ))
                  )}
                  <Field htmlFor="app-note" label="Cover note / relevant reel context" hint="If the role call pauses while you write, your saved draft stays intact.">
                    <textarea id="app-note" className="mf-textarea" value={coverNote} onChange={(e) => setCoverNote(e.target.value)} placeholder="Share why you fit this production…" />
                  </Field>
                  <div className="mf-row">
                    <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !coverNote.trim()} onClick={saveDraftAndContinue}>
                      <Save size={15} /> Save draft &amp; continue
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mf-stack">
                  <div className="mf-card-subtle">
                    <div className="mf-hint">Saved draft ({qualifyingBasis})</div>
                    <p style={{ margin: '0.25rem 0 0' }}>{coverNote}</p>
                  </div>
                  <ToggleSwitch
                    id="apply-consent-email"
                    label="Share my verified email with this project owner"
                    hint="Optional — stays hidden unless you turn this on."
                    checked={consentEmail}
                    onCheckedChange={setConsentEmail}
                  />
                  <ToggleSwitch
                    id="apply-consent-phone"
                    label="Share my verified phone with this project owner"
                    hint="Optional — you can revoke sharing anytime in Applications."
                    checked={consentPhone}
                    onCheckedChange={setConsentPhone}
                  />
                  <div className="mf-row">
                    <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => setRequestedStep('draft')}>
                      <ArrowLeft size={14} /> Edit draft
                    </button>
                    <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !draft} onClick={submitFormalApplication}>
                      <Send size={15} /> Submit formal application
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
