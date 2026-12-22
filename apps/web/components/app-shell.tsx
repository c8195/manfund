'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Bell, Clapperboard, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';
import { getStageStepMeta, resolveRouteRedirect } from '../lib/onboarding-machine';
import { ActivePill, MotionRoot, PageTransition } from './motion-primitives';
import { Alert, Badge } from './ui';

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
  const { account, oidcUser, stage, handle, signOut, signOutOidc, authUnavailable, refresh } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isReady = stage === 'READY';
  const stepMeta = getStageStepMeta(stage);
  const baseRedirect = resolveRouteRedirect(stage, pathname, '');
  const isCrossRouteRedirect =
    baseRedirect !== null && baseRedirect.split('?')[0] !== pathname;

  // Apple-calm primary segmented bar (6 focused items max — never 10 cramped links!).
  const navItems = isReady
    ? [
        { href: '/', label: t('navHome'), active: pathname === '/' },
        { href: '/search', label: t('navSearch'), active: pathname.startsWith('/search') },
        { href: '/projects', label: t('navProjects'), active: pathname.startsWith('/projects') || pathname.startsWith('/vault') },
        { href: '/opportunities', label: t('navOpportunities'), active: pathname.startsWith('/opportunities') || pathname.startsWith('/assessments') },
        { href: '/applications', label: t('navApplications'), active: pathname.startsWith('/applications') || pathname.startsWith('/offers') || pathname.startsWith('/engagements') },
        { href: '/portfolio', label: t('navPortfolio'), active: pathname.startsWith('/portfolio') || pathname.startsWith('/profile') || pathname.startsWith('/settings') },
        { href: '/marketplace', label: 'Explore', active: pathname.startsWith('/marketplace') || pathname.startsWith('/community') || pathname.startsWith('/events') || pathname.startsWith('/credits') || pathname.startsWith('/prodops') },
      ]
    : [];

  const inProduction = isReady && (
    pathname.startsWith('/projects') ||
    pathname.startsWith('/opportunities') ||
    pathname.startsWith('/applications') ||
    pathname.startsWith('/offers') ||
    pathname.startsWith('/engagements') ||
    pathname.startsWith('/assessments') ||
    pathname.startsWith('/vault') ||
    pathname.startsWith('/prodops') ||
    pathname.startsWith('/reviews')
  );

  const inExplore = (
    pathname.startsWith('/marketplace') ||
    pathname.startsWith('/community') ||
    pathname.startsWith('/events') ||
    pathname.startsWith('/credits') ||
    pathname.startsWith('/prodops')
  );

  const inAccount = isReady && (
    pathname.startsWith('/portfolio') ||
    pathname.startsWith('/profile') ||
    pathname.startsWith('/settings') ||
    pathname.startsWith('/help') ||
    pathname.startsWith('/safety')
  );

  const mobileSections = isReady
    ? [
        {
          title: 'Discover',
          links: [
            { href: '/', label: t('navHome') },
            { href: '/search', label: t('navSearch') },
          ],
        },
        {
          title: 'Production workflow',
          links: [
            { href: '/projects', label: t('navProjects') },
            { href: '/opportunities', label: t('navOpportunities') },
            { href: '/applications', label: t('navApplications') },
            { href: '/engagements', label: 'Offers & Onboarding' },
            { href: '/assessments', label: t('navAssessments') },
            { href: '/vault', label: t('navVault') },
            { href: '/reviews', label: 'Review workspace' },
          ],
        },
        {
          title: 'Account & privacy',
          links: [
            { href: '/portfolio', label: t('navPortfolio') },
            { href: '/credits', label: 'Credits & Orgs' },
            { href: '/marketplace', label: 'Marketplace' },
            { href: '/prodops', label: 'Vault Ops' },
            { href: '/community', label: 'Community' },
            { href: '/events', label: 'Free Events' },
            { href: '/profile/edit', label: t('navProfile') },
            { href: '/settings/notifications', label: t('navAlerts') },
            { href: '/settings/security', label: t('navSecurity') },
          ],
        },
      ]
    : [];

  async function handleSignOut() {
    if (!(await signOut())) return;
    setDrawerOpen(false);
  }

  return (
    <MotionRoot>
      <div className="mf-shell" lang={locale}>
        <a href="#main-content" className="mf-skip-link">{t('skipToContent')}</a>
        <div className="mf-ribbon">{t('sandboxBanner')}</div>
        <header className="mf-header">
          <div className="mf-header-inner">
            <Link href="/" className="mf-brand">
              <span className="mf-brand-mark" aria-hidden="true">
                <Clapperboard size={16} />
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
                    aria-current={item.active ? 'page' : undefined}
                  >
                    {item.active && <ActivePill layoutId="mf-nav-pill" />}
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
                      className="mf-icon-btn mf-hide-sm"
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
                    className="mf-btn mf-btn-secondary mf-btn-sm mf-hide-sm"
                    aria-label={t('navSignOut')}
                  >
                    <LogOut size={14} />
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
                    className="mf-btn mf-btn-secondary mf-btn-sm mf-hide-sm"
                    aria-label={t('navSignOut')}
                  >
                    <LogOut size={14} />
                    <span>{t('navSignOut')}</span>
                  </button>
                </>
              ) : (
                <>
                  <Link href="/login" className="mf-btn mf-btn-ghost mf-btn-sm mf-hide-sm">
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
                    className="mf-icon-btn mf-mobile-toggle"
                    aria-label="Open menu"
                  >
                    <Menu size={17} />
                  </button>
                </DialogPrimitive.Trigger>
                <DialogPrimitive.Portal>
                  <DialogPrimitive.Overlay className="mf-dialog-overlay" />
                  <DialogPrimitive.Content className="mf-drawer-content">
                    <div className="mf-row-between" style={{ marginBottom: '0.75rem' }}>
                      <DialogPrimitive.Title style={{ margin: 0, fontWeight: 700, letterSpacing: '-0.02em', fontSize: '1rem' }}>
                        {t('brand')}
                      </DialogPrimitive.Title>
                      <DialogPrimitive.Close asChild>
                        <button type="button" className="mf-icon-btn" aria-label="Close menu">
                          <X size={16} />
                        </button>
                      </DialogPrimitive.Close>
                    </div>
                    <nav aria-label="Mobile navigation" className="mf-stack" style={{ overflowY: 'auto' }}>
                      {mobileSections.map((sec) => (
                        <div key={sec.title} className="mf-stack-sm">
                          <div className="mf-eyebrow" style={{ margin: '0.2rem 0 0', paddingLeft: '0.6rem' }}>{sec.title}</div>
                          {sec.links.map((item) => (
                            <Link
                              key={item.href}
                              href={item.href}
                              className="mf-subnav-link"
                              style={{ padding: '0.5rem 0.75rem', fontSize: '0.9rem' }}
                              aria-current={pathname === item.href ? 'page' : undefined}
                              onClick={() => setDrawerOpen(false)}
                            >
                              {item.label}
                            </Link>
                          ))}
                        </div>
                      ))}
                      {stepMeta && (
                        <div className="mf-step-pill" style={{ justifyContent: 'center' }}>
                          Step {stepMeta.stepNumber} of {stepMeta.totalSteps} · {stepMeta.label}
                        </div>
                      )}
                      {account || oidcUser ? (
                        <button
                          type="button"
                          onClick={handleSignOut}
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                          style={{ marginTop: '0.5rem' }}
                        >
                          <LogOut size={15} />
                          <span>{t('navSignOut')}</span>
                        </button>
                      ) : (
                        <div className="mf-stack-sm" style={{ marginTop: '0.5rem' }}>
                          <Link href="/login" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setDrawerOpen(false)}>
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

        {/* Contextual progressive sub-navigation (keeps top bar uncluttered!) */}
        {inProduction && (
          <nav className="mf-subnav mf-hide-sm" aria-label="Production workflow steps">
            <div className="mf-subnav-inner">
              <Link href="/projects" className="mf-subnav-link" aria-current={pathname.startsWith('/projects') ? 'page' : undefined}>1. Projects</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/opportunities" className="mf-subnav-link" aria-current={pathname.startsWith('/opportunities') ? 'page' : undefined}>2. Role Calls</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/assessments" className="mf-subnav-link" aria-current={pathname.startsWith('/assessments') ? 'page' : undefined}>3. Assessments</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/applications" className="mf-subnav-link" aria-current={pathname.startsWith('/applications') ? 'page' : undefined}>4. Applications</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/engagements" className="mf-subnav-link" aria-current={pathname.startsWith('/engagements') || pathname.startsWith('/offers') ? 'page' : undefined}>5. Offers</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/vault" className="mf-subnav-link" aria-current={pathname.startsWith('/vault') ? 'page' : undefined}>6. Vault</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/prodops" className="mf-subnav-link" aria-current={pathname.startsWith('/prodops') ? 'page' : undefined}>7. Vault Ops</Link>
              <span style={{ flex: 1 }} />
              <Link href="/reviews" className="mf-subnav-link" aria-current={pathname.startsWith('/reviews') ? 'page' : undefined}>Reviewer queue</Link>
            </div>
          </nav>
        )}

        {inExplore && !inProduction && (
          <nav className="mf-subnav mf-hide-sm" aria-label="Explore post-pilot modules">
            <div className="mf-subnav-inner">
              <Link href="/credits" className="mf-subnav-link" aria-current={pathname.startsWith('/credits') ? 'page' : undefined}>Credits &amp; Orgs</Link>
              <Link href="/marketplace" className="mf-subnav-link" aria-current={pathname.startsWith('/marketplace') ? 'page' : undefined}>Marketplace</Link>
              <Link href="/prodops" className="mf-subnav-link" aria-current={pathname.startsWith('/prodops') ? 'page' : undefined}>Vault Ops</Link>
              <Link href="/community" className="mf-subnav-link" aria-current={pathname.startsWith('/community') ? 'page' : undefined}>Community</Link>
              <Link href="/events" className="mf-subnav-link" aria-current={pathname.startsWith('/events') ? 'page' : undefined}>Free Events</Link>
            </div>
          </nav>
        )}

        {inAccount && (
          <nav className="mf-subnav mf-hide-sm" aria-label="Account and profile navigation">
            <div className="mf-subnav-inner">
              <Link href="/portfolio" className="mf-subnav-link" aria-current={pathname.startsWith('/portfolio') ? 'page' : undefined}>{t('navPortfolio')}</Link>
              <Link href="/profile/edit" className="mf-subnav-link" aria-current={pathname.startsWith('/profile') ? 'page' : undefined}>{t('navProfile')}</Link>
              <Link href="/settings/notifications" className="mf-subnav-link" aria-current={pathname.startsWith('/settings/notifications') ? 'page' : undefined}>{t('navAlerts')}</Link>
              <Link href="/settings/security" className="mf-subnav-link" aria-current={pathname.startsWith('/settings/security') ? 'page' : undefined}>{t('navSecurity')}</Link>
              <span style={{ flex: 1 }} />
              <Link href="/help" className="mf-subnav-link" aria-current={pathname.startsWith('/help') ? 'page' : undefined}>{t('navHelp')}</Link>
              <Link href="/safety" className="mf-subnav-link" aria-current={pathname.startsWith('/safety') ? 'page' : undefined}>{t('navSafety')}</Link>
              <Link href="/transparency" className="mf-subnav-link" aria-current={pathname.startsWith('/transparency') ? 'page' : undefined}>Transparency</Link>
              <Link href="/admin/governance" className="mf-subnav-link" aria-current={pathname.startsWith('/admin/governance') ? 'page' : undefined}>Governance</Link>
              <Link href="/admin/pilot" className="mf-subnav-link" aria-current={pathname.startsWith('/admin/pilot') ? 'page' : undefined}>Pilot</Link>
            </div>
          </nav>
        )}

        <Suspense fallback={null}>
          <RouteGuardSync />
        </Suspense>

        <main id="main-content" className="mf-main">
          {authUnavailable && <Alert tone="warning">Account temporarily unavailable. Your current work is retained. <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => void refresh()}>Retry connection</button></Alert>}
          {isCrossRouteRedirect ? (
            <div className="mf-card" style={{ maxWidth: 420, margin: '3rem auto', textAlign: 'center' }}>
              <p className="mf-muted" style={{ margin: 0 }}>Taking you to your current step…</p>
            </div>
          ) : (
            <PageTransition>{children}</PageTransition>
          )}
        </main>

        <footer className="mf-footer">
          <div className="mf-footer-inner">
            <div>MAN-FUND Pilot · Local synthetic sandbox · Fictional data only</div>
            <div className="mf-footer-links">
              <Link href="/help">{t('navHelp')}</Link>
              <Link href="/safety">{t('navSafety')}</Link>
              <Link href="/transparency">Transparency</Link>
              {isReady && <Link href="/settings/notifications">{t('navAlerts')}</Link>}
              {isReady && <Link href="/settings/security">{t('navSecurity')}</Link>}
              <Link href="/studio">{t('navStudio')}</Link>
            </div>
          </div>
        </footer>
      </div>
    </MotionRoot>
  );
}
