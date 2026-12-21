'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Bell,
  Briefcase,
  CheckCircle2,
  Circle,
  Search,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { InteractiveCard, Reveal } from './motion-primitives';
import { Badge, Disclosure } from './ui';

interface FeedRoleCall {
  id: string;
  projectTitle: string;
  projectFormat: string;
  craftLabel: string;
  title: string;
  duties: string;
  region: string;
  language: string;
  engagementType: string;
  payStatus: string;
  currency: string | null;
  amountMin: number | null;
  amountMax: number | null;
  payBasis: string | null;
}

interface FeedProfile {
  accountId: string;
  handle: string;
  stageName: string;
  bio: string | null;
  craftLabel: string | null;
  craftId: string;
  region: string | null;
  clearedPortfolioCount: number;
}

const CURRENCY_SYM: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };
function formatPay(i: FeedRoleCall) {
  if (i.payStatus === 'UNPAID') return `UNPAID · ${i.engagementType}`;
  const sym = CURRENCY_SYM[i.currency ?? 'INR'] ?? `${i.currency ?? ''} `;
  const fmt = (n: number | null) => new Intl.NumberFormat('en-IN').format(Number(n ?? 0));
  return `${sym}${fmt(i.amountMin)}–${fmt(i.amountMax)} / ${(i.payBasis ?? 'DAY').toLowerCase()}`;
}

