'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Compass,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { apiGet } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';
import {
  TOUR_RESTART_EVENT,
  TOUR_STEPS,
  createDefaultTourState,
  readTourState,
  restartTourState,
  writeTourState,
  type TourState,
} from '../lib/onboarding-tour';

interface ChecklistCopyItem {
  id: string;
  label: string;
  href: string;
}

const TOUR_COPY: Record<
  Locale,
  {
    stepBadge: (current: number, total: number) => string;
    prevBtn: string;
    nextBtn: string;
    finishBtn: string;
    skipBtn: string;
    closeAria: string;
    checklistTitle: string;
    checklistProgress: (done: number, total: number) => string;
    expandAria: string;
    collapseAria: string;
    restartTourBtn: string;
    checklistItems: [
      ChecklistCopyItem,
      ChecklistCopyItem,
      ChecklistCopyItem,
      ChecklistCopyItem,
      ChecklistCopyItem,
    ];
  }
> = {
  en: {
    stepBadge: (current, total) => `Tour ${current} of ${total}`,
    prevBtn: 'Back',
    nextBtn: 'Next',
    finishBtn: 'Finish',
    skipBtn: 'Skip',
    closeAria: 'Dismiss onboarding tour',
    checklistTitle: 'Setup checklist',
    checklistProgress: (done, total) => `${done}/${total} complete`,
    expandAria: 'Expand setup checklist',
    collapseAria: 'Collapse setup checklist',
    restartTourBtn: 'Restart tour',
    checklistItems: [
      { id: 'handle-profile', label: 'Reserve handle & save craft profile', href: '/profile/edit' },
      { id: 'portfolio', label: 'Submit first portfolio item', href: '/portfolio' },
      { id: 'project-call', label: 'Create a project or role call', href: '/projects' },
      { id: 'explore-community', label: 'Explore search or community feed', href: '/search' },
      { id: 'shortcuts', label: 'Try Command Palette (Ctrl+K) or ?', href: '/help' },
    ],
  },
  hi: {
    stepBadge: (current, total) => `टूर ${current} / ${total}`,
    prevBtn: 'पीछे',
    nextBtn: 'अगला',
    finishBtn: 'समाप्त',
    skipBtn: 'छोड़ें',
    closeAria: 'ऑनबोर्डिंग टूर बंद करें',
    checklistTitle: 'सेटअप चेकलिस्ट',
    checklistProgress: (done, total) => `${done}/${total} पूर्ण`,
    expandAria: 'सेटअप चेकलिस्ट खोलें',
    collapseAria: 'सेटअप चेकलिस्ट समेटें',
    restartTourBtn: 'टूर फिर चलाएँ',
    checklistItems: [
      { id: 'handle-profile', label: 'हैंडल आरक्षित करें व क्रिएटर प्रोफ़ाइल सहेजें', href: '/profile/edit' },
      { id: 'portfolio', label: 'पहला पोर्टफोलियो आइटम सबमिट करें', href: '/portfolio' },
      { id: 'project-call', label: 'पहला प्रोजेक्ट या रोल कॉल बनाएँ', href: '/projects' },
      { id: 'explore-community', label: 'खोज या कम्युनिटी फ़ीड देखें', href: '/search' },
      { id: 'shortcuts', label: 'कमांड पैलेट (Ctrl+K) या ? आज़माएँ', href: '/help' },
    ],
  },
  te: {
    stepBadge: (current, total) => `టూర్ ${current} / ${total}`,
    prevBtn: 'వెనుకకు',
    nextBtn: 'తదుపరి',
    finishBtn: 'పూర్తి',
    skipBtn: 'దాటవేయి',
    closeAria: 'ఆన్‌బోర్డింగ్ టూర్ మూసివేయండి',
    checklistTitle: 'సెటప్ చెక్‌లిస్ట్',
    checklistProgress: (done, total) => `${done}/${total} పూర్తి`,
    expandAria: 'సెటప్ చెక్‌లిస్ట్ విస్తరించండి',
    collapseAria: 'సెటప్ చెక్‌లిస్ట్ కుదించండి',
    restartTourBtn: 'టూర్ మళ్లీ చూడండి',
    checklistItems: [
      { id: 'handle-profile', label: 'హ్యాండిల్ & క్రాఫ్ట్ ప్రొఫైల్ పూర్తి చేయండి', href: '/profile/edit' },
      { id: 'portfolio', label: 'మొదటి పోర్ట్‌ఫోలియో అంశం సమర్పించండి', href: '/portfolio' },
      { id: 'project-call', label: 'ప్రాజెక్ట్ లేదా రోల్ కాల్ సృష్టించండి', href: '/projects' },
      { id: 'explore-community', label: 'శోధన లేదా కమ్యూనిటీ ఫీడ్ చూడండి', href: '/search' },
      { id: 'shortcuts', label: 'కమాండ్ ప్యాలెట్ (Ctrl+K) లేదా ? ప్రయత్నించండి', href: '/help' },
    ],
  },
  ta: {
    stepBadge: (current, total) => `சுற்றுலா ${current} / ${total}`,
    prevBtn: 'பின்',
    nextBtn: 'அடுத்து',
    finishBtn: 'முடி',
    skipBtn: 'தவிர்',
    closeAria: 'வழிகாட்டி சுற்றுலாவை மூடு',
    checklistTitle: 'அமைப்பு சரிபார்ப்புப் பட்டியல்',
    checklistProgress: (done, total) => `${done}/${total} முடிந்தது`,
    expandAria: 'அமைப்பு பட்டியலை விரி',
    collapseAria: 'அமைப்பு பட்டியலைச் சுருக்கு',
    restartTourBtn: 'சுற்றுலாவை மீண்டும் இயக்கு',
    checklistItems: [
      { id: 'handle-profile', label: '@பெயர் & கலைச் சுயவிவரத்தைச் சேமிக்கவும்', href: '/profile/edit' },
      { id: 'portfolio', label: 'முதல் பணித்தொகுப்பு உருப்படியைச் சமர்ப்பிக்கவும்', href: '/portfolio' },
      { id: 'project-call', label: 'திட்டம் அல்லது பணி அழைப்பை உருவாக்கவும்', href: '/projects' },
      { id: 'explore-community', label: 'தேடல் அல்லது சமூக ஊட்டத்தைப் பார்க்கவும்', href: '/search' },
      { id: 'shortcuts', label: 'கட்டளைப் பலகை (Ctrl+K) அல்லது ? முயற்சிக்கவும்', href: '/help' },
    ],
  },
};

