'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Clock3, FileSignature, Lock } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';
import { Alert, Badge, EmptyState, Skeleton } from '../../components/ui';
import { apiGet, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';
import { formatOfferCompensation } from '../../lib/offer-diff';

interface OfferSummary {
  id: string;
  applicationId: string;
  projectId: string;
  isOwner: boolean;
  department: string;
  roleTitle: string;
  status: string;
  version: number;
  deadlineUtc: string | null;
  engagementId: string | null;
  engagementState: string | null;
  currentStep: number | null;
  comparison?: {
    advertised: { status: string; currency: string | null; min: number | null; max: number | null; basis: string | null };
    negotiated: { status: string; currency: string | null; amount: number | null; basis: string | null };
    variance: string;
  } | null;
}

interface EngagementSummary {
  id: string;
  offer_id: string;
  project_id: string;
  project_title: string;
  isOwner: boolean;
  department: string;
  role_title: string;
  state: string;
  current_step: number;
  nextStep: number | null;
  deadline_local: string;
  deadline_timezone: string;
  deadline_utc: string;
}

const OFFER_TONE: Record<string, 'neutral' | 'success' | 'warning' | 'danger' | 'info'> = {
  DRAFT: 'neutral',
  ISSUED: 'warning',
  ACCEPTED: 'success',
  SUPERSEDED: 'neutral',
  CANCELLED: 'danger',
};

const ENG_TONE: Record<string, 'neutral' | 'success' | 'warning' | 'danger' | 'info'> = {
  PENDING_ONBOARDING: 'info',
  DEADLINE_REVIEW: 'warning',
  MEMBER_READY: 'success',
  ONBOARDING_CLOSED: 'neutral',
  ESCALATED: 'danger',
};

export default function EngagementsOverviewPage() {
  const { account, addRealtimeListener } = useAuth();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'anon';

  const engQuery = useQuery({
    queryKey: ['engagements-overview', accountId],
    queryFn: async () => {
      const [oRes, eRes] = await Promise.all([
        apiGet<'engagements/offers', { offers: OfferSummary[] }>('engagements/offers'),
        apiGet<'engagements/engagements', { engagements: EngagementSummary[] }>('engagements/engagements'),
      ]);
      if (!oRes.ok) {
        return {
          offers: [] as OfferSummary[],
          engagements: [] as EngagementSummary[],
          error: formatApiError(oRes.error, oRes.status),
        };
      }
      return {
        offers: oRes.data.offers ?? [],
        engagements: eRes.ok ? (eRes.data.engagements ?? []) : [],
        error: null as string | null,
      };
    },
  });

  useEffect(() => {
    return addRealtimeListener((env) => {
      if (env.event.startsWith('notification.')) {
        void queryClient.invalidateQueries({ queryKey: ['engagements-overview', accountId] });
      }
    });
  }, [accountId, addRealtimeListener, queryClient]);

  const offers = engQuery.data?.offers ?? [];
  const engagements = engQuery.data?.engagements ?? [];
  const error = engQuery.data?.error ?? null;

  return (
    <div style={{ maxWidth: 960, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <p className="mf-eyebrow">B07 · Offers &amp; Studio Vault onboarding</p>
          <h1 className="mf-h1">{t('engagementsTitle')}</h1>
          <p className="mf-lead">{t('engagementsSubtitle')}</p>
        </div>
        <div className="mf-row">
          <Link href="/applications" className="mf-btn mf-btn-secondary mf-btn-sm">{t('navApplications')}</Link>
          <Link href="/vault" className="mf-btn mf-btn-primary mf-btn-sm">{t('navVault')}</Link>
        </div>
      </div>

      {error && <Alert tone="warning">{error}</Alert>}

      <Alert tone="info">
        <Lock size={15} style={{ verticalAlign: '-3px', marginRight: 6 }} />
        Accepting an offer creates a <strong>pending onboarding case</strong> only. Zero protected script or Vault access is granted until all 8 steps and owner approval complete.
      </Alert>

      {engQuery.isLoading ? (
        <div className="mf-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : (
        <div className="mf-stack">
          <section className="mf-card mf-stack">
            <div className="mf-row-between">
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <FileSignature size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                Active offers ({offers.length})
              </h2>
            </div>
            {offers.length === 0 ? (
              <EmptyState
                title="No offers yet"
                body="Shortlisted or interviewing applications can move to an offer from the Applications page once verified identity and a READY Studio Vault exist."
                action={<Link href="/applications" className="mf-btn mf-btn-secondary mf-btn-sm">Open Applications</Link>}
              />
            ) : (
              <div className="mf-stack-sm">
                {offers.map((o) => {
                  const comp = formatOfferCompensation(o.comparison);
                  return (
                  <div key={o.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                    <div>
                      <div className="mf-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong>{o.roleTitle}</strong>
                        <Badge tone={OFFER_TONE[o.status] ?? 'neutral'}>{o.status}</Badge>
                        <Badge tone="neutral">{o.isOwner ? 'Owner' : 'Candidate'}</Badge>
                        {o.comparison?.variance && o.comparison.variance !== 'MATCHED' && (
                          <Badge tone={o.comparison.variance === 'BELOW_RANGE' ? 'warning' : 'info'}>
                            {o.comparison.variance.replaceAll('_', ' ')}
                          </Badge>
                        )}
                      </div>
                      <div className="mf-hint">
                        {o.department} · Revision v{o.version}
                        {o.deadlineUtc ? ` · Deadline ${new Date(o.deadlineUtc).toLocaleString()}` : ''}
                      </div>
                      {comp && (
                        <div className="mf-hint" data-testid="offer-list-compensation">
                          Original: {comp.advertised} · Negotiated: <strong>{comp.negotiated}</strong>
                        </div>
                      )}
                    </div>
                    <div className="mf-row">
                      {o.engagementId && (
                        <Link href={`/engagements/${o.engagementId}`} className="mf-btn mf-btn-secondary mf-btn-sm">
                          Onboarding ({o.currentStep ?? 0}/8)
                        </Link>
                      )}
                      <Link href={`/offers/${o.id}`} className="mf-btn mf-btn-primary mf-btn-sm">
                        Open offer <ArrowRight size={14} />
                      </Link>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="mf-card mf-stack">
            <h2 className="mf-h2" style={{ margin: 0 }}>
              <Clock3 size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
              Onboarding cases ({engagements.length})
            </h2>
            {engagements.length === 0 ? (
              <EmptyState
                title="No onboarding cases"
                body="Accepted offers create a step-by-step onboarding case here."
              />
            ) : (
              <div className="mf-stack-sm">
                {engagements.map((e) => (
                  <div key={e.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                    <div>
                      <div className="mf-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong>{e.role_title}</strong>
                        <Badge tone={ENG_TONE[e.state] ?? 'neutral'}>{e.state.replaceAll('_', ' ')}</Badge>
                        <Badge tone="neutral">{e.isOwner ? 'Owner' : 'Crew'}</Badge>
                      </div>
                      <div className="mf-hint">
                        {e.project_title} · {e.department} · Step {e.current_step} of 8 · Due {e.deadline_local} ({e.deadline_timezone})
                      </div>
                    </div>
                    <div className="mf-row">
                      {e.state === 'MEMBER_READY' && (
                        <Link href={`/vault?project=${e.project_id}`} className="mf-btn mf-btn-secondary mf-btn-sm">
                          <CheckCircle2 size={14} /> Open Vault
                        </Link>
                      )}
                      <Link href={`/engagements/${e.id}`} className="mf-btn mf-btn-primary mf-btn-sm">
                        {e.state === 'DEADLINE_REVIEW' && e.isOwner ? 'Review deadline' : e.state === 'MEMBER_READY' ? 'View summary' : `Step ${e.nextStep ?? e.current_step} of 8`}
                        <ArrowRight size={14} />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
