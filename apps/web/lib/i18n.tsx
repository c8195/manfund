'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  LOCALE_LABELS,
  STRINGS,
  SUPPORTED_LOCALES,
  formatLocaleDate,
  formatLocaleNumber,
  resolveLocale,
  translate,
  type Locale,
} from './i18n-catalog.ts';

export {
  LOCALE_LABELS,
  STRINGS,
  SUPPORTED_LOCALES,
  formatLocaleDate,
  formatLocaleNumber,
  resolveLocale,
  translate,
  type Locale,
};

type I18nValue = {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18nValue>({
  locale: 'en',
  setLocale: () => {},
  t: (k, params) => translate('en', k, params),
});

export function readCookieLocale(): Locale {
  if (typeof document === 'undefined') return 'en';
  const params = new URLSearchParams(window.location.search);
  const qp = params.get('lang');
  if (qp === 'en' || qp === 'hi' || qp === 'te' || qp === 'ta') return qp;
  const match = /(?:^|;\s*)mf_lang=(en|hi|te|ta)/.exec(document.cookie);
  return resolveLocale(match?.[1]);
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');

  useEffect(() => {
    const initial = readCookieLocale();
    setLocaleState(initial);
    document.documentElement.lang = initial;
  }, []);

  const setLocale = useCallback((next: Locale) => {
    const resolved = resolveLocale(next);
    setLocaleState(resolved);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = resolved;
      document.cookie = `mf_lang=${resolved}; Path=/; Max-Age=31536000; SameSite=Lax`;
    }
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => translate(locale, key, params),
    [locale],
  );

  return (
    <I18nContext.Provider value={{ locale, setLocale, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