interface HighlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function OnboardingTour() {
  const { account, stage, handle } = useAuth();
  const { locale } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const copy = TOUR_COPY[locale] ?? TOUR_COPY.en;
  const headingId = useId();

  const isReady = stage === 'READY' && Boolean(account?.accountId);
  const isHomeRoute = pathname === '/';
  const accountId = account?.accountId ?? 'anon';

  const [tourState, setTourState] = useState<TourState>(() => createDefaultTourState(false));
  const [mounted, setMounted] = useState(false);
  const [spotlightRect, setSpotlightRect] = useState<HighlightRect | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isReady) return;
    setTourState(readTourState(accountId));
  }, [isReady, accountId]);

  useEffect(() => {
    if (!isReady) return;
    function handleRestart() {
      setTourState(restartTourState(accountId));
      if (pathname !== '/') {
        router.push('/');
      }
    }
    window.addEventListener(TOUR_RESTART_EVENT, handleRestart);
    return () => window.removeEventListener(TOUR_RESTART_EVENT, handleRestart);
  }, [isReady, accountId, pathname, router]);

  const progressQuery = useQuery({
    queryKey: ['dashboard-progress', accountId],
    enabled: isReady,
    queryFn: async () => {
      const [me, pr, op, notifs] = await Promise.all([
        apiGet<'profile/me', { handle?: string | null; portfolio?: unknown[] }>('profile/me'),
        apiGet<'opportunities/projects', { projects?: unknown[] }>('opportunities/projects'),
        apiGet<'opportunities/list', { opportunities?: unknown[] }>('opportunities/list'),
        apiGet<'hiring/notifications', { inbox?: Array<{ readAt: number | null }> }>('hiring/notifications'),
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

  const activeStep = useMemo(() => {
    if (!tourState.active || tourState.dismissed) return null;
    return TOUR_STEPS[tourState.currentStepIndex] ?? TOUR_STEPS[0];
  }, [tourState.active, tourState.dismissed, tourState.currentStepIndex]);

  const measureTarget = useCallback(() => {
    if (!activeStep || typeof document === 'undefined') {
      setSpotlightRect(null);
      return;
    }
    const selectors = activeStep.targetSelector.split(',').map((s) => s.trim()).filter(Boolean);
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el instanceof HTMLElement) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          setSpotlightRect({
            top: Math.max(4, rect.top - 4),
            left: Math.max(4, rect.left - 4),
            width: Math.min(window.innerWidth - 8, rect.width + 8),
            height: Math.min(window.innerHeight - 8, rect.height + 8),
          });
          return;
        }
      }
    }
    setSpotlightRect(null);
  }, [activeStep]);

  useEffect(() => {
    if (!isReady || !isHomeRoute || !activeStep) {
      setSpotlightRect(null);
      return;
    }
    measureTarget();
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, { passive: true });
    return () => {
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget);
    };
  }, [isReady, isHomeRoute, activeStep, measureTarget]);

  const dismissTour = useCallback(() => {
    setTourState(
      writeTourState(accountId, {
        active: false,
        dismissed: true,
      }),
    );
  }, [accountId]);

  useEffect(() => {
    if (!isReady || !isHomeRoute || !activeStep) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        dismissTour();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isReady, isHomeRoute, activeStep, dismissTour]);

  // Keep floating tour coachmark and setup checklist on Home (/) only so they
  // never cover form submit controls or protected Studio Vault / SEB views.
  if (!mounted || !isReady || !isHomeRoute) return null;

  const prog = progressQuery.data;
  const manualSet = new Set(tourState.completedChecklistIds);

  const checklistRows = copy.checklistItems.map((item) => {
    let done = manualSet.has(item.id);
    if (item.id === 'handle-profile' && (prog?.hasProfile || Boolean(handle))) done = true;
    if (item.id === 'portfolio' && (prog?.portfolioCount ?? 0) > 0) done = true;
    if (item.id === 'project-call' && ((prog?.projectCount ?? 0) > 0 || (prog?.oppCount ?? 0) > 0)) done = true;
    return { ...item, done };
  });

  const doneCount = checklistRows.filter((r) => r.done).length;
  const pct = Math.round((doneCount / checklistRows.length) * 100);

  function goToStep(nextIndex: number) {
    if (nextIndex >= TOUR_STEPS.length) {
      setTourState(
        writeTourState(accountId, {
          active: false,
          dismissed: false,
          completedAt: Date.now(),
        }),
      );
      return;
    }
    const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, nextIndex));
    setTourState(
      writeTourState(accountId, {
        active: true,
        dismissed: false,
        currentStepIndex: clamped,
      }),
    );
  }

  function toggleChecklistItem(id: string) {
    const nextIds = manualSet.has(id)
      ? tourState.completedChecklistIds.filter((x) => x !== id)
      : [...tourState.completedChecklistIds, id];
    setTourState(writeTourState(accountId, { completedChecklistIds: nextIds }));
  }

  function toggleCollapsed() {
    setTourState(
      writeTourState(accountId, { checklistCollapsed: !tourState.checklistCollapsed }),
    );
  }

  function handleRestartClick() {
    setTourState(restartTourState(accountId));
  }

  return (
    <>
      {activeStep && spotlightRect && (
        <div
          aria-hidden="true"
          className="mf-tour-spotlight"
          style={{
            position: 'fixed',
            top: spotlightRect.top,
            left: spotlightRect.left,
            width: spotlightRect.width,
            height: spotlightRect.height,
            borderRadius: '14px',
            border: '2px solid var(--mf-primary)',
            boxShadow: '0 0 0 4px var(--mf-primary-soft)',
            pointerEvents: 'none',
            zIndex: 48,
            transition: 'all 0.2s ease',
          }}
        />
      )}

      {activeStep && (
        <aside
          role="dialog"
          aria-modal="false"
          aria-labelledby={headingId}
          data-testid="onboarding-tour-coachmark"
          className="mf-card mf-stack-sm mf-tour-coachmark"
          style={{
            position: 'fixed',
            right: '1.15rem',
            bottom: '4.75rem',
            zIndex: 52,
            width: 'min(360px, calc(100vw - 2rem))',
            padding: '1rem 1.1rem',
            background: 'var(--mf-surface)',
            borderColor: 'var(--mf-primary)',
            boxShadow: 'var(--mf-shadow-lg)',
          }}
        >
          <div className="mf-row-between">
            <span className="mf-badge mf-badge-success">
              <Sparkles size={12} aria-hidden="true" />
              {copy.stepBadge(tourState.currentStepIndex + 1, TOUR_STEPS.length)}
            </span>
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              aria-label={copy.closeAria}
              onClick={dismissTour}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <h2 id={headingId} className="mf-h3" style={{ margin: 0, color: 'var(--mf-ink)' }}>
            {activeStep.titles[locale] ?? activeStep.titles.en}
          </h2>
          <p className="mf-muted" style={{ margin: 0, fontSize: '0.86rem' }}>
            {activeStep.bodies[locale] ?? activeStep.bodies.en}
          </p>

          <div className="mf-row-between" style={{ paddingTop: '0.35rem', flexWrap: 'wrap', gap: '0.45rem' }}>
            <Link
              href={activeStep.href}
              className="mf-btn mf-btn-secondary mf-btn-sm"
            >
              <Compass size={13} aria-hidden="true" />
              <span>{activeStep.ctaLabels[locale] ?? activeStep.ctaLabels.en}</span>
            </Link>

            <div className="mf-row" style={{ gap: '0.35rem' }}>
              <button
                type="button"
                className="mf-btn mf-btn-ghost mf-btn-sm"
                onClick={dismissTour}
              >
                {copy.skipBtn}
              </button>
              {tourState.currentStepIndex > 0 && (
                <button
                  type="button"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                  onClick={() => goToStep(tourState.currentStepIndex - 1)}
                >
                  <ArrowLeft size={13} aria-hidden="true" />
                  <span>{copy.prevBtn}</span>
                </button>
              )}
              <button
                type="button"
                className="mf-btn mf-btn-primary mf-btn-sm"
                onClick={() => goToStep(tourState.currentStepIndex + 1)}
              >
                <span>
                  {tourState.currentStepIndex >= TOUR_STEPS.length - 1
                    ? copy.finishBtn
                    : copy.nextBtn}
                </span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
        </aside>
      )}

      <section
        aria-label={copy.checklistTitle}
        data-testid="activation-checklist"
        className="mf-card mf-tour-checklist"
        style={{
          position: 'fixed',
          left: '1rem',
          bottom: '4.75rem',
          zIndex: 47,
          width: tourState.checklistCollapsed ? 'auto' : 'min(320px, calc(100vw - 2rem))',
          padding: tourState.checklistCollapsed ? '0.5rem 0.85rem' : '0.9rem 1rem',
          background: 'var(--mf-surface)',
          borderColor: 'var(--mf-border-strong)',
          boxShadow: 'var(--mf-shadow-lg)',
        }}
      >
        <div className="mf-row-between" style={{ gap: '0.6rem' }}>
          <button
            type="button"
            className="mf-btn mf-btn-ghost mf-btn-sm"
            style={{ padding: '0.15rem 0.25rem', minHeight: 'auto' }}
            aria-expanded={!tourState.checklistCollapsed}
            title={tourState.checklistCollapsed ? copy.expandAria : copy.collapseAria}
            onClick={toggleCollapsed}
          >
            <span style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--mf-ink)' }}>
              {copy.checklistTitle}
            </span>
            <span className="mf-badge mf-badge-info" style={{ marginLeft: '0.35rem' }}>
              {copy.checklistProgress(doneCount, checklistRows.length)}
            </span>
            {tourState.checklistCollapsed ? (
              <ChevronUp size={14} aria-hidden="true" />
            ) : (
              <ChevronDown size={14} aria-hidden="true" />
            )}
          </button>

          {!tourState.checklistCollapsed && (
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              style={{ padding: '0.2rem 0.45rem', minHeight: 'auto', fontSize: '0.76rem' }}
              onClick={handleRestartClick}
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>{copy.restartTourBtn}</span>
            </button>
          )}
        </div>

        {!tourState.checklistCollapsed && (
          <div className="mf-stack-sm" style={{ marginTop: '0.65rem' }}>
            <div
              className="mf-progress-track"
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={copy.checklistProgress(doneCount, checklistRows.length)}
            >
              <div className="mf-progress-fill" style={{ width: `${pct}%` }} />
            </div>

            <ul
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.38rem',
              }}
            >
              {checklistRows.map((row) => (
                <li
                  key={row.id}
                  className="mf-row-between"
                  style={{
                    gap: '0.45rem',
                    padding: '0.3rem 0.45rem',
                    borderRadius: 'var(--mf-radius-xs)',
                    background: 'var(--mf-surface-subtle)',
                  }}
                >
                  <button
                    type="button"
                    className="mf-btn mf-btn-ghost mf-btn-sm"
                    style={{
                      flex: 1,
                      justifyContent: 'flex-start',
                      padding: '0.15rem 0.2rem',
                      minHeight: 'auto',
                      textAlign: 'left',
                      whiteSpace: 'normal',
                      fontWeight: row.done ? 500 : 600,
                      fontSize: '0.8rem',
                      color: row.done ? 'var(--mf-ink-muted)' : 'var(--mf-ink)',
                    }}
                    aria-pressed={row.done}
                    onClick={() => toggleChecklistItem(row.id)}
                  >
                    {row.done ? (
                      <CheckCircle2
                        size={14}
                        style={{ color: 'var(--mf-primary)', flexShrink: 0 }}
                        aria-hidden="true"
                      />
                    ) : (
                      <Circle
                        size={14}
                        style={{ color: 'var(--mf-ink-muted)', flexShrink: 0 }}
                        aria-hidden="true"
                      />
                    )}
                    <span style={{ textDecoration: row.done ? 'line-through' : 'none' }}>
                      {row.label}
                    </span>
                  </button>
                  <Link
                    href={row.href}
                    className="mf-hint"
                    style={{
                      color: 'var(--mf-primary)',
                      fontWeight: 600,
                      textDecoration: 'none',
                      flexShrink: 0,
                    }}
                    aria-label={row.label}
                  >
                    →
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </>
  );
}
