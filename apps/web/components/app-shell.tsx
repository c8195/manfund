'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Bell, Clapperboard, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';
import { getStageStepMeta, resolveRouteRedirect } from '../lib/onboarding-machine';
import { Badge } from './ui';

function RouteGuardSync() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { stage } = useAuth();
  const search = searchParams.toString();
  const redirectTarget = resolveRouteRedirect(stage, pathname, search ? `?${search}` : '');

  useEffect(() => {
    if (redirectTarget) {
      router.replace(redirectTarget);
    }
  }, [redirectTarget, router]);

  return null;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { locale, setLocale, t } = useI18n();
  const { account, oidcUser, stage, handle, signOut, signOutOidc } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isReady = stage === 'READY';
  const stepMeta = getStageStepMeta(stage);
  const baseRedirect = resolveRouteRedirect(stage, pathname, '');
  // Only hide page children when redirecting to a DIFFERENT route pathname
  // (never block /signup just because ?step= is syncing via router.replace).
  const isCrossRouteRedirect =
    baseRedirect !== null && baseRedirect.split('?')[0] !== pathname;

  // Progressive navigation: only show workspace links once the full onboarding state machine reaches READY.
  const navItems = isReady
    ? [
        { href: '/', label: t('navHome') },
        { href: '/search', label: t('navSearch') },
        { href: '/projects', label: t('navProjects') },
        { href: '/opportunities', label: t('navOpportunities') },
        { href: '/applications', label: t('navApplications') },
        { href: '/assessments', label: t('navAssessments') },
        { href: '/vault', label: t('navVault') },
        { href: '/portfolio', label: t('navPortfolio') },
        { href: '/profile/edit', label: t('navProfile') },
        { href: '/settings/security', label: t('navSecurity') },
      ]
    : [];

  async function handleSignOut() {
    if (!(await signOut())) return;
    setDrawerOpen(false);
    // AuthProvider owns the hard navigation, including provider logout for SSO.
  }

  return (
    <div className="mf-shell" lang={locale}>
      <a href="#main-content" className="mf-skip-link">{t('skipToContent')}</a>
      <div className="mf-ribbon">{t('sandboxBanner')}</div>
      <header className="mf-header">
        <div className="mf-header-inner">
          <Link href="/" className="mf-brand">
            <span className="mf-brand-mark" aria-hidden="true">
              <Clapperboard size={17} />
            </span>
            <span>{t('brand')}</span>
          </Link>

          {isReady ? (
            <nav className="mf-nav" aria-label="Primary navigation">
              {navItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="mf-nav-link"
                  aria-current={pathname === item.href ? 'page' : undefined}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          ) : stepMeta ? (
            <span className="mf-step-pill mf-hide-sm" role="status">
              Step {stepMeta.stepNumber} of {stepMeta.totalSteps} · {stepMeta.label}
            </span>
          ) : null}

          <div className="mf-header-actions">
            <label htmlFor="mf-lang" className="mf-hint" style={{ position: 'absolute', left: -9999 }}>
              {t('langLabel')}
            </label>
            <select
              id="mf-lang"
              aria-label={t('langLabel')}
              className="mf-lang-select"
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
            >
              <option value="en">EN</option>
              <option value="te">తెలుగు</option>
              <option value="hi">हिन्दी</option>
            </select>

            {account ? (
              <>
                {isReady && (
                  <Link
                    href="/settings/notifications"
                    className="mf-btn mf-btn-outline-light mf-btn-sm mf-hide-sm"
                    aria-label={t('navAlerts')}
                    title={t('navAlerts')}
                  >
                    <Bell size={15} />
                  </Link>
                )}
                {isReady && handle && (
                  <Link href={`/u/${encodeURIComponent(handle)}`} className="mf-hide-sm" style={{ textDecoration: 'none' }}>
                    <Badge tone="success">
                      <ShieldCheck size={12} />
                      @{handle}
                    </Badge>
                  </Link>
                )}
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="mf-btn mf-btn-outline-light mf-btn-sm mf-hide-sm"
                  aria-label={t('navSignOut')}
                >
                  <LogOut size={15} />
                  <span>{t('navSignOut')}</span>
                </button>
              </>
            ) : oidcUser ? (
              <>
                <span className="mf-hide-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Badge tone="success">
                    <ShieldCheck size={12} />
                    {oidcUser.name}
                  </Badge>
                </span>
                <button
                  type="button"
                  onClick={() => void signOutOidc()}
                  className="mf-btn mf-btn-outline-light mf-btn-sm mf-hide-sm"
                  aria-label={t('navSignOut')}
                >
                  <LogOut size={15} />
                  <span>{t('navSignOut')}</span>
                </button>
              </>
            ) : (
              <>
                <Link href="/login" className="mf-btn mf-btn-outline-light mf-btn-sm mf-hide-sm">
                  {t('navSignIn')}
                </Link>
                <Link href="/signup" className="mf-btn mf-btn-inverse mf-btn-sm mf-hide-sm">
                  {t('navSignUp')}
                </Link>
              </>
            )}

            <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
              <DialogPrimitive.Trigger asChild>
                <button
                  type="button"
                  className="mf-btn mf-btn-outline-light mf-btn-sm mf-mobile-toggle"
                  aria-label="Open menu"
                >
                  <Menu size={18} />
                </button>
              </DialogPrimitive.Trigger>
              <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="mf-dialog-overlay" />
                <DialogPrimitive.Content className="mf-drawer-content">
                  <div className="mf-row-between" style={{ marginBottom: '0.75rem' }}>
                    <DialogPrimitive.Title style={{ margin: 0, fontWeight: 800, letterSpacing: '0.08em' }}>
                      {t('brand')}
                    </DialogPrimitive.Title>
                    <DialogPrimitive.Close asChild>
                      <button type="button" className="mf-btn mf-btn-outline-light mf-btn-sm" aria-label="Close menu">
                        <X size={18} />
                      </button>
                    </DialogPrimitive.Close>
                  </div>
                  <nav aria-label="Mobile navigation" className="mf-stack-sm">
                    {navItems.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="mf-nav-link"
                        aria-current={pathname === item.href ? 'page' : undefined}
                        onClick={() => setDrawerOpen(false)}
                      >
                        {item.label}
                      </Link>
                    ))}
                    {isReady && (
                      <Link
                        href="/settings/notifications"
                        className="mf-nav-link"
                        aria-current={pathname === '/settings/notifications' ? 'page' : undefined}
                        onClick={() => setDrawerOpen(false)}
                      >
                        {t('navAlerts')}
                      </Link>
                    )}
                    {stepMeta && (
                      <div className="mf-step-pill" style={{ justifyContent: 'center', marginBottom: '0.25rem' }}>
                        Step {stepMeta.stepNumber} of {stepMeta.totalSteps} · {stepMeta.label}
                      </div>
                    )}
                    {account || oidcUser ? (
                      <button
                        type="button"
                        onClick={handleSignOut}
                        className="mf-btn mf-btn-outline-light mf-btn-sm"
                        style={{ marginTop: '0.5rem' }}
                      >
                        <LogOut size={15} />
                        <span>{t('navSignOut')}</span>
                      </button>
                    ) : (
                      <div className="mf-stack-sm" style={{ marginTop: '0.5rem' }}>
                        <Link href="/login" className="mf-btn mf-btn-outline-light mf-btn-sm" onClick={() => setDrawerOpen(false)}>
                          {t('navSignIn')}
                        </Link>
                        <Link href="/signup" className="mf-btn mf-btn-inverse mf-btn-sm" onClick={() => setDrawerOpen(false)}>
                          {t('navSignUp')}
                        </Link>
                      </div>
                    )}
                  </nav>
                </DialogPrimitive.Content>
              </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
          </div>
        </div>
      </header>

      <Suspense fallback={null}>
        <RouteGuardSync />
      </Suspense>

      <main id="main-content" className="mf-main">
        {isCrossRouteRedirect ? (
          <div className="mf-card" style={{ maxWidth: 460, margin: '2rem auto', textAlign: 'center' }}>
            Redirecting to your current step…
          </div>
        ) : (
          children
        )}
      </main>

      <footer className="mf-footer">
        <div className="mf-footer-inner">
          <div>MAN-FUND Pilot · Local synthetic sandbox · Fictional data only</div>
          <div className="mf-footer-links">
            <Link href="/help">{t('navHelp')}</Link>
            <Link href="/safety">{t('navSafety')}</Link>
            {isReady && <Link href="/settings/notifications">{t('navAlerts')}</Link>}
            {isReady && <Link href="/settings/security">{t('navSecurity')}</Link>}
            <Link href="/studio">{t('navStudio')}</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
