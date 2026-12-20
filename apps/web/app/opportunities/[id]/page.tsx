'use client';

import { ArrowLeft, CheckCircle2, Save, Send, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';

interface DetailOpportunity {
  id: string; projectId: string; projectTitle: string; projectFormat: string;
  department: string; craftId: string; craftLabel: string;
  title: string; duties: string; language: string; region: string;
  engagementType: string; payStatus: string; currency: string | null;
  amountMin: number | null; amountMax: number | null; payBasis: string | null;
  compensationPeriod: string | null; expensesNote: string;
  status: string; version: number; publisherVerified: boolean;
  projectEvidenceStatus: string; isOwner: boolean;
}

interface DraftState { id: string; coverNote: string; status: string; updatedAt: number }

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
  const [opp, setOpp] = useState<DetailOpportunity | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [coverNote, setCoverNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiFetch<{ opportunity: DetailOpportunity; draft: DraftState | null }>(`opportunities/detail?id=${encodeURIComponent(id)}`);
    setLoading(false);
    if (res.ok) {
      setOpp(res.data.opportunity);
      setDraft(res.data.draft);
      if (res.data.draft?.coverNote) setCoverNote(res.data.draft.coverNote);
    } else {
      setOpp(null);
    }
  }, [id]);

  useEffect(() => {
    if (id) void load();
  }, [id, load]);

  async function saveDraft() {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<DraftState>('opportunities/drafts', {
      method: 'POST',
      body: { opportunityId: id, coverNote },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setDraft(res.data);
    setNotice({ tone: 'success', text: 'Application draft saved. Refreshing keeps your draft safe.' });
  }

  async function submitDraft() {
    if (!draft) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<DraftState>('opportunities/drafts/submit', {
      method: 'POST',
      body: { draftId: draft.id },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setDraft(res.data);
    setNotice({ tone: 'success', text: 'Application submitted cleanly!' });
  }

  if (loading) return <div className="mf-card">Loading role call…</div>;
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

  return (
    <div style={{ maxWidth: 860, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between">
        <Link href="/search" className="mf-btn mf-btn-ghost mf-btn-sm"><ArrowLeft size={14} /> Back to search</Link>
        {opp.isOwner && (
          <Link href={`/assessments?opportunityId=${encodeURIComponent(opp.id)}`} className="mf-btn mf-btn-secondary mf-btn-sm">
            + Add skill task
          </Link>
        )}
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <section className="mf-card mf-stack">
        <div className="mf-row-between">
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

      <section className="mf-card mf-stack">
        <div className="mf-row-between">
          <h2 className="mf-h2" style={{ margin: 0 }}>Application draft (MF-080)</h2>
          {draft && <Badge tone={draft.status === 'SUBMITTED' ? 'success' : 'info'}>{draft.status}</Badge>}
        </div>
        {!account ? (
          <div className="mf-row">
            <span className="mf-muted">Sign in to save or submit an application draft.</span>
            <Link href="/login" className="mf-btn mf-btn-primary mf-btn-sm">Sign in</Link>
          </div>
        ) : draft?.status === 'SUBMITTED' ? (
          <div className="mf-card-subtle mf-row">
            <CheckCircle2 size={20} color="#0f6b53" />
            <div><strong>Application submitted!</strong><div className="mf-muted">{draft.coverNote}</div></div>
          </div>
        ) : (
          <div className="mf-stack">
            <Field htmlFor="app-note" label="Cover note / relevant reel context" hint="If the role call pauses while you write, submission fails safely with your saved draft intact.">
              <textarea id="app-note" className="mf-textarea" value={coverNote} onChange={e => setCoverNote(e.target.value)} placeholder="Share why you fit this production…" />
            </Field>
            <div className="mf-row">
              <button type="button" className="mf-btn mf-btn-secondary" disabled={busy || !coverNote.trim()} onClick={saveDraft}>
                <Save size={15} /> Save draft
              </button>
              <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !draft} onClick={submitDraft}>
                <Send size={15} /> Submit application
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
