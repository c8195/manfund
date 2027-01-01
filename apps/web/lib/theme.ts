export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'mf_theme';

export function parseThemeMode(raw: unknown): ThemeMode {
  if (typeof raw !== 'string') return 'system';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'light' || normalized === 'dark' || normalized === 'system') {
    return normalized;
  }
  return 'system';
}

export function resolveTheme(mode: ThemeMode, systemPrefersDark: boolean): ResolvedTheme {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function nextThemeMode(current: ThemeMode): ThemeMode {
  if (current === 'system') return 'light';
  if (current === 'light') return 'dark';
  return 'system';
}

/**
 * Static, non-interpolated zero-flash initialization script.
 * Contains no '<', '&', or template interpolation for strict CSP nonce compatibility.
 */
export const THEME_INIT_SCRIPT =
  "(function(){try{var k='mf_theme';var r=null;try{r=window.localStorage.getItem(k)}catch(e){}var m=r==='light'||r==='dark'||r==='system'?r:'system';var d=false;if(m==='system'){try{d=Boolean(window.matchMedia('(prefers-color-scheme: dark)').matches)}catch(e){}}var t=m==='dark'?'dark':m==='light'?'light':d?'dark':'light';var el=document.documentElement;el.dataset.theme=t;el.style.colorScheme=t;}catch(e){}})();";
