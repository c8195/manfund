'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useI18n, type Locale } from '../lib/i18n';
import {
  THEME_STORAGE_KEY,
  nextThemeMode,
  parseThemeMode,
  resolveTheme,
  type ResolvedTheme,
  type ThemeMode,
} from '../lib/theme';

export type { ResolvedTheme, ThemeMode };

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  cycleMode: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'system',
  resolvedTheme: 'light',
  setMode: () => {},
  cycleMode: () => {},
});

const THEME_COPY: Record<
  Locale,
  {
    system: string;
    light: string;
    dark: string;
    switchLabel: (current: string, next: string) => string;
  }
> = {
  en: {
    system: 'System',
    light: 'Light',
    dark: 'Dark',
    switchLabel: (current, next) => `Theme: ${current}. Switch to ${next}`,
  },
  hi: {
    system: 'सिस्टम',
    light: 'लाइट',
    dark: 'डार्क',
    switchLabel: (current, next) => `थीम: ${current}। ${next} पर बदलें`,
  },
  te: {
    system: 'సిస్టమ్',
    light: 'లైట్',
    dark: 'డార్క్',
    switchLabel: (current, next) => `థీమ్: ${current}. ${next} కు మార్చండి`,
  },
  ta: {
    system: 'கணினி',
    light: 'ஒளி',
    dark: 'இருள்',
    switchLabel: (current, next) => `தீம்: ${current}. ${next} பயன்முறைக்கு மாற்று`,
  },
};

function applyThemeToDocument(resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
}

function readStoredThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  try {
    return parseThemeMode(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('system');
  const [systemPrefersDark, setSystemPrefersDark] = useState(false);

  useEffect(() => {
    const initialMode = readStoredThemeMode();
    const initialDark = readSystemPrefersDark();
    setModeState(initialMode);
    setSystemPrefersDark(initialDark);
    applyThemeToDocument(resolveTheme(initialMode, initialDark));

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    const handleMediaChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };

    if (mediaQuery) {
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', handleMediaChange);
      } else if (typeof mediaQuery.addListener === 'function') {
        mediaQuery.addListener(handleMediaChange);
      }
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
      const synced = parseThemeMode(event.newValue ?? readStoredThemeMode());
      setModeState(synced);
    };

    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('storage', handleStorage);
      if (mediaQuery) {
        if (typeof mediaQuery.removeEventListener === 'function') {
          mediaQuery.removeEventListener('change', handleMediaChange);
        } else if (typeof mediaQuery.removeListener === 'function') {
          mediaQuery.removeListener(handleMediaChange);
        }
      }
    };
  }, []);

  const resolvedTheme = useMemo(
    () => resolveTheme(mode, systemPrefersDark),
    [mode, systemPrefersDark],
  );

  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  const setMode = useCallback((next: ThemeMode) => {
    const parsed = parseThemeMode(next);
    setModeState(parsed);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, parsed);
      } catch {
        // Ignore storage quota / private mode restrictions
      }
    }
    applyThemeToDocument(resolveTheme(parsed, readSystemPrefersDark()));
  }, []);

  const cycleMode = useCallback(() => {
    setMode(nextThemeMode(mode));
  }, [mode, setMode]);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, resolvedTheme, setMode, cycleMode }),
    [mode, resolvedTheme, setMode, cycleMode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { mode, resolvedTheme, cycleMode } = useTheme();
  const { locale } = useI18n();
  const copy = THEME_COPY[locale] ?? THEME_COPY.en;
  const next = nextThemeMode(mode);
  const currentLabel = copy[mode];
  const nextLabel = copy[next];
  const ariaLabel = copy.switchLabel(currentLabel, nextLabel);

  const Icon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor;

  return (
    <button
      type="button"
      className="mf-btn mf-btn-ghost mf-btn-sm mf-theme-toggle"
      onClick={cycleMode}
      aria-label={ariaLabel}
      title={ariaLabel}
      data-theme-mode={mode}
      data-resolved-theme={resolvedTheme}
    >
      <Icon size={16} aria-hidden="true" />
      {!compact && <span>{currentLabel}</span>}
    </button>
  );
}
