'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Clapperboard, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';
import { Badge } from './ui';

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, setLocale, t } = useI18n();
  const { account, oidcUser, signOut, signOutOidc } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const navItems = [
    { href: '/', label: t('navHome') },
    { href: '/onboarding', label: t('navOnboarding') },
    { href: '/profile/edit', label: t('navProfile') },
    { href: '/portfolio', label: t('navPortfolio') },
    { href: '/settings/security', label: t('navSecurity') },
    { href: '/help', label: t('navHelp') },
    { href: '/safety', label: t('navSafety') },
  ];

  async function handleSignOut() {
    if (!await signOut()) return;
    setDrawerOpen(false);
    router.push('/login');
  }

  const verified = account?.status === 'CONTACTS_VERIFIED' && account.ageEligible;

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
                <span className="mf-hide-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Badge tone={verified ? 'success' : 'warning'}>
                    <ShieldCheck size={12} />
                    {verified ? t('sessionActive') : t('sessionPending')}
                  </Badge>
                </span>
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
                    <Link href="/studio" className="mf-nav-link" onClick={() => setDrawerOpen(false)}>
                      {t('navStudio')}
                    </Link>
                    {account ? (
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

      <main id="main-content" className="mf-main">{children}</main>

      <footer className="mf-footer">
        <div className="mf-footer-inner">
          <div>MAN-FUND Pilot · B01–B04 Local Foundation · Fictional data only</div>
          <div className="mf-footer-links">
            <Link href="/studio">{t('navStudio')}</Link>
            <Link href="/help">{t('navHelp')}</Link>
            <Link href="/safety">{t('navSafety')}</Link>
            <Link href="/settings/security">{t('navSecurity')}</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
