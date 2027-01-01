'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  Bell,
  Briefcase,
  Clapperboard,
  Command,
  Compass,
  FolderKanban,
  Hash,
  Home,
  Keyboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  PlusSquare,
  Search,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '../lib/auth-context';
import { LOCALE_LABELS, SUPPORTED_LOCALES, useI18n, type Locale } from '../lib/i18n';
import { getStageStepMeta, isProtectedRoutePath, resolveRouteRedirect } from '../lib/onboarding-machine';
import { AccountSwitcher } from './account-switcher';
import { CommandPalette, OPEN_COMMAND_PALETTE_EVENT } from './command-palette';
import { ActivePill, MotionRoot, PageTransition } from './motion-primitives';
import { NotificationPopover } from './notification-popover';
import { OfflineBanner } from './offline-banner';
import { OnboardingTour } from './onboarding-tour';
import { OPEN_SHORTCUTS_EVENT, ShortcutsDialog } from './shortcuts-dialog';
import { ThemeToggle } from './theme-provider';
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
  const {
    account,
    oidcUser,
    stage,
    handle,
    realtimeStatus,
    signOut,
    retrySignOut,
    signOutOidc,
    authUnavailable,
    partialLogout,
    refresh,
  } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [retryingLogout, setRetryingLogout] = useState(false);

  const isReady = stage === 'READY';
  const stepMeta = getStageStepMeta(stage);
  const localizedStepLabel = stepMeta
    ? t(`stepAuthLabel_${stage}`) || stepMeta.label
    : '';
  const baseRedirect = resolveRouteRedirect(stage, pathname, '');
  const isCrossRouteRedirect =
    baseRedirect !== null && baseRedirect.split('?')[0] !== pathname;
  const isWaitingForProtectedIdentity =
    stage === 'CHECKING' && isProtectedRoutePath(pathname);

  const railItems = isReady
    ? [
        { href: '/', label: t('navHome'), Icon: Home, active: pathname === '/' },
        { href: '/discover', label: t('navExplore'), Icon: Compass, active: pathname.startsWith('/discover') || pathname.startsWith('/marketplace') || pathname.startsWith('/events') || pathname.startsWith('/articles') || pathname.startsWith('/spaces') || pathname.startsWith('/podcasts') },
        { href: '/search', label: t('navSearch'), Icon: Search, active: pathname.startsWith('/search') },
        { href: '/community', label: t('navCommunity'), Icon: MessageSquare, active: pathname.startsWith('/community') || pathname.startsWith('/post') || pathname.startsWith('/bookmarks') },
        { href: '/projects', label: t('navProjects'), Icon: FolderKanban, active: pathname.startsWith('/projects') },
        { href: '/opportunities', label: t('navOpportunities'), Icon: Briefcase, active: pathname.startsWith('/opportunities') || pathname.startsWith('/assessments') || pathname.startsWith('/applications') || pathname.startsWith('/offers') || pathname.startsWith('/engagements') },
        { href: '/vault', label: t('navVault'), Icon: Lock, active: pathname.startsWith('/vault') || pathname.startsWith('/prodops') },
        { href: '/channels', label: t('navChannels'), Icon: Hash, active: pathname.startsWith('/channels') || pathname.startsWith('/messages') },
        { href: '/settings/notifications', label: t('navAlerts'), Icon: Bell, active: pathname.startsWith('/settings/notifications') },
        { href: '/portfolio', label: t('navPortfolio'), Icon: User, active: pathname.startsWith('/portfolio') || pathname.startsWith('/profile') || pathname.startsWith('/settings/security') || pathname.startsWith('/moderation') || pathname.startsWith('/admin') },
      ]
    : [];

  const mobileQuickItems = isReady
    ? [
        { href: '/', label: t('navHome'), Icon: Home, active: pathname === '/' },
        { href: '/discover', label: t('navExplore'), Icon: Compass, active: pathname.startsWith('/discover') || pathname.startsWith('/search') || pathname.startsWith('/marketplace') },
        { href: '/community?compose=1', label: 'Post', Icon: PlusSquare, active: pathname.startsWith('/community') || pathname.startsWith('/post') },
        { href: '/settings/notifications', label: t('navAlerts'), Icon: Bell, active: pathname.startsWith('/settings/notifications') },
        { href: '/portfolio', label: t('navProfile'), Icon: User, active: pathname.startsWith('/portfolio') || pathname.startsWith('/profile') },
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
    pathname.startsWith('/discover') ||
    pathname.startsWith('/starter-packs') ||
    pathname.startsWith('/collections') ||
    pathname.startsWith('/community') ||
    pathname.startsWith('/articles') ||
    pathname.startsWith('/media') ||
    pathname.startsWith('/post') ||
    pathname.startsWith('/events') ||
    pathname.startsWith('/credits') ||
    pathname.startsWith('/prodops') ||
    pathname.startsWith('/sandbox') ||
    pathname.startsWith('/spaces') ||
    pathname.startsWith('/podcasts') ||
    pathname.startsWith('/bots') ||
    pathname.startsWith('/oauth') ||
    pathname.startsWith('/orgs') ||
    (isReady && (pathname.startsWith('/channels') || pathname.startsWith('/messages') || pathname.startsWith('/bookmarks')))
  );

  const inAccount = isReady && (
    pathname.startsWith('/portfolio') ||
    pathname.startsWith('/profile') ||
    pathname.startsWith('/settings') ||
    pathname.startsWith('/moderation') ||
    pathname.startsWith('/help') ||
    pathname.startsWith('/safety') ||
    pathname.startsWith('/admin')
  );

  const mobileSections = isReady
    ? [
        {
          title: t('navSectionDiscover'),
          links: [
            { href: '/', label: t('navHome') },
            { href: '/discover', label: t('navDiscover') },
            { href: '/search', label: t('navSearch') },
          ],
        },
        {
          title: t('navSectionWorkflow'),
          links: [
            { href: '/projects', label: t('navProjects') },
            { href: '/opportunities', label: t('navOpportunities') },
            { href: '/applications', label: t('navApplications') },
            { href: '/engagements', label: t('navEngagements') },
            { href: '/assessments', label: t('navAssessments') },
            { href: '/vault', label: t('navVault') },
            { href: '/reviews', label: t('navReviews') },
          ],
        },
        {
          title: t('navSectionAccount'),
          links: [
            { href: '/portfolio', label: t('navPortfolio') },
            { href: '/credits', label: t('navCredits') },
            { href: '/marketplace', label: t('navMarketplace') },
            { href: '/prodops', label: t('navProdOps') },
            { href: '/channels', label: t('navChannels') },
            { href: '/messages', label: t('navMessages') },
            { href: '/community', label: t('navCommunity') },
            { href: '/spaces', label: t('navSpaces') },
            { href: '/articles', label: t('navArticles') },
            { href: '/podcasts', label: t('navPodcasts') },
            { href: '/orgs', label: t('navOrgs') },
            { href: '/bots', label: t('navBots') },
            { href: '/media', label: t('navMedia') },
            { href: '/bookmarks', label: t('navBookmarks') },
            { href: '/events', label: t('navEvents') },
            ...(process.env.NEXT_PUBLIC_ENABLE_SANDBOX !== '0' &&
              !['production', 'staging', 'pilot'].includes(String(process.env.NEXT_PUBLIC_MANFUND_ENV || '').toLowerCase())
              ? [{ href: '/sandbox', label: t('navSandbox') }]
              : []),
            { href: '/profile/edit', label: t('navProfile') },
            { href: '/moderation', label: t('navModeration') },
            { href: '/settings/notifications', label: t('navAlerts') },
            { href: '/settings/security', label: t('navSecurity') },
            { href: '/admin/moderation', label: t('navAdminModeration') },
          ],
        },
      ]
    : [];

  async function handleSignOut() {
    setDrawerOpen(false);
    await signOut();
  }

  async function handleRetrySignOut() {
    setRetryingLogout(true);
    try {
      await retrySignOut();
    } finally {
      setRetryingLogout(false);
    }
  }

  return (
    <MotionRoot>
      <div className="mf-shell" data-rail={isReady ? 'true' : 'false'} lang={locale}>
        <a href="#main-content" className="mf-skip-link">{t('skipToContent')}</a>

        {isReady && (
          <aside className="mf-rail" aria-label={t('primaryNavLabel')}>
            <Link href="/" className="mf-brand mf-rail-brand" aria-label={t('brand')}>
              <span className="mf-brand-mark" aria-hidden="true">
                <Clapperboard size={16} />
              </span>
              <span className="mf-rail-label">
                {t('brand')}{' '}
                <span className="mf-atelier-serif" style={{ fontStyle: 'italic', fontWeight: 400, color: 'var(--mf-ink-muted)', marginLeft: 2 }}>
                  Atelier
                </span>
              </span>
            </Link>

            <Link
              href="/community?compose=1"
              className="mf-btn mf-btn-primary mf-rail-create"
              aria-label="Create post"
              title="Create post"
            >
              <PlusSquare size={17} aria-hidden="true" />
              <span className="mf-rail-label">Create post</span>
            </Link>

            <nav className="mf-rail-nav" aria-label={t('primaryNavLabel')}>
              {railItems.map(({ href, label, Icon, active }) => (
                <Link
                  key={href}
                  href={href}
                  className="mf-rail-link"
                  aria-label={label}
                  title={label}
                  aria-current={active ? 'page' : undefined}
                >
                  {active && <ActivePill layoutId="mf-rail-pill" />}
                  <Icon size={18} aria-hidden="true" />
                  <span className="mf-rail-label">{label}</span>
                </Link>
              ))}
            </nav>

            <div className="mf-rail-footer">
              {handle && (
                <Link
                  href={`/u/${encodeURIComponent(handle)}`}
                  className="mf-rail-link"
                  aria-label={`@${handle}`}
                  title={`@${handle}`}
                >
                  <ShieldCheck size={16} aria-hidden="true" />
                  <span className="mf-rail-label">@{handle}</span>
                </Link>
              )}
              <button
                type="button"
                onClick={handleSignOut}
                className="mf-rail-link mf-rail-btn"
                aria-label={t('navSignOut')}
                title={t('navSignOut')}
              >
                <LogOut size={16} aria-hidden="true" />
                <span className="mf-rail-label">{t('navSignOut')}</span>
              </button>
            </div>
          </aside>
        )}

        <div className="mf-ribbon">{t('sandboxBanner')}</div>
        <header className="mf-header">
          <div className="mf-header-inner">
            <Link href="/" className={`mf-brand ${isReady ? 'mf-hide-desktop' : ''}`}>
              <span className="mf-brand-mark" aria-hidden="true">
                <Clapperboard size={16} />
              </span>
              <span>
                {t('brand')}{' '}
                <span className="mf-atelier-serif" style={{ fontStyle: 'italic', fontWeight: 400, color: 'var(--mf-ink-muted)', marginLeft: 2 }}>
                  Atelier
                </span>
              </span>
            </Link>

            {isReady ? (
              <span
                className="mf-realtime-pill mf-hide-sm"
                data-testid="shell-realtime-status"
                data-status={realtimeStatus}
                role="status"
                aria-live="polite"
              >
                {t('liveSyncLabel')}: {realtimeStatus}
              </span>
            ) : stepMeta ? (
              <span className="mf-step-pill mf-hide-sm" role="status">
                {t('stepOfTotal', { step: stepMeta.stepNumber, total: stepMeta.totalSteps, label: localizedStepLabel })}
              </span>
            ) : null}

            <div className="mf-header-actions">
              <button
                type="button"
                className="mf-icon-btn mf-hide-sm"
                aria-label={t('commandPaletteLabel')}
                title={t('commandPaletteTitle')}
                data-testid="command-palette-trigger"
                onClick={() => window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT))}
              >
                <Command size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="mf-icon-btn mf-hide-sm"
                aria-label={t('shortcutsLabel')}
                title={t('shortcutsTitle')}
                data-testid="shortcuts-trigger"
                onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT))}
              >
                <Keyboard size={15} aria-hidden="true" />
              </button>
              <span className="mf-hide-xs">
                <ThemeToggle compact />
              </span>
              <label htmlFor="mf-lang" className="mf-sr-only">
                {t('langLabel')}
              </label>
              <select
                id="mf-lang"
                aria-label={t('langLabel')}
                className="mf-lang-select mf-hide-xs"
                value={locale}
                onChange={(e) => setLocale(e.target.value as Locale)}
              >
                {SUPPORTED_LOCALES.map((loc) => (
                  <option key={loc} value={loc}>{LOCALE_LABELS[loc]}</option>
                ))}
              </select>

              {account ? (
                <>
                  <AccountSwitcher />
                  {isReady && <NotificationPopover />}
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
                    aria-label={t('openMenu')}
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
                        <button type="button" className="mf-icon-btn" aria-label={t('closeMenu')}>
                          <X size={16} />
                        </button>
                      </DialogPrimitive.Close>
                    </div>
                    <nav aria-label={t('mobileNavLabel')} className="mf-stack" style={{ overflowY: 'auto' }}>
                      <div className="mf-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                        <ThemeToggle />
                        <label htmlFor="mf-lang-drawer" className="mf-sr-only">
                          {t('langLabel')}
                        </label>
                        <select
                          id="mf-lang-drawer"
                          aria-label={t('langLabel')}
                          className="mf-lang-select"
                          style={{ minHeight: 44 }}
                          value={locale}
                          onChange={(e) => setLocale(e.target.value as Locale)}
                        >
                          {SUPPORTED_LOCALES.map((loc) => (
                            <option key={loc} value={loc}>{LOCALE_LABELS[loc]}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="mf-btn mf-btn-ghost mf-btn-sm"
                          onClick={() => {
                            setDrawerOpen(false);
                            window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT));
                          }}
                        >
                          <Command size={14} aria-hidden="true" />
                          <span>{t('commandPaletteLabel')}</span>
                        </button>
                        <button
                          type="button"
                          className="mf-btn mf-btn-ghost mf-btn-sm"
                          onClick={() => {
                            setDrawerOpen(false);
                            window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT));
                          }}
                        >
                          <Keyboard size={14} aria-hidden="true" />
                          <span>{t('shortcutsLabel')}</span>
                        </button>
                      </div>
                      {account && (
                        <AccountSwitcher inline onSwitched={() => setDrawerOpen(false)} />
                      )}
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
                          {t('stepOfTotal', { step: stepMeta.stepNumber, total: stepMeta.totalSteps, label: localizedStepLabel })}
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

        {/* Contextual progressive sub-navigation */}
        {inProduction && (
          <nav className="mf-subnav mf-hide-sm" aria-label={t('subnavProductionLabel')}>
            <div className="mf-subnav-inner">
              <Link href="/projects" className="mf-subnav-link" aria-current={pathname.startsWith('/projects') ? 'page' : undefined}>1. {t('navProjects')}</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/opportunities" className="mf-subnav-link" aria-current={pathname.startsWith('/opportunities') ? 'page' : undefined}>2. {t('navOpportunities')}</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/assessments" className="mf-subnav-link" aria-current={pathname.startsWith('/assessments') ? 'page' : undefined}>3. {t('navAssessments')}</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/applications" className="mf-subnav-link" aria-current={pathname.startsWith('/applications') ? 'page' : undefined}>4. {t('navApplications')}</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/engagements" className="mf-subnav-link" aria-current={pathname.startsWith('/engagements') || pathname.startsWith('/offers') ? 'page' : undefined}>5. {t('navEngagements')}</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/vault" className="mf-subnav-link" aria-current={pathname.startsWith('/vault') ? 'page' : undefined}>6. {t('navVault')}</Link>
              <span className="mf-subnav-sep" aria-hidden="true">›</span>
              <Link href="/prodops" className="mf-subnav-link" aria-current={pathname.startsWith('/prodops') ? 'page' : undefined}>7. {t('navProdOps')}</Link>
              <span style={{ flex: 1 }} />
              <Link href="/reviews" className="mf-subnav-link" aria-current={pathname.startsWith('/reviews') ? 'page' : undefined}>{t('navReviews')}</Link>
            </div>
          </nav>
        )}

        {inExplore && !inProduction && !inAccount && (
          <nav className="mf-subnav mf-hide-sm" aria-label={t('subnavExploreLabel')}>
            <div className="mf-subnav-inner">
              <Link href="/discover" className="mf-subnav-link" aria-current={pathname.startsWith('/discover') || pathname.startsWith('/starter-packs') || pathname.startsWith('/collections') ? 'page' : undefined}>{t('navDiscover')}</Link>
              <Link href="/credits" className="mf-subnav-link" aria-current={pathname.startsWith('/credits') ? 'page' : undefined}>{t('navCredits')}</Link>
              <Link href="/marketplace" className="mf-subnav-link" aria-current={pathname.startsWith('/marketplace') ? 'page' : undefined}>{t('navMarketplace')}</Link>
              <Link href="/prodops" className="mf-subnav-link" aria-current={pathname.startsWith('/prodops') ? 'page' : undefined}>{t('navProdOps')}</Link>
              {isReady && <Link href="/channels" className="mf-subnav-link" aria-current={pathname.startsWith('/channels') ? 'page' : undefined}>{t('navChannels')}</Link>}
              {isReady && <Link href="/messages" className="mf-subnav-link" aria-current={pathname.startsWith('/messages') ? 'page' : undefined}>{t('navMessages')}</Link>}
              <Link href="/community" className="mf-subnav-link" aria-current={pathname.startsWith('/community') || pathname.startsWith('/post') ? 'page' : undefined}>{t('navCommunity')}</Link>
              <Link href="/spaces" className="mf-subnav-link" aria-current={pathname.startsWith('/spaces') ? 'page' : undefined}>{t('navSpaces')}</Link>
              <Link href="/articles" className="mf-subnav-link" aria-current={pathname.startsWith('/articles') ? 'page' : undefined}>{t('navArticles')}</Link>
              <Link href="/podcasts" className="mf-subnav-link" aria-current={pathname.startsWith('/podcasts') ? 'page' : undefined}>{t('navPodcasts')}</Link>
              <Link href="/orgs" className="mf-subnav-link" aria-current={pathname.startsWith('/orgs') ? 'page' : undefined}>{t('navOrgs')}</Link>
              {isReady && <Link href="/bots" className="mf-subnav-link" aria-current={pathname.startsWith('/bots') || pathname.startsWith('/oauth') ? 'page' : undefined}>{t('navBots')}</Link>}
              {isReady && <Link href="/media" className="mf-subnav-link" aria-current={pathname.startsWith('/media') ? 'page' : undefined}>{t('navMedia')}</Link>}
              {isReady && <Link href="/bookmarks" className="mf-subnav-link" aria-current={pathname.startsWith('/bookmarks') ? 'page' : undefined}>{t('navBookmarks')}</Link>}
              {isReady && <Link href="/moderation" className="mf-subnav-link" aria-current={pathname.startsWith('/moderation') ? 'page' : undefined}>{t('navModeration')}</Link>}
              <Link href="/events" className="mf-subnav-link" aria-current={pathname.startsWith('/events') ? 'page' : undefined}>{t('navEvents')}</Link>
            </div>
          </nav>
        )}

        {inAccount && (
          <nav className="mf-subnav mf-hide-sm" aria-label={t('subnavAccountLabel')}>
            <div className="mf-subnav-inner">
              <Link href="/portfolio" className="mf-subnav-link" aria-current={pathname.startsWith('/portfolio') ? 'page' : undefined}>{t('navPortfolio')}</Link>
              <Link href="/profile/edit" className="mf-subnav-link" aria-current={pathname.startsWith('/profile') ? 'page' : undefined}>{t('navProfile')}</Link>
              <Link href="/moderation" className="mf-subnav-link" aria-current={pathname.startsWith('/moderation') ? 'page' : undefined}>{t('navModeration')}</Link>
              <Link href="/settings/notifications" className="mf-subnav-link" aria-current={pathname.startsWith('/settings/notifications') ? 'page' : undefined}>{t('navAlerts')}</Link>
              <Link href="/settings/security" className="mf-subnav-link" aria-current={pathname.startsWith('/settings/security') ? 'page' : undefined}>{t('navSecurity')}</Link>
              <span style={{ flex: 1 }} />
              <Link href="/help" className="mf-subnav-link" aria-current={pathname.startsWith('/help') ? 'page' : undefined}>{t('navHelp')}</Link>
              <Link href="/safety" className="mf-subnav-link" aria-current={pathname.startsWith('/safety') ? 'page' : undefined}>{t('navSafety')}</Link>
              <Link href="/transparency" className="mf-subnav-link" aria-current={pathname.startsWith('/transparency') ? 'page' : undefined}>{t('navTransparency')}</Link>
              <Link href="/admin/moderation" className="mf-subnav-link" aria-current={pathname.startsWith('/admin/moderation') ? 'page' : undefined}>{t('navAdminModeration')}</Link>
              <Link href="/admin/governance" className="mf-subnav-link" aria-current={pathname.startsWith('/admin/governance') ? 'page' : undefined}>{t('navAdminGovernance')}</Link>
              <Link href="/admin/pilot" className="mf-subnav-link" aria-current={pathname.startsWith('/admin/pilot') ? 'page' : undefined}>{t('navAdminPilot')}</Link>
            </div>
          </nav>
        )}

        <Suspense fallback={null}>
          <RouteGuardSync />
        </Suspense>

        <main id="main-content" className="mf-main">
          <OfflineBanner />
          {partialLogout && (
            <Alert tone="danger">
              {partialLogout.stage === 'revoke'
                ? t('signOutPartialRevokeMsg')
                : t('signOutPartialCookiesMsg')}{' '}
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                disabled={retryingLogout}
                onClick={() => void handleRetrySignOut()}
              >
                {retryingLogout ? t('retryingSignOut') : t('retrySignOut')}
              </button>
            </Alert>
          )}
          {authUnavailable && (
            <Alert tone="warning">
              {t('authUnavailableMsg')}{' '}
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => void refresh()}>
                {t('retryConnection')}
              </button>
            </Alert>
          )}
          {isWaitingForProtectedIdentity ? (
            <div className="mf-card" style={{ maxWidth: 420, margin: '3rem auto', textAlign: 'center' }} role="status" data-testid="identity-checking-guard">
              <p className="mf-muted" style={{ margin: 0 }}>{authUnavailable ? t('authUnavailableMsg') : t('checkingSessionMsg')}</p>
            </div>
          ) : isCrossRouteRedirect ? (
            <div className="mf-card" style={{ maxWidth: 420, margin: '3rem auto', textAlign: 'center' }}>
              <p className="mf-muted" style={{ margin: 0 }}>{t('redirectingToStep')}</p>
            </div>
          ) : (
            <PageTransition>{children}</PageTransition>
          )}
        </main>

        <footer className="mf-footer">
          <div className="mf-footer-inner">
            <div>{t('footerTagline')}</div>
            <div className="mf-footer-links">
              <Link href="/help">{t('navHelp')}</Link>
              <Link href="/safety">{t('navSafety')}</Link>
              <Link href="/transparency">{t('navTransparency')}</Link>
              {isReady && <Link href="/settings/notifications">{t('navAlerts')}</Link>}
              {isReady && <Link href="/settings/security">{t('navSecurity')}</Link>}
              <Link href="/studio">{t('navStudio')}</Link>
            </div>
          </div>
        </footer>

        {isReady && (
          <nav className="mf-mobile-bottom-nav" aria-label={t('mobileQuickNavLabel')}>
            {mobileQuickItems.map(({ href, label, Icon, active }) => (
              <Link
                key={href}
                href={href}
                className="mf-mobile-bottom-link"
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{label}</span>
              </Link>
            ))}
          </nav>
        )}

        <CommandPalette />
        <ShortcutsDialog />
        <OnboardingTour />
      </div>
    </MotionRoot>
  );
}
