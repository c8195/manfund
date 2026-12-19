import { ArrowRight, Code2, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import StudioClient from './studio-client';

export const dynamic = 'force-dynamic';

export default function StudioPage() {
  const routes = [
    { href: '/signup', label: 'Signup & Contact Verification' },
    { href: '/login', label: 'Sign In & Device Rotation' },
    { href: '/onboarding', label: 'Guided Onboarding Wizard' },
    { href: '/profile/edit', label: 'Creator Profile Workspace' },
    { href: '/portfolio', label: 'Portfolio Quarantine (Uppy)' },
    { href: '/settings/security', label: 'Security & Safety Blocks' },
    { href: '/help', label: 'Contextual Help' },
    { href: '/safety', label: 'Safety Reporting' },
  ];

  return (
    <div className="mf-stack">
      <div className="mf-card mf-stack">
        <div className="mf-row-between">
          <div>
            <p className="mf-eyebrow"><Code2 size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />Developer Walkthrough Hub</p>
            <h1 className="mf-h1">Explore the real multi-page product</h1>
            <p className="mf-lead">The original single-page sandbox remains below for quick API inspection, alongside the full multi-page creator experience above.</p>
          </div>
          <a href="/api/proxy/auth/openapi.json" target="_blank" rel="noreferrer" className="mf-btn mf-btn-secondary mf-btn-sm">
            Auth OpenAPI <ExternalLink size={14} />
          </a>
        </div>
        <div className="mf-row">
          {routes.map((r) => (
            <Link key={r.href} href={r.href} className="mf-chip" style={{ textDecoration: 'none' }}>
              {r.label} <ArrowRight size={12} />
            </Link>
          ))}
        </div>
      </div>
      <StudioClient />
    </div>
  );
}
