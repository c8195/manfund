'use client';

import { ArrowRight, CheckCircle2, Clapperboard, Lock, Search, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useAuth } from '../lib/auth-context';
import { HomeDashboard } from './home-dashboard';
import { Reveal } from './motion-primitives';
import { SocialAuthButtons } from './social-auth';

interface HomeEntryProps {
  ready: boolean;
  locale: 'en' | 'te' | 'hi';
  eyebrow: string;
  heroTitle: string;
  heroLead: string;
  statusLabel: string;
  statusText: string;
  ctaStart: string;
  ctaSignIn: string;
}

export function HomeEntry({
  ready,
  locale,
  eyebrow,
  heroTitle,
  heroLead,
  statusLabel,
  statusText,
  ctaStart,
  ctaSignIn,
}: HomeEntryProps) {
  const { stage } = useAuth();

  if (stage === 'READY') {
    return (
      <div lang={locale}>
        <Reveal>
          <section className="mf-hero" style={{ padding: '2rem 2.25rem' }}>
            <div className="mf-row-between" style={{ marginBottom: '0.6rem' }}>
              <span className="mf-eyebrow" style={{ margin: 0 }}>
                <Clapperboard size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                {eyebrow}
              </span>
              <span data-ready={ready} className="mf-status-pill">
                <span className="mf-status-dot" data-ready={ready} aria-hidden="true" />
                <span>{statusLabel}: {statusText}</span>
              </span>
            </div>
            <h1 style={{ fontSize: 'clamp(1.75rem, 3.2vw, 2.35rem)', margin: '0 0 0.45rem' }}>
              Studio workspace
            </h1>
            <p className="mf-lead">One calm place for verified film projects, open role calls, interviews, and your private portfolio.</p>
            <div className="mf-row" style={{ marginTop: '1.25rem' }}>
              <Link href="/search" className="mf-btn mf-btn-inverse mf-btn-sm">
                <Search size={14} /> Explore
              </Link>
              <Link href="/projects" className="mf-btn mf-btn-primary mf-btn-sm">
                New project
              </Link>
              <Link href="/applications" className="mf-btn mf-btn-secondary mf-btn-sm">
                Applications
              </Link>
            </div>
          </section>
        </Reveal>

        <HomeDashboard />

        <nav aria-label="Language" className="mf-row" style={{ marginTop: '1.75rem', justifyContent: 'center' }}>
          <a href="?lang=en" className="mf-chip">English</a>
          <a href="?lang=te" className="mf-chip">తెలుగు</a>
          <a href="?lang=hi" className="mf-chip">हिन्दी</a>
        </nav>
      </div>
    );
  }

  return (
    <div lang={locale}>
      <Reveal>
        <section className="mf-hero">
          <div className="mf-auth-split">
            <div>
              <div className="mf-row" style={{ marginBottom: '0.9rem' }}>
                <span className="mf-eyebrow" style={{ margin: 0 }}>
                  <Clapperboard size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  {eyebrow}
                </span>
                <span data-ready={ready} className="mf-status-pill">
                  <span className="mf-status-dot" data-ready={ready} aria-hidden="true" />
                  <span>{statusLabel}: {statusText}</span>
                </span>
              </div>

              <h1>{heroTitle}</h1>
              <p className="mf-lead">{heroLead}</p>

              <ul className="mf-auth-points">
                <li><CheckCircle2 size={17} color="#0a6c52" /> Guided verification: email, mobile OTP, and 18+ consent</li>
                <li><ShieldCheck size={17} color="#0a6c52" /> 11 film departments and 55 localized crafts in English, Telugu &amp; Hindi</li>
                <li><Lock size={17} color="#0a6c52" /> Private details stay locked behind strict row-level security</li>
              </ul>
            </div>

            <Reveal delay={0.08}>
              <div className="mf-auth-card mf-stack">
                <div>
                  <h2 className="mf-h2" style={{ margin: 0 }}>Get started</h2>
                  <p className="mf-muted" style={{ margin: '0.25rem 0 0' }}>
                    Sign in or create an account to begin step-by-step setup.
                  </p>
                </div>

                <SocialAuthButtons mode="signin" />

                <div style={{ borderTop: '1px solid var(--mf-border)', paddingTop: '1rem' }} className="mf-stack-sm">
                  <Link href="/signup" className="mf-btn mf-btn-primary" style={{ width: '100%' }}>
                    {ctaStart}
                    <ArrowRight size={16} />
                  </Link>
                  <Link href="/login" className="mf-btn mf-btn-secondary" style={{ width: '100%' }}>
                    {ctaSignIn}
                  </Link>
                </div>
              </div>
            </Reveal>
          </div>
        </section>
      </Reveal>

      <nav aria-label="Language" className="mf-row" style={{ marginTop: '1.25rem', justifyContent: 'center' }}>
        <a href="?lang=en" className="mf-chip">English</a>
        <a href="?lang=te" className="mf-chip">తెలుగు</a>
        <a href="?lang=hi" className="mf-chip">हिन्दी</a>
      </nav>
    </div>
  );
}
