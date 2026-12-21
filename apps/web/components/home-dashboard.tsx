'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Bell,
  Briefcase,
  CheckCircle2,
  Circle,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { Badge } from './ui';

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
    <form className="mf-card" onSubmit={onQuickSearch}>
      <div className="mf-row">
        <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
          <Search size={16} style={{ position: 'absolute', left: 11, top: 12, color: '#5a6d69' }} />
          <input
            aria-label="Search role calls and film crew"
            className="mf-input"
            style={{ paddingLeft: 36 }}
            placeholder="Search published role calls or film crew (try: DP, editor, Telugu, Hyderabad)…"
            value={quickQuery}
            onChange={(e) => setQuickQuery(e.target.value)}
          />
        </div>
        <button type="submit" className="mf-btn mf-btn-primary">Search platform</button>
      </div>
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
    <div className="mf-stack" style={{ marginBottom: '1.5rem' }}>
      {searchBar}

      <section className="mf-card mf-stack">
        <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
          <div>
            <p className="mf-eyebrow">Your Guided Workspace</p>
            <h2 className="mf-h2" style={{ margin: 0 }}>Account readiness: {doneCount} of {steps.length} complete</h2>
          </div>
          <div className="mf-row">
            <Link href="/settings/notifications" className="mf-btn mf-btn-secondary mf-btn-sm">
              <Bell size={14} /> {prog.unreadAlerts > 0 ? `${prog.unreadAlerts} unread` : 'Alerts'}
            </Link>
            {prog.handle && (
              <Link href={`/u/${encodeURIComponent(prog.handle)}`} className="mf-btn mf-btn-secondary mf-btn-sm">
                View /u/{prog.handle}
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

        <div className="mf-grid-2">
          {steps.map((s) => (
            <Link
              key={s.label}
              href={s.href}
              className="mf-card-subtle mf-row-between"
              style={{ textDecoration: 'none', color: 'inherit', padding: '0.6rem 0.85rem' }}
            >
              <span className="mf-row" style={{ gap: '0.5rem' }}>
                {s.done ? <CheckCircle2 size={17} color="#0f6b53" /> : <Circle size={17} color="#8a9690" />}
                <span style={{ fontWeight: s.done ? 500 : 600 }}>{s.label}</span>
              </span>
              {!s.done && <ArrowRight size={14} color="#0f6b53" />}
            </Link>
          ))}
        </div>

        <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          {nextStep ? (
            <Link href={nextStep.href} className="mf-btn mf-btn-primary mf-btn-sm">
              Next: {nextStep.label} <ArrowRight size={14} />
            </Link>
          ) : (
            <Link href="/search" className="mf-btn mf-btn-primary mf-btn-sm">
              Explore role calls &amp; crew <ArrowRight size={14} />
            </Link>
          )}
          <div className="mf-row">
            <Link href="/applications" className="mf-btn mf-btn-ghost mf-btn-sm">Applications</Link>
            <Link href="/assessments" className="mf-btn mf-btn-ghost mf-btn-sm">
              <ShieldCheck size={14} /> Assessments
            </Link>
            <Link href="/portfolio" className="mf-btn mf-btn-ghost mf-btn-sm">Portfolio</Link>
          </div>
        </div>
      </section>

      <div className="mf-grid-2" style={{ alignItems: 'start' }}>
        <section className="mf-card mf-stack-sm" aria-label="Live role calls feed">
          <div className="mf-row-between">
            <h2 className="mf-h2" style={{ margin: 0 }}><Briefcase size={17} style={{ verticalAlign: '-3px' }} /> Live role calls</h2>
            <Link href="/search" className="mf-btn mf-btn-ghost mf-btn-sm">See all</Link>
          </div>
          {feedQuery.isLoading ? (
            <div className="mf-muted">Loading public role calls…</div>
          ) : feedItems.length === 0 ? (
            <div className="mf-card-subtle mf-muted">No verified role calls published yet. Once a reviewer approves a project and a creator publishes a role call, it appears here for every account.</div>
          ) : (
            <div className="mf-stack-sm">
              {feedItems.map((item) => (
                <Link
                  key={item.id}
                  href={`/opportunities/${encodeURIComponent(item.id)}`}
                  className="mf-card-subtle mf-stack-sm"
                  style={{ textDecoration: 'none', color: 'inherit', gap: '0.25rem' }}
                >
                  <div className="mf-row-between">
                    <strong>{item.title}</strong>
                    <Badge tone={item.payStatus === 'PAID' ? 'success' : 'warning'}>{item.payStatus}</Badge>
                  </div>
                  <div className="mf-hint">{item.projectTitle} · {item.craftLabel} · {item.region}</div>
                  <div className="mf-row-between">
                    <span style={{ fontWeight: 600, fontSize: '0.86rem' }}>{formatPay(item)}</span>
                    <span className="mf-hint">View &amp; apply →</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="mf-card mf-stack-sm" aria-label="Community creators feed">
          <div className="mf-row-between">
            <h2 className="mf-h2" style={{ margin: 0 }}><Users size={17} style={{ verticalAlign: '-3px' }} /> Community creators</h2>
            <Link href="/search?tab=creators" className="mf-btn mf-btn-ghost mf-btn-sm">Directory</Link>
          </div>
          {feedQuery.isLoading ? (
            <div className="mf-muted">Loading public creators…</div>
          ) : feedProfiles.length === 0 ? (
            <div className="mf-card-subtle mf-muted">No public creator profiles yet. Verified profiles with handles appear here for discovery across accounts.</div>
          ) : (
            <div className="mf-stack-sm">
              {feedProfiles.map((p) => (
                <Link
                  key={p.accountId}
                  href={`/u/${encodeURIComponent(p.handle)}`}
                  className="mf-card-subtle mf-stack-sm"
                  style={{ textDecoration: 'none', color: 'inherit', gap: '0.2rem' }}
                >
                  <div className="mf-row-between">
                    <strong>{p.stageName} {p.accountId === account.accountId ? '(You)' : ''}</strong>
                    <Badge tone="info">{p.craftLabel ?? p.craftId}</Badge>
                  </div>
                  <div className="mf-hint">@{p.handle}{p.region ? ` · ${p.region}` : ''} · {p.clearedPortfolioCount} cleared items</div>
                  {p.bio && <div className="mf-muted" style={{ fontSize: '0.86rem' }}>{p.bio}</div>}
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
