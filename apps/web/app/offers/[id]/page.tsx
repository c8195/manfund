'use client';

import { ArrowLeft, ArrowRight, CheckCircle2, FileSignature, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Disclosure, Field } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';

interface OfferVersionRow {
  id: string;
  version_number: number;
  engagement_type: string;
  negotiated_pay_status: string;
  negotiated_currency: string | null;
  negotiated_amount: string | null;
  negotiated_pay_basis: string | null;
  compensation_period: string | null;
  duties_summary: string;
  terms_text: string;
  terms_hash: string;
  local_deadline: string | null;
  deadline_timezone: string | null;
  deadline_utc: string | null;
  created_at: string;
}

interface OfferDetail {
  id: string;
  applicationId: string;
  opportunityId: string;
  projectId: string;
  projectTitle: string;
  isOwner: boolean;
  department: string;
  roleTitle: string;
  status: string;
  version: number;
  vaultStatus: string | null;
  vacancyFull: boolean;
  engagementId: string | null;
  engagementState: string | null;
  currentStep: number | null;
  comparison: {
    advertised: { status: string; currency: string | null; min: number | null; max: number | null; basis: string | null };
    negotiated: { status: string; currency: string | null; amount: number | null; basis: string | null };
    variance: string;
  } | null;
}

function getOrCreateIdemKey(offerId: string, version: number, termsHash: string): string {
  const storageKey = `mf_offer_accept_${offerId}_v${version}_${termsHash.slice(0, 12)}`;
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing) return existing;
    const created = `accept-${offerId.slice(0, 8)}-v${version}-${crypto.randomUUID().slice(0, 8)}`;
    window.sessionStorage.setItem(storageKey, created);
    return created;
  } catch {
    return `accept-${offerId.slice(0, 8)}-v${version}`;
  }
}

