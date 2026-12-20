'use client';

import { ArrowRight, CheckCircle2, Clapperboard, Lock, Search, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useAuth } from '../lib/auth-context';
import { HomeDashboard } from './home-dashboard';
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
        <section className="mf-hero" style={{ padding: '1.75rem 2rem' }}>
          <div className="mf-row-between">
            <span className="mf-eyebrow" style={{ color: '#9ee6cf' }}>
              <Clapperboard size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              {eyebrow}
            </span>
            <span
              data-ready={ready}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                background: 'rgba(255,255,255,0.12)',
                padding: '0.3rem 0.7rem',
                borderRadius: 999,
                fontSize: '0.82rem',
                fontWeight: 600,
              }}
            >
              <span className="mf-status-dot" data-ready={ready} aria-hidden="true" />
              <span>{statusLabel}: {statusText}</span>
            </span>
          </div>
          <h1 style={{ fontSize: 'clamp(1.6rem, 3vw, 2.2rem)', marginBottom: '0.35rem' }}>Welcome to your studio workspace</h1>
          <p className="mf-lead">Manage projects, publish moderated role calls, discover film crew, and control what stays private.</p>
          <div className="mf-row" style={{ marginTop: '1.1rem' }}>
            <Link href="/search" className="mf-btn mf-btn-inverse mf-btn-sm">
              <Search size={15} /> Search platform
            </Link>
            <Link href="/projects" className="mf-btn mf-btn-outline-light mf-btn-sm">
              Create project
            </Link>
            <Link href="/opportunities" className="mf-btn mf-btn-outline-light mf-btn-sm">
              Role calls
            </Link>
          </div>
        </section>

        <HomeDashboard />

        <nav aria-label="Language" className="mf-row" style={{ marginTop: '1.5rem', justifyContent: 'center' }}>
          <a href="?lang=en" className="mf-chip">English</a>
          <a href="?lang=te" className="mf-chip">తెలుగు</a>
          <a href="?lang=hi" className="mf-chip">हिन्दी</a>
        </nav>
      </div>
    );
  }

  return (
    <div lang={locale}>
      <section className="mf-hero">
        <div className="mf-auth-split">
          <div>
            <div className="mf-row" style={{ marginBottom: '0.85rem' }}>
              <span className="mf-eyebrow" style={{ color: '#9ee6cf', margin: 0 }}>
                <Clapperboard size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                {eyebrow}
              </span>
              <span
                data-ready={ready}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  background: 'rgba(255,255,255,0.12)',
                  padding: '0.24rem 0.65rem',
                  borderRadius: 999,
                  fontSize: '0.78rem',
                  fontWeight: 600,
                }}
              >
                <span className="mf-status-dot" data-ready={ready} aria-hidden="true" />
                <span>{statusLabel}: {statusText}</span>
              </span>
            </div>

            <h1>{heroTitle}</h1>
            <p className="mf-lead">{heroLead}</p>

            <ul className="mf-auth-points">
              <li><CheckCircle2 size={17} color="#7fe0be" /> Step-by-step account verification: email, phone OTP, and 18+ consent</li>
              <li><ShieldCheck size={17} color="#7fe0be" /> 11 film departments and 55 localized crafts across Telugu, Hindi &amp; English</li>
              <li><Lock size={17} color="#7fe0be" /> Private details, portfolios, and role calls unlock only after verification</li>
            </ul>
          </div>

          <div className="mf-auth-card mf-stack">
            <div>
              <h2 className="mf-h2" style={{ margin: 0 }}>Get started</h2>
              <p className="mf-muted" style={{ margin: '0.25rem 0 0' }}>
                Sign in or create an account to begin step-by-step setup.
              </p>
            </div>

            <SocialAuthButtons mode="signin" />

            <div style={{ borderTop: '1px solid #e6eae4', paddingTop: '0.9rem' }} className="mf-stack-sm">
              <Link href="/signup" className="mf-btn mf-btn-primary" style={{ width: '100%' }}>
                {ctaStart}
                <ArrowRight size={16} />
              </Link>
              <Link href="/login" className="mf-btn mf-btn-secondary" style={{ width: '100%' }}>
                {ctaSignIn}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <nav aria-label="Language" className="mf-row" style={{ marginTop: '1.25rem', justifyContent: 'center' }}>
        <a href="?lang=en" className="mf-chip">English</a>
        <a href="?lang=te" className="mf-chip">తెలుగు</a>
        <a href="?lang=hi" className="mf-chip">हिन्दी</a>
      </nav>
    </div>
  );
}
