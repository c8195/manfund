'use client';

import { ArrowLeft, ArrowRight, CheckCircle2, FileSignature, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { TextDiffViewer } from '../../../components/text-diff-viewer';
import { Alert, Badge, Disclosure, Field, Skeleton } from '../../../components/ui';
import { apiFetch, apiGet, apiPost, formatApiError } from '../../../lib/api';
import { zonedLocalToUtcIso } from '../../../lib/deadline-time';
import { useI18n } from '../../../lib/i18n';
import { diffOfferDraft, formatOfferCompensation } from '../../../lib/offer-diff';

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
  const { t } = useI18n();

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
  const [staleConflict, setStaleConflict] = useState<{
    draftBaseVersion: number;
    latestOffer: OfferDetail;
    latestActive: OfferVersionRow;
    latestVersions: OfferVersionRow[];
  } | null>(null);

  const applyServerSnapshot = useCallback((nextOffer: OfferDetail, nextActive: OfferVersionRow | null, nextVersions: OfferVersionRow[]) => {
    setOffer(nextOffer);
    setActive(nextActive);
    setVersions(nextVersions);
    if (nextActive) {
      setRevisePayStatus(nextActive.negotiated_pay_status);
      setReviseAmount(nextActive.negotiated_amount ?? '');
      setReviseCurrency(nextActive.negotiated_currency ?? 'INR');
      setReviseBasis(nextActive.negotiated_pay_basis ?? 'DAY');
      setReviseDuties(nextActive.duties_summary);
      setReviseTerms(nextActive.terms_text);
      if (nextActive.local_deadline) setLocalDeadline(nextActive.local_deadline);
      if (nextActive.deadline_timezone) setDeadlineTimezone(nextActive.deadline_timezone);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiGet<'engagements/offers/detail', { offer: OfferDetail; activeVersion: OfferVersionRow | null; versions: OfferVersionRow[] }>(
      'engagements/offers/detail',
      { id: offerId },
    );
    setLoading(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setStaleConflict(null);
    applyServerSnapshot(res.data.offer, res.data.activeVersion, res.data.versions ?? []);
    if (res.data.offer?.opportunityId) {
      const capRes = await apiGet<'engagements/vacancies/detail', { totalHeadcount: number; filledCount: number; remaining: number }>(
        'engagements/vacancies/detail',
        { opportunityId: res.data.offer.opportunityId },
      );
      if (capRes.ok) {
        setVacancy(capRes.data);
        setNewHeadcount(capRes.data.totalHeadcount);
      }
    }
  }, [applyServerSnapshot, offerId]);

  const staleDiff = useMemo(() => {
    if (!staleConflict) return null;
    return diffOfferDraft(staleConflict.latestActive, {
      payStatus: revisePayStatus,
      currency: reviseCurrency,
      amount: reviseAmount,
      payBasis: reviseBasis,
      dutiesSummary: reviseDuties,
      termsText: reviseTerms,
      localDeadline,
      deadlineTimezone,
    });
  }, [
    deadlineTimezone,
    localDeadline,
    reviseAmount,
    reviseBasis,
    reviseCurrency,
    reviseDuties,
    revisePayStatus,
    reviseTerms,
    staleConflict,
  ]);

  const formattedComp = useMemo(() => formatOfferCompensation(offer?.comparison), [offer?.comparison]);

  useEffect(() => {
    void load();
  }, [load]);

  function resolveDeadlineUtc(localVal: string, tz: string): string | null {
    try {
      return zonedLocalToUtcIso(localVal, tz);
    } catch (err) {
      const code = err instanceof Error ? err.message : 'INVALID_DEADLINE';
      setNotice({
        tone: 'danger',
        text: code === 'DST_NONEXISTENT_LOCAL_TIME'
          ? 'That local time does not exist in the selected timezone (DST spring-forward gap). Choose another time.'
          : code === 'INVALID_TIMEZONE'
            ? 'Enter a valid IANA timezone (for example, Asia/Kolkata or America/New_York).'
            : 'Enter a valid local deadline date and time.',
      });
      return null;
    }
  }

  async function handleRevise(e: FormEvent) {
    e.preventDefault();
    if (!offer || !active) return;
    if (revisePayStatus === 'PAID') {
      const trimmedAmount = reviseAmount.trim();
      const numericAmount = Number(trimmedAmount);
      if (!trimmedAmount || !Number.isFinite(numericAmount) || numericAmount < 0) {
        setNotice({ tone: 'danger', text: 'Enter a valid non-negative compensation amount before saving.' });
        return;
      }
    }
    const deadlineUtcIso = resolveDeadlineUtc(localDeadline, deadlineTimezone);
    if (!deadlineUtcIso) return;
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
        amount: revisePayStatus === 'PAID' ? Number(reviseAmount.trim()) : undefined,
        payBasis: revisePayStatus === 'PAID' ? reviseBasis : undefined,
        dutiesSummary: reviseDuties,
        termsText: reviseTerms,
        localDeadline,
        deadlineTimezone,
        deadlineUtc: deadlineUtcIso,
      },
    });
    setBusy(false);
    if (!res.ok) {
      if (res.status === 412 || res.error === 'STALE_VERSION') {
        const latestRes = await apiGet<'engagements/offers/detail', { offer: OfferDetail; activeVersion: OfferVersionRow | null; versions: OfferVersionRow[] }>(
          'engagements/offers/detail',
          { id: offer.id },
        );
        if (latestRes.ok && latestRes.data.activeVersion) {
          setStaleConflict({
            draftBaseVersion: offer.version,
            latestOffer: latestRes.data.offer,
            latestActive: latestRes.data.activeVersion,
            latestVersions: latestRes.data.versions ?? [],
          });
          setNotice({
            tone: 'warning',
            text: `This offer changed to revision v${latestRes.data.offer.version} while you were editing v${offer.version}. Your draft text is preserved below—review the differences before saving.`,
          });
          return;
        }
      }
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setStaleConflict(null);
    setNotice({ tone: 'success', text: 'New offer revision saved. Previous preview acceptances are invalidated.' });
    await load();
  }

  function handleRebaseDraft() {
    if (!staleConflict) return;
    if (staleConflict.latestOffer.status !== 'DRAFT' && staleConflict.latestOffer.status !== 'ISSUED') {
      setNotice({
        tone: 'warning',
        text: `Revision v${staleConflict.latestOffer.version} is ${staleConflict.latestOffer.status} and cannot be revised. Your draft text remains preserved below.`,
      });
      return;
    }
    setOffer(staleConflict.latestOffer);
    setActive(staleConflict.latestActive);
    setVersions(staleConflict.latestVersions);
    setStaleConflict(null);
    setNotice({
      tone: 'info',
      text: `Base updated to revision v${staleConflict.latestOffer.version}. Your draft edits were kept—submit when ready.`,
    });
  }

  function handleDiscardDraft() {
    if (!staleConflict) return;
    applyServerSnapshot(staleConflict.latestOffer, staleConflict.latestActive, staleConflict.latestVersions);
    setStaleConflict(null);
    setNotice({
      tone: 'info',
      text: `Loaded latest saved revision v${staleConflict.latestOffer.version}.`,
    });
  }

  async function handleIssue() {
    if (!offer) return;
    const deadlineUtcIso = resolveDeadlineUtc(localDeadline, deadlineTimezone);
    if (!deadlineUtcIso) return;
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
        deadlineUtc: deadlineUtcIso,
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
    const res = await apiPost('engagements/vacancies/headcount', {
      opportunityId: offer.opportunityId,
      totalHeadcount: Number(newHeadcount),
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
      if (res.error === 'TERMS_HASH_MISMATCH' || res.status === 412 || res.error === 'STALE_VERSION') {
        const previousHash = active.terms_hash.slice(0, 16);
        setConsentChecked(false);
        await load();
        setNotice({
          tone: 'warning',
          text: `Offer terms changed since preview (${previousHash}…). The latest revision has been loaded—review original and negotiated terms before accepting.`,
        });
        return;
      }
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

      {loading ? (
        <div className="mf-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : !offer || !active ? (
        <div className="mf-card">{t('emptyTitle')}</div>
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

            {formattedComp && (
              <div className="mf-grid-2" data-testid="offer-compensation-comparison">
                <div className="mf-card-subtle">
                  <div className="mf-eyebrow" style={{ margin: 0 }}>Original advertised range</div>
                  <strong style={{ fontSize: '1.05rem' }}>{formattedComp.advertised}</strong>
                </div>
                <div className="mf-card-subtle">
                  <div className="mf-eyebrow" style={{ margin: 0 }}>Negotiated offer terms</div>
                  <strong style={{ fontSize: '1.05rem' }}>{formattedComp.negotiated}</strong>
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

          {offer.isOwner && (offer.status === 'DRAFT' || offer.status === 'ISSUED') && (
            <section className="mf-card mf-stack">
              {offer.status === 'DRAFT' && (
                <>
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
                </>
              )}
              {offer.status === 'ISSUED' && (
                <p className="mf-hint" style={{ margin: 0 }}>
                  Saving a new revision returns this offer to <strong>DRAFT</strong> and invalidates prior candidate acceptance previews.
                </p>
              )}
              <Disclosure summary="Revise negotiated terms (creates new version)">
                <form onSubmit={handleRevise} className="mf-stack">
                  {staleConflict && staleDiff && (
                    <div className="mf-card-subtle mf-stack" data-testid="stale-edit-conflict" role="alert">
                      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                        <strong>Stale edit detected — draft preserved</strong>
                        <Badge tone="warning">
                          Saved v{staleConflict.latestOffer.version} vs your draft from v{staleConflict.draftBaseVersion}
                        </Badge>
                      </div>
                      {staleDiff.fieldDiffs.length > 0 && (
                        <div className="mf-stack-sm">
                          {staleDiff.fieldDiffs.map((d) => (
                            <div key={d.field} className="mf-hint">
                              <strong>{d.label}:</strong> saved <code>{d.serverValue}</code> → your draft <code>{d.draftValue}</code>
                            </div>
                          ))}
                        </div>
                      )}
                      <TextDiffViewer
                        before={staleConflict.latestActive.duties_summary}
                        after={reviseDuties}
                        beforeLabel={`Duties (saved v${staleConflict.latestOffer.version})`}
                        afterLabel="Duties (your draft)"
                        compact
                      />
                      <TextDiffViewer
                        before={staleConflict.latestActive.terms_text}
                        after={reviseTerms}
                        beforeLabel={`Terms (saved v${staleConflict.latestOffer.version})`}
                        afterLabel="Terms (your draft)"
                        compact
                      />
                      <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                        <button
                          type="button"
                          className="mf-btn mf-btn-primary mf-btn-sm"
                          disabled={staleConflict.latestOffer.status !== 'DRAFT' && staleConflict.latestOffer.status !== 'ISSUED'}
                          onClick={handleRebaseDraft}
                        >
                          Keep my draft &amp; rebase onto v{staleConflict.latestOffer.version}
                        </button>
                        <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={handleDiscardDraft}>
                          Discard draft &amp; load latest
                        </button>
                      </div>
                    </div>
                  )}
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
                  {revisePayStatus === 'PAID' && (
                    <div className="mf-grid-2">
                      <Field htmlFor="rev-curr" label="Currency (ISO-4217)">
                        <input id="rev-curr" maxLength={3} className="mf-input" value={reviseCurrency} onChange={(e) => setReviseCurrency(e.target.value.toUpperCase())} />
                      </Field>
                      <Field htmlFor="rev-basis" label="Pay basis">
                        <select id="rev-basis" className="mf-select" value={reviseBasis} onChange={(e) => setReviseBasis(e.target.value)}>
                          <option value="HOUR">Hour</option>
                          <option value="DAY">Day</option>
                          <option value="WEEK">Week</option>
                          <option value="MONTH">Month</option>
                          <option value="PROJECT">Project</option>
                        </select>
                      </Field>
                    </div>
                  )}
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