export default function OfferDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const offerId = params.id;

  const [offer, setOffer] = useState<OfferDetail | null>(null);
  const [active, setActive] = useState<OfferVersionRow | null>(null);
  const [versions, setVersions] = useState<OfferVersionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const [revisePayStatus, setRevisePayStatus] = useState('PAID');
  const [reviseAmount, setReviseAmount] = useState('');
  const [reviseCurrency, setReviseCurrency] = useState('INR');
  const [reviseBasis, setReviseBasis] = useState('DAY');
  const [reviseDuties, setReviseDuties] = useState('');
  const [reviseTerms, setReviseTerms] = useState('');
  const [localDeadline, setLocalDeadline] = useState('2026-12-30T18:00');
  const [deadlineTimezone, setDeadlineTimezone] = useState('Asia/Kolkata');
  const [consentChecked, setConsentChecked] = useState(false);
  const [vacancy, setVacancy] = useState<{ totalHeadcount: number; filledCount: number; remaining: number } | null>(null);
  const [newHeadcount, setNewHeadcount] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiFetch<{ offer: OfferDetail; activeVersion: OfferVersionRow | null; versions: OfferVersionRow[] }>(
      `engagements/offers/detail?id=${encodeURIComponent(offerId)}`,
    );
    setLoading(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setOffer(res.data.offer);
    setActive(res.data.activeVersion);
    setVersions(res.data.versions ?? []);
    if (res.data.offer?.opportunityId) {
      const capRes = await apiFetch<{ totalHeadcount: number; filledCount: number; remaining: number }>(
        `engagements/vacancies/detail?opportunityId=${encodeURIComponent(res.data.offer.opportunityId)}`,
      );
      if (capRes.ok) {
        setVacancy(capRes.data);
        setNewHeadcount(capRes.data.totalHeadcount);
      }
    }
    if (res.data.activeVersion) {
      const av = res.data.activeVersion;
      setRevisePayStatus(av.negotiated_pay_status);
      setReviseAmount(av.negotiated_amount ?? '');
      setReviseCurrency(av.negotiated_currency ?? 'INR');
      setReviseBasis(av.negotiated_pay_basis ?? 'DAY');
      setReviseDuties(av.duties_summary);
      setReviseTerms(av.terms_text);
      if (av.local_deadline) setLocalDeadline(av.local_deadline);
      if (av.deadline_timezone) setDeadlineTimezone(av.deadline_timezone);
    }
  }, [offerId]);

  useEffect(() => {
    void load();
  }, [load]);

  function toUtcIso(localVal: string): string {
    const dt = new Date(localVal);
    return Number.isNaN(dt.getTime()) ? new Date(Date.now() + 7 * 86400_000).toISOString() : dt.toISOString();
  }

  async function handleRevise(e: FormEvent) {
    e.preventDefault();
    if (!offer || !active) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('engagements/offers/draft', {
      method: 'POST',
      headers: { 'if-match': `"${offer.version}"` },
      body: {
        applicationId: offer.applicationId,
        offerId: offer.id,
        expectedVersion: offer.version,
        engagementType: active.engagement_type,
        payStatus: revisePayStatus,
        currency: revisePayStatus === 'PAID' ? reviseCurrency : undefined,
        amount: revisePayStatus === 'PAID' ? Number(reviseAmount) : undefined,
        payBasis: revisePayStatus === 'PAID' ? reviseBasis : undefined,
        dutiesSummary: reviseDuties,
        termsText: reviseTerms,
        localDeadline,
        deadlineTimezone,
        deadlineUtc: toUtcIso(localDeadline),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'New offer revision saved. Previous preview acceptances are invalidated.' });
    await load();
  }

  async function handleIssue() {
    if (!offer) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('engagements/offers/issue', {
      method: 'POST',
      headers: { 'if-match': `"${offer.version}"` },
      body: {
        offerId: offer.id,
        expectedVersion: offer.version,
        localDeadline,
        deadlineTimezone,
        deadlineUtc: toUtcIso(localDeadline),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Offer issued to candidate with onboarding deadline.' });
    await load();
  }

  async function handleSaveHeadcount() {
    if (!offer) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('engagements/vacancies/headcount', {
      method: 'POST',
      body: { opportunityId: offer.opportunityId, totalHeadcount: Number(newHeadcount) },
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: 'Vacancy headcount updated.' });
    await load();
  }

  async function handleAccept() {
    if (!offer || !active || !consentChecked) return;
    setBusy(true);
    setNotice(null);
    const idemKey = getOrCreateIdemKey(offer.id, offer.version, active.terms_hash);
    const res = await apiFetch<{ engagementId: string; state: string; nextStep: number }>('engagements/offers/accept', {
      method: 'POST',
      headers: {
        'if-match': `"${offer.version}"`,
        'idempotency-key': idemKey,
      },
      body: {
        offerId: offer.id,
        expectedVersion: offer.version,
        termsHash: active.terms_hash,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Offer accepted. Redirecting to Studio Vault onboarding Step 1 of 8…' });
    router.push(`/engagements/${res.data.engagementId}?step=1`);
  }

  return (
    <div style={{ maxWidth: 920, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <Link href="/engagements" className="mf-btn mf-btn-ghost mf-btn-sm">
          <ArrowLeft size={14} /> Offers &amp; Onboarding
        </Link>
        {offer?.engagementId && (
          <Link href={`/engagements/${offer.engagementId}`} className="mf-btn mf-btn-primary mf-btn-sm">
            Continue onboarding ({offer.currentStep ?? 0}/8) <ArrowRight size={14} />
          </Link>
        )}
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {loading || !offer || !active ? (
        <div className="mf-card">{loading ? 'Loading offer…' : 'Offer unavailable.'}</div>
      ) : (
        <div className="mf-stack">
          <section className="mf-card mf-stack">
            <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
              <div>
                <p className="mf-eyebrow">{offer.projectTitle} · {offer.department}</p>
                <h1 className="mf-h1" style={{ margin: 0 }}>{offer.roleTitle}</h1>
                <p className="mf-hint">
                  <FileSignature size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  Offer revision v{offer.version} · Terms hash <code>{active.terms_hash.slice(0, 16)}…</code>
                </p>
              </div>
              <div className="mf-row">
                <Badge tone={offer.status === 'ACCEPTED' ? 'success' : offer.status === 'ISSUED' ? 'warning' : 'neutral'}>{offer.status}</Badge>
                {offer.comparison?.variance && (
                  <Badge tone={offer.comparison.variance === 'BELOW_RANGE' ? 'warning' : 'info'}>
                    {offer.comparison.variance.replaceAll('_', ' ')}
                  </Badge>
                )}
              </div>
            </div>

            {offer.comparison && (
              <div className="mf-grid-2">
                <div className="mf-card-subtle">
                  <div className="mf-eyebrow" style={{ margin: 0 }}>Original advertised range</div>
                  <strong style={{ fontSize: '1.05rem' }}>
                    {offer.comparison.advertised.status === 'UNPAID'
                      ? 'Unpaid / credit'
                      : `${offer.comparison.advertised.currency ?? ''} ${offer.comparison.advertised.min ?? 0} – ${offer.comparison.advertised.max ?? 0} / ${offer.comparison.advertised.basis ?? ''}`}
                  </strong>
                </div>
                <div className="mf-card-subtle">
                  <div className="mf-eyebrow" style={{ margin: 0 }}>Negotiated offer terms</div>
                  <strong style={{ fontSize: '1.05rem' }}>
                    {offer.comparison.negotiated.status === 'UNPAID'
                      ? 'Unpaid / credit'
                      : `${offer.comparison.negotiated.currency ?? ''} ${offer.comparison.negotiated.amount ?? 0} / ${offer.comparison.negotiated.basis ?? ''}`}
                  </strong>
                </div>
              </div>
            )}

            <div className="mf-stack-sm">
              <strong>Duties &amp; scope</strong>
              <p style={{ margin: 0 }}>{active.duties_summary}</p>
              <strong>Engagement terms ({active.engagement_type})</strong>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{active.terms_text}</p>
              {active.deadline_utc && (
                <p className="mf-hint">
                  Onboarding deadline: <strong>{active.local_deadline}</strong> ({active.deadline_timezone}) · UTC <code>{active.deadline_utc}</code>
                </p>
              )}
            </div>
          </section>

          {offer.isOwner && offer.status === 'DRAFT' && (
            <section className="mf-card mf-stack">
              <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                <h2 className="mf-h2" style={{ margin: 0 }}>Issue offer checklist</h2>
                <Badge tone={offer.vaultStatus === 'READY' ? 'success' : 'warning'}>
                  Vault: {offer.vaultStatus ?? 'MISSING'}
                </Badge>
              </div>
              {vacancy && (
                <div className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span className="mf-hint">
                    Vacancy slots: <strong>{vacancy.filledCount} / {vacancy.totalHeadcount}</strong> filled ({vacancy.remaining} remaining)
                  </span>
                  <div className="mf-row">
                    <input aria-label="Total headcount" type="number" min={Math.max(1, vacancy.filledCount)} max={500} className="mf-input" style={{ width: 90 }} value={newHeadcount} onChange={(e) => setNewHeadcount(Number(e.target.value))} />
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void handleSaveHeadcount()}>Update headcount</button>
                  </div>
                </div>
              )}
              {offer.vaultStatus !== 'READY' && (
                <Alert tone="warning">
                  <ShieldAlert size={15} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                  Create a READY Studio Vault before issuing this offer. <Link href="/vault?step=create">Open Studio Vault</Link>
                </Alert>
              )}
              <div className="mf-grid-2">
                <Field htmlFor="offer-deadline" label="Onboarding deadline (local)">
                  <input id="offer-deadline" type="datetime-local" className="mf-input" value={localDeadline} onChange={(e) => setLocalDeadline(e.target.value)} />
                </Field>
                <Field htmlFor="offer-tz" label="IANA timezone">
                  <input id="offer-tz" className="mf-input" value={deadlineTimezone} onChange={(e) => setDeadlineTimezone(e.target.value)} />
                </Field>
              </div>
              <div className="mf-row">
                <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || offer.vaultStatus !== 'READY'} onClick={() => void handleIssue()}>
                  Issue offer with deadline
                </button>
              </div>
              <Disclosure summary="Revise negotiated terms (creates new version)">
                <form onSubmit={handleRevise} className="mf-stack">
                  <div className="mf-grid-2">
                    <Field htmlFor="rev-pay" label="Pay status">
                      <select id="rev-pay" className="mf-select" value={revisePayStatus} onChange={(e) => setRevisePayStatus(e.target.value)}>
                        <option value="PAID">Paid</option>
                        <option value="UNPAID">Unpaid</option>
                      </select>
                    </Field>
                    {revisePayStatus === 'PAID' && (
                      <Field htmlFor="rev-amt" label={`Amount (${reviseCurrency} / ${reviseBasis})`}>
                        <input id="rev-amt" type="number" min="0" step="0.01" className="mf-input" value={reviseAmount} onChange={(e) => setReviseAmount(e.target.value)} />
                      </Field>
                    )}
                  </div>
                  <Field htmlFor="rev-duties" label="Duties summary">
                    <textarea id="rev-duties" className="mf-input" rows={2} value={reviseDuties} onChange={(e) => setReviseDuties(e.target.value)} />
                  </Field>
                  <Field htmlFor="rev-terms" label="Engagement terms">
                    <textarea id="rev-terms" className="mf-input" rows={3} value={reviseTerms} onChange={(e) => setReviseTerms(e.target.value)} />
                  </Field>
                  <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>
                    Save new revision
                  </button>
                </form>
              </Disclosure>
            </section>
          )}

          {!offer.isOwner && offer.status === 'ISSUED' && (
            <section className="mf-card mf-stack">
              <h2 className="mf-h2" style={{ margin: 0 }}>Accept offer terms</h2>
              <p className="mf-muted">
                Accepting records your consent to revision <strong>v{offer.version}</strong> (hash <code>{active.terms_hash.slice(0, 16)}…</code>) and opens Step 1 of 8 in Studio Vault onboarding. No protected files are granted yet.
              </p>
              <label className="mf-row" style={{ cursor: 'pointer', gap: '0.5rem' }}>
                <input type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} />
                <span>I have reviewed the original range, negotiated terms, and onboarding deadline.</span>
              </label>
              <div>
                <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !consentChecked} onClick={() => void handleAccept()}>
                  <CheckCircle2 size={15} /> Accept exact offer terms
                </button>
              </div>
            </section>
          )}

          <Disclosure summary={`Immutable revision history (${versions.length})`}>
            <div className="mf-stack-sm">
              {versions.map((v) => (
                <div key={v.id} className="mf-card-subtle">
                  <div className="mf-row-between">
                    <strong>Version {v.version_number}</strong>
                    <code className="mf-hint">{v.terms_hash.slice(0, 16)}…</code>
                  </div>
                  <div className="mf-hint">
                    {v.negotiated_pay_status === 'UNPAID' ? 'Unpaid' : `${v.negotiated_currency} ${v.negotiated_amount} / ${v.negotiated_pay_basis}`} · {v.local_deadline ?? 'No deadline yet'}
                  </div>
                </div>
              ))}
            </div>
          </Disclosure>
        </div>
      )}
    </div>
  );
}