export function HomeDashboard() {
  const { account, loading } = useAuth();
  const router = useRouter();
  const [quickQuery, setQuickQuery] = useState('');
  const ready = Boolean(account && account.status === 'CONTACTS_VERIFIED' && account.ageEligible);
  const accountId = account?.accountId ?? 'anon';

  const progressQuery = useQuery({
    queryKey: ['dashboard-progress', accountId],
    enabled: ready,
    queryFn: async () => {
      const [me, pr, op, notifs] = await Promise.all([
        apiFetch<{ handle?: string | null; portfolio?: unknown[] }>('profile/me'),
        apiFetch<{ projects?: unknown[] }>('opportunities/projects'),
        apiFetch<{ opportunities?: unknown[] }>('opportunities/list'),
        apiFetch<{ inbox?: Array<{ readAt: number | null }> }>('hiring/notifications'),
      ]);
      const inbox = notifs.ok ? (notifs.data.inbox ?? []) : [];
      return {
        hasHandle: Boolean(me.ok && me.data.handle),
        handle: me.ok ? (me.data.handle ?? null) : null,
        hasProfile: me.ok,
        portfolioCount: me.ok ? (me.data.portfolio?.length ?? 0) : 0,
        projectCount: pr.ok ? (pr.data.projects?.length ?? 0) : 0,
        oppCount: op.ok ? (op.data.opportunities?.length ?? 0) : 0,
        unreadAlerts: inbox.filter((n) => !n.readAt).length,
      };
    },
  });

  const feedQuery = useQuery({
    queryKey: ['community-feed', accountId],
    enabled: ready,
    queryFn: async () => {
      const res = await apiFetch<{ items?: FeedRoleCall[]; profiles?: FeedProfile[] }>('opportunities/search');
      return {
        items: res.ok ? (res.data.items ?? []).slice(0, 6) : [],
        profiles: res.ok ? (res.data.profiles ?? []).slice(0, 6) : [],
      };
    },
  });

  function onQuickSearch(e: React.FormEvent) {
    e.preventDefault();
    const qs = quickQuery.trim() ? `?q=${encodeURIComponent(quickQuery.trim())}` : '';
    router.push(`/search${qs}`);
  }

  const searchBar = (
    <form className="mf-spotlight" onSubmit={onQuickSearch}>
      <Search size={17} color="#5a5c62" aria-hidden="true" />
      <input
        aria-label="Search role calls and film crew"
        placeholder="Search role calls or film crew (DP, editor, Telugu, Hyderabad)…"
        value={quickQuery}
        onChange={(e) => setQuickQuery(e.target.value)}
      />
      <button type="submit" className="mf-btn mf-btn-inverse mf-btn-sm">Search</button>
    </form>
  );

  if (loading || !account) return searchBar;

  const prog = progressQuery.data ?? {
    hasHandle: false, handle: null, hasProfile: false,
    portfolioCount: 0, projectCount: 0, oppCount: 0, unreadAlerts: 0,
  };
  const feedItems = feedQuery.data?.items ?? [];
  const feedProfiles = feedQuery.data?.profiles ?? [];

  const steps = [
    { done: Boolean(account.emailVerifiedAt), label: 'Email address verified', href: '/signup' },
    { done: Boolean(account.phoneVerifiedAt), label: 'Mobile OTP verified', href: '/signup' },
    { done: Boolean(account.ageEligible), label: '18+ eligibility & consent saved', href: '/signup' },
    { done: prog.hasHandle, label: prog.handle ? `Handle reserved (@${prog.handle})` : 'Reserve your unique handle', href: '/onboarding' },
    { done: prog.hasProfile, label: 'Creator profile & craft saved', href: '/profile/edit' },
    { done: prog.portfolioCount > 0, label: `Portfolio item submitted (${prog.portfolioCount})`, href: '/portfolio' },
    { done: prog.projectCount > 0, label: `First project created (${prog.projectCount})`, href: '/projects' },
    { done: prog.oppCount > 0, label: `First role call drafted (${prog.oppCount})`, href: '/opportunities' },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const pct = Math.round((doneCount / steps.length) * 100);
  const nextStep = steps.find((s) => !s.done);

  return (
    <div className="mf-stack" style={{ gap: '1.5rem', marginBottom: '1.5rem' }}>
      <Reveal delay={0.04}>{searchBar}</Reveal>

      <Reveal delay={0.08}>
        <section className="mf-card mf-stack">
          <div className="mf-row-between" style={{ gap: '0.75rem' }}>
            <div>
              <p className="mf-eyebrow">Your next step</p>
              <h2 className="mf-h2" style={{ margin: 0 }}>Account readiness: {doneCount} of {steps.length} complete</h2>
            </div>
            <div className="mf-row">
              <Link href="/settings/notifications" className="mf-btn mf-btn-secondary mf-btn-sm">
                <Bell size={14} /> {prog.unreadAlerts > 0 ? `${prog.unreadAlerts} unread` : 'Alerts'}
              </Link>
              {prog.handle && (
                <Link href={`/u/${encodeURIComponent(prog.handle)}`} className="mf-btn mf-btn-secondary mf-btn-sm">
                  @{prog.handle}
                </Link>
              )}
              <Badge tone={doneCount === steps.length ? 'success' : 'info'}>{pct}%</Badge>
            </div>
          </div>

          <div
            className="mf-progress-track"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Onboarding completion ${pct}%`}
          >
            <div className="mf-progress-fill" style={{ width: `${pct}%` }} />
          </div>

          <div className="mf-row-between">
            {nextStep ? (
              <Link href={nextStep.href} className="mf-btn mf-btn-primary mf-btn-sm">
                Continue: {nextStep.label} <ArrowRight size={14} />
              </Link>
            ) : (
              <Link href="/search" className="mf-btn mf-btn-primary mf-btn-sm">
                Explore role calls &amp; crew <ArrowRight size={14} />
              </Link>
            )}
            <Link href="/reviews" className="mf-btn mf-btn-ghost mf-btn-sm">Reviewer queue</Link>
          </div>

          <Disclosure summary={`View all ${steps.length} setup milestones`}>
            <div className="mf-grid-2">
              {steps.map((s) => (
                <Link
                  key={s.label}
                  href={s.href}
                  className="mf-card-subtle mf-row-between"
                  style={{ textDecoration: 'none', color: 'inherit', padding: '0.65rem 0.9rem' }}
                >
                  <span className="mf-row" style={{ gap: '0.5rem' }}>
                    {s.done ? <CheckCircle2 size={16} color="#0a6c52" /> : <Circle size={16} color="#8a8c92" />}
                    <span style={{ fontWeight: s.done ? 500 : 600, fontSize: '0.88rem' }}>{s.label}</span>
                  </span>
                  {!s.done && <ArrowRight size={14} color="#0a6c52" />}
                </Link>
              ))}
            </div>
          </Disclosure>
        </section>
      </Reveal>

      <div className="mf-grid-2" style={{ alignItems: 'start', gap: '1.35rem' }}>
        <Reveal delay={0.12}>
          <section className="mf-card mf-stack" aria-label="Live role calls feed">
            <div className="mf-row-between">
              <h2 className="mf-h2" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                <Briefcase size={18} color="#0a6c52" /> Live role calls
              </h2>
              <Link href="/search" className="mf-btn mf-btn-ghost mf-btn-sm">See all →</Link>
            </div>
            {feedQuery.isLoading ? (
              <div className="mf-muted">Loading public role calls…</div>
            ) : feedItems.length === 0 ? (
              <div className="mf-card-subtle mf-muted">
                No verified role calls published yet. Once an independent reviewer approves a project in <code>/reviews</code> and the owner publishes a role call, it appears here for every account.
              </div>
            ) : (
              <div className="mf-stack-sm">
                {feedItems.map((item) => (
                  <InteractiveCard key={item.id}>
                    <Link
                      href={`/opportunities/${encodeURIComponent(item.id)}`}
                      className="mf-card-subtle mf-stack-sm"
                      style={{ display: 'flex', textDecoration: 'none', color: 'inherit', gap: '0.28rem' }}
                    >
                      <div className="mf-row-between">
                        <strong>{item.title}</strong>
                        <Badge tone={item.payStatus === 'PAID' ? 'success' : 'warning'}>{item.payStatus}</Badge>
                      </div>
                      <div className="mf-hint">{item.projectTitle} · {item.craftLabel} · {item.region}</div>
                      <div className="mf-row-between" style={{ marginTop: '0.2rem' }}>
                        <span style={{ fontWeight: 600, fontSize: '0.86rem', fontVariantNumeric: 'tabular-nums' }}>{formatPay(item)}</span>
                        <span className="mf-hint" style={{ color: '#0a6c52', fontWeight: 600 }}>Apply →</span>
                      </div>
                    </Link>
                  </InteractiveCard>
                ))}
              </div>
            )}
          </section>
        </Reveal>

        <Reveal delay={0.16}>
          <section className="mf-card mf-stack" aria-label="Community creators feed">
            <div className="mf-row-between">
              <h2 className="mf-h2" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                <Users size={18} color="#0a6c52" /> Community creators
              </h2>
              <Link href="/search?tab=creators" className="mf-btn mf-btn-ghost mf-btn-sm">Directory →</Link>
            </div>
            {feedQuery.isLoading ? (
              <div className="mf-muted">Loading public creators…</div>
            ) : feedProfiles.length === 0 ? (
              <div className="mf-card-subtle mf-muted">No public creator profiles yet. Verified profiles with handles appear here for discovery across accounts.</div>
            ) : (
              <div className="mf-stack-sm">
                {feedProfiles.map((p) => (
                  <InteractiveCard key={p.accountId}>
                    <Link
                      href={`/u/${encodeURIComponent(p.handle)}`}
                      className="mf-card-subtle mf-stack-sm"
                      style={{ display: 'flex', textDecoration: 'none', color: 'inherit', gap: '0.22rem' }}
                    >
                      <div className="mf-row-between">
                        <strong>{p.stageName} {p.accountId === account.accountId ? '(You)' : ''}</strong>
                        <Badge tone="info">{p.craftLabel ?? p.craftId}</Badge>
                      </div>
                      <div className="mf-hint">@{p.handle}{p.region ? ` · ${p.region}` : ''} · {p.clearedPortfolioCount} cleared items</div>
                      {p.bio && <div className="mf-muted" style={{ fontSize: '0.86rem' }}>{p.bio}</div>}
                    </Link>
                  </InteractiveCard>
                ))}
              </div>
            )}
          </section>
        </Reveal>
      </div>
    </div>
  );
}
