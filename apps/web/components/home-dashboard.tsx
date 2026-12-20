'use client';

import { ArrowRight, CheckCircle2, Circle, Search, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { Badge } from './ui';

interface ProgressState {
  hasHandle: boolean;
  handle: string | null;
  hasProfile: boolean;
  portfolioCount: number;
  projectCount: number;
  oppCount: number;
}

export function HomeDashboard() {
  const { account, loading } = useAuth();
  const router = useRouter();
  const [quickQuery, setQuickQuery] = useState('');
  const [prog, setProg] = useState<ProgressState>({
    hasHandle: false, handle: null, hasProfile: false, portfolioCount: 0, projectCount: 0, oppCount: 0,
  });

  useEffect(() => {
    if (!account || account.status !== 'CONTACTS_VERIFIED' || !account.ageEligible) return;
    let active = true;
    void Promise.all([
      apiFetch<{ handle?: string | null; portfolio?: unknown[] }>('profile/me'),
      apiFetch<{ projects?: unknown[] }>('opportunities/projects'),
      apiFetch<{ opportunities?: unknown[] }>('opportunities/list'),
    ]).then(([me, pr, op]) => {
      if (!active) return;
      setProg({
        hasHandle: Boolean(me.ok && me.data.handle),
        handle: me.ok ? (me.data.handle ?? null) : null,
        hasProfile: me.ok,
        portfolioCount: me.ok ? (me.data.portfolio?.length ?? 0) : 0,
        projectCount: pr.ok ? (pr.data.projects?.length ?? 0) : 0,
        oppCount: op.ok ? (op.data.opportunities?.length ?? 0) : 0,
      });
    });
    return () => { active = false; };
  }, [account]);

  function onQuickSearch(e: React.FormEvent) {
    e.preventDefault();
    const qs = quickQuery.trim() ? `?q=${encodeURIComponent(quickQuery.trim())}` : '';
    router.push(`/search${qs}`);
  }

  const searchBar = (
    <form className="mf-card" onSubmit={onQuickSearch} style={{ marginBottom: '1.25rem' }}>
      <div className="mf-row">
        <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
          <Search size={16} style={{ position: 'absolute', left: 11, top: 12, color: '#5a6d69' }} />
          <input
            aria-label="Search role calls and film crew"
            className="mf-input"
            style={{ paddingLeft: 36 }}
            placeholder="Search published role calls or film crew (try: DP, editor, Telugu, Hyderabad)…"
            value={quickQuery}
            onChange={e => setQuickQuery(e.target.value)}
          />
        </div>
        <button type="submit" className="mf-btn mf-btn-primary">Search platform</button>
      </div>
    </form>
  );

  if (loading || !account) return searchBar;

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
  const doneCount = steps.filter(s => s.done).length;
  const pct = Math.round((doneCount / steps.length) * 100);
  const nextStep = steps.find(s => !s.done);

  return (
    <div className="mf-stack" style={{ marginBottom: '1.5rem' }}>
      {searchBar}
      <section className="mf-card mf-stack">
        <div className="mf-row-between">
          <div>
            <p className="mf-eyebrow">Your Guided Workspace</p>
            <h2 className="mf-h2" style={{ margin: 0 }}>Account readiness: {doneCount} of {steps.length} complete</h2>
          </div>
          <div className="mf-row">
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
          {steps.map(s => (
            <Link
              key={s.label}
              href={s.href}
              className="mf-card-subtle mf-row-between"
              style={{ textDecoration: 'none', color: 'inherit', padding: '0.65rem 0.85rem' }}
            >
              <span className="mf-row" style={{ gap: '0.5rem' }}>
                {s.done ? <CheckCircle2 size={17} color="#0f6b53" /> : <Circle size={17} color="#8a9690" />}
                <span style={{ fontWeight: s.done ? 500 : 600 }}>{s.label}</span>
              </span>
              {!s.done && <ArrowRight size={14} color="#0f6b53" />}
            </Link>
          ))}
        </div>

        <div className="mf-row-between">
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
            <Link href="/assessments" className="mf-btn mf-btn-ghost mf-btn-sm">
              <ShieldCheck size={14} /> Assessments
            </Link>
            <Link href="/portfolio" className="mf-btn mf-btn-ghost mf-btn-sm">
              Portfolio
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
