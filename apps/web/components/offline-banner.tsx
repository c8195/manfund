'use client';

import { RefreshCw, WifiOff, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';
import { CACHE_NAME } from '../lib/sw-policy.mjs';

interface OfflineBannerCopy {
  title: string;
  body: string;
  retry: string;
  dismiss: string;
}

const COPY: Record<Locale, OfflineBannerCopy> = {
  en: {
    title: 'You are offline',
    body: 'Public static shell assets remain available, while workspaces, Vault, messages, and account routes stay paused until your connection returns.',
    retry: 'Check connection',
    dismiss: 'Dismiss offline notice',
  },
  hi: {
    title: 'आप ऑफ़लाइन हैं',
    body: 'सार्वजनिक स्टैटिक शेल फ़ाइलें उपलब्ध हैं, जबकि कार्यक्षेत्र, वॉल्ट, संदेश और खाता मार्ग कनेक्शन लौटने तक रुके रहेंगे।',
    retry: 'कनेक्शन जांचें',
    dismiss: 'ऑफ़लाइन सूचना बंद करें',
  },
  te: {
    title: 'మీరు ఆఫ్‌లైన్‌లో ఉన్నారు',
    body: 'పబ్లిక్ స్టాటిక్ షెల్ ఫైళ్లు అందుబాటులో ఉంటాయి, కానీ కనెక్షన్ తిరిగి వచ్చే వరకు వర్క్‌స్పేస్‌లు, వాల్ట్, సందేశాలు మరియు ఖాతా మార్గాలు నిలిపివేయబడతాయి.',
    retry: 'కనెక్షన్ తనిఖీ చేయండి',
    dismiss: 'ఆఫ్‌లైన్ నోటీసును మూసివేయండి',
  },
  ta: {
    title: 'நீங்கள் ஆஃப்லைனில் உள்ளீர்கள்',
    body: 'பொது நிலையான ஷெல் கோப்புகள் கிடைக்கும்; ஆனால் இணைப்பு திரும்பும் வரை பணியிடங்கள், வால்ட், செய்திகள் மற்றும் கணக்கு பக்கங்கள் இடைநிறுத்தப்பட்டிருக்கும்.',
    retry: 'இணைப்பைச் சரிபார்க்கவும்',
    dismiss: 'ஆஃப்லைன் அறிவிப்பை மூடு',
  },
};

async function purgeServiceWorkerCaches(registration: ServiceWorkerRegistration | null): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.controller?.postMessage({ type: 'PURGE_CACHES' });
      registration?.active?.postMessage({ type: 'PURGE_CACHES' });
      registration?.waiting?.postMessage({ type: 'PURGE_CACHES' });
    }
  } catch {
    // Ignore postMessage failures when SW is inactive or unavailable
  }

  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter((key) => key === CACHE_NAME || key.startsWith('manfund-'))
          .map((key) => window.caches.delete(key)),
      );
    }
  } catch {
    // Ignore CacheStorage access restrictions
  }
}

export function OfflineBanner() {
  const { locale } = useI18n();
  const { account } = useAuth();
  const accountId = account?.accountId ?? null;
  const copy = COPY[locale] ?? COPY.en;

  const [isOffline, setIsOffline] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [checking, setChecking] = useState(false);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const previousAccountIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const syncOnlineState = () => {
      const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      setIsOffline(offlineNow);
      if (!offlineNow) {
        setDismissed(false);
      }
    };

    syncOnlineState();
    window.addEventListener('online', syncOnlineState);
    window.addEventListener('offline', syncOnlineState);

    let cancelled = false;
    let registration: ServiceWorkerRegistration | null = null;
    let installingWorker: ServiceWorker | null = null;

    const handleInstallingStateChange = () => {
      if (
        !cancelled &&
        installingWorker?.state === 'installed' &&
        navigator.serviceWorker.controller
      ) {
        installingWorker.postMessage({ type: 'SKIP_WAITING' });
      }
    };

    const handleUpdateFound = () => {
      if (installingWorker) {
        installingWorker.removeEventListener('statechange', handleInstallingStateChange);
      }
      installingWorker = registration?.installing ?? null;
      installingWorker?.addEventListener('statechange', handleInstallingStateChange);
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          if (cancelled) return;
          registration = reg;
          registrationRef.current = reg;
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          } else if (reg.installing) {
            handleUpdateFound();
          }
          if (typeof reg.addEventListener === 'function') {
            reg.addEventListener('updatefound', handleUpdateFound);
          }
        })
        .catch(() => {
          // Graceful no-op when Service Worker registration is unsupported or blocked
        });
    }

    return () => {
      cancelled = true;
      if (installingWorker) {
        installingWorker.removeEventListener('statechange', handleInstallingStateChange);
      }
      if (registration && typeof registration.removeEventListener === 'function') {
        registration.removeEventListener('updatefound', handleUpdateFound);
      }
      window.removeEventListener('online', syncOnlineState);
      window.removeEventListener('offline', syncOnlineState);
    };
  }, []);

  useEffect(() => {
    const prevAccountId = previousAccountIdRef.current;
    previousAccountIdRef.current = accountId;

    if (prevAccountId !== null && prevAccountId !== accountId) {
      void purgeServiceWorkerCaches(registrationRef.current);
    }
  }, [accountId]);

  const handleRetryConnection = useCallback(async () => {
    if (typeof window === 'undefined') return;
    setChecking(true);
    try {
      const res = await fetch('/manifest.webmanifest', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (res.ok) {
        setIsOffline(false);
        setDismissed(false);
      } else {
        setIsOffline(typeof navigator !== 'undefined' && navigator.onLine === false);
      }
    } catch {
      setIsOffline(true);
    } finally {
      setChecking(false);
    }
  }, []);

  if (!isOffline || dismissed) {
    return null;
  }

  return (
    <div
      className="mf-alert mf-alert-warning mf-offline-banner"
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
    >
      <WifiOff size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
      <div className="mf-stack-sm" style={{ flex: 1, gap: '0.2rem' }}>
        <strong>{copy.title}</strong>
        <span>{copy.body}</span>
      </div>
      <div className="mf-row" style={{ gap: '0.4rem', flexShrink: 0 }}>
        <button
          type="button"
          className="mf-btn mf-btn-ghost mf-btn-sm"
          onClick={() => { void handleRetryConnection(); }}
          disabled={checking}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>{copy.retry}</span>
        </button>
        <button
          type="button"
          className="mf-btn mf-btn-ghost mf-btn-sm"
          aria-label={copy.dismiss}
          onClick={() => setDismissed(true)}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
