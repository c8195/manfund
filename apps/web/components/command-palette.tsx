'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  Compass,
  Globe,
  HelpCircle,
  Palette,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useAuth } from '../lib/auth-context';
import {
  PALETTE_COMMANDS,
  filterCommands,
  type CommandCategory,
  type PaletteCommand,
} from '../lib/commands';
import { useI18n, type Locale } from '../lib/i18n';
import { TOUR_RESTART_EVENT, restartTourState } from '../lib/onboarding-tour';
import { OPEN_SHORTCUTS_EVENT } from './shortcuts-dialog';
import { useTheme } from './theme-provider';
import { useToast } from './toast-provider';

export const OPEN_COMMAND_PALETTE_EVENT = 'mf-open-command-palette';

const PALETTE_COPY: Record<
  Locale,
  {
    title: string;
    description: string;
    inputLabel: string;
    placeholder: string;
    listboxLabel: string;
    empty: string;
    closeLabel: string;
    footerHint: string;
    categories: Record<CommandCategory, string>;
    themeUpdated: (mode: string) => string;
    localeUpdated: string;
    tourRestarted: string;
  }
> = {
  en: {
    title: 'Command Palette',
    description: 'Jump to routes, search filters, appearance, language, or onboarding.',
    inputLabel: 'Search commands',
    placeholder: 'Type a route, search filter, theme, or language…',
    listboxLabel: 'Available commands',
    empty: 'No matching commands found.',
    closeLabel: 'Close command palette',
    footerHint: '↑↓ navigate · Enter run · Esc close',
    categories: {
      navigation: 'Route',
      search: 'Search',
      appearance: 'Theme',
      locale: 'Language',
      help: 'Help',
    },
    themeUpdated: (mode) => `Theme updated to ${mode}`,
    localeUpdated: 'Language updated',
    tourRestarted: 'Onboarding tour restarted',
  },
  hi: {
    title: 'कमांड पैलेट',
    description: 'रूट, खोज फ़िल्टर, थीम, भाषा या ऑनबोर्डिंग टूर पर तुरंत जाएँ।',
    inputLabel: 'कमांड खोजें',
    placeholder: 'रूट, खोज फ़िल्टर, थीम या भाषा टाइप करें…',
    listboxLabel: 'उपलब्ध कमांड',
    empty: 'कोई मेल खाने वाला कमांड नहीं मिला।',
    closeLabel: 'कमांड पैलेट बंद करें',
    footerHint: '↑↓ नेविगेट · Enter चलाएँ · Esc बंद करें',
    categories: {
      navigation: 'रूट',
      search: 'खोज',
      appearance: 'थीम',
      locale: 'भाषा',
      help: 'सहायता',
    },
    themeUpdated: (mode) => `थीम ${mode} पर बदली गई`,
    localeUpdated: 'भाषा बदली गई',
    tourRestarted: 'ऑनबोर्डिंग टूर पुनः शुरू किया गया',
  },
  te: {
    title: 'కమాండ్ ప్యాలెట్',
    description: 'మార్గాలు, శోధన ఫిల్టర్లు, థీమ్, భాష లేదా ఆన్‌బోర్డింగ్ టూర్‌కు వెళ్లండి.',
    inputLabel: 'కమాండ్‌లను వెతకండి',
    placeholder: 'మార్గం, శోధన ఫిల్టర్, థీమ్ లేదా భాష టైప్ చేయండి…',
    listboxLabel: 'అందుబాటులో ఉన్న కమాండ్‌లు',
    empty: 'సరిపోలే కమాండ్‌లు ఏవీ లేవు.',
    closeLabel: 'కమాండ్ ప్యాలెట్ మూసివేయండి',
    footerHint: '↑↓ నావిగేట్ · Enter అమలు · Esc మూసివేయి',
    categories: {
      navigation: 'మార్గం',
      search: 'శోధన',
      appearance: 'థీమ్',
      locale: 'భాష',
      help: 'సహాయం',
    },
    themeUpdated: (mode) => `థీమ్ ${mode} కు మార్చబడింది`,
    localeUpdated: 'భాష మార్చబడింది',
    tourRestarted: 'ఆన్‌బోర్డింగ్ టూర్ మళ్లీ ప్రారంభించబడింది',
  },
  ta: {
    title: 'கட்டளைப் பலகை',
    description: 'பக்கங்கள், தேடல் வடிகட்டிகள், தீம், மொழி அல்லது வழிகாட்டிக்குச் செல்லுங்கள்.',
    inputLabel: 'கட்டளைகளைத் தேடு',
    placeholder: 'பக்கம், தேடல் வடிகட்டி, தீம் அல்லது மொழியைத் தட்டச்சு செய்க…',
    listboxLabel: 'கிடைக்கும் கட்டளைகள்',
    empty: 'பொருத்தமான கட்டளைகள் எதுவும் இல்லை.',
    closeLabel: 'கட்டளைப் பலகையை மூடு',
    footerHint: '↑↓ நகர்த்து · Enter இயக்கு · Esc மூடு',
    categories: {
      navigation: 'பக்கம்',
      search: 'தேடல்',
      appearance: 'தீம்',
      locale: 'மொழி',
      help: 'உதவி',
    },
    themeUpdated: (mode) => `தீம் ${mode} ஆக மாற்றப்பட்டது`,
    localeUpdated: 'மொழி மாற்றப்பட்டது',
    tourRestarted: 'வழிகாட்டி சுற்றுலா மீண்டும் தொடங்கப்பட்டது',
  },
};

function CategoryIcon({ category }: { category: CommandCategory }) {
  if (category === 'search') return <Search size={15} aria-hidden="true" />;
  if (category === 'appearance') return <Palette size={15} aria-hidden="true" />;
  if (category === 'locale') return <Globe size={15} aria-hidden="true" />;
  if (category === 'help') return <HelpCircle size={15} aria-hidden="true" />;
  return <Compass size={15} aria-hidden="true" />;
}

export function CommandPalette() {
  const router = useRouter();
  const { account, stage } = useAuth();
  const { locale, setLocale } = useI18n();
  const { setMode, cycleMode, mode } = useTheme();
  const { showToast } = useToast();

  const copy = PALETTE_COPY[locale] ?? PALETTE_COPY.en;
  const isReady = stage === 'READY';
  const accountId = account?.accountId ?? 'anon';

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const listboxId = useId();
  const optionPrefix = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const filtered = useMemo(
    () => filterCommands(PALETTE_COMMANDS, query, isReady),
    [query, isReady],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    function handleGlobalKeyDown(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    }
    function handleOpenEvent() {
      setOpen(true);
    }
    window.addEventListener('keydown', handleGlobalKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, handleOpenEvent);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, handleOpenEvent);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const activeEl = optionRefs.current[activeIndex];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  const executeCommand = useCallback(
    (cmd: PaletteCommand | undefined) => {
      if (!cmd) return;
      setOpen(false);
      switch (cmd.action.kind) {
        case 'navigate':
          router.push(cmd.action.href);
          break;
        case 'theme-cycle': {
          const nextMode = mode === 'system' ? 'light' : mode === 'light' ? 'dark' : 'system';
          cycleMode();
          showToast({ title: copy.themeUpdated(nextMode), tone: 'info' });
          break;
        }
        case 'theme-set':
          setMode(cmd.action.mode);
          showToast({ title: copy.themeUpdated(cmd.action.mode), tone: 'info' });
          break;
        case 'locale':
          setLocale(cmd.action.locale);
          showToast({ title: copy.localeUpdated, tone: 'info' });
          break;
        case 'restart-tour':
          restartTourState(accountId);
          window.dispatchEvent(new CustomEvent(TOUR_RESTART_EVENT));
          showToast({ title: copy.tourRestarted, tone: 'success' });
          break;
        case 'shortcuts':
          window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT));
          break;
      }
    },
    [
      accountId,
      copy,
      cycleMode,
      mode,
      router,
      setLocale,
      setMode,
      showToast,
    ],
  );

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex(filtered.length - 1);
      }
      return;
    }
    if (event.key === 'Enter') {
      if (filtered.length > 0) {
        event.preventDefault();
        executeCommand(filtered[activeIndex] ?? filtered[0]);
      }
    }
  }

  const activeCommand = filtered[activeIndex];
  const activeOptionId = activeCommand ? `${optionPrefix}-${activeCommand.id}` : undefined;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="mf-dialog-overlay" />
        <DialogPrimitive.Content
          className="mf-dialog-content mf-cmd-palette"
          data-testid="command-palette"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
          style={{
            padding: '1.15rem 1.25rem',
            background: 'var(--mf-surface)',
            color: 'var(--mf-ink)',
            borderColor: 'var(--mf-border-strong)',
          }}
        >
          <div className="mf-row-between" style={{ marginBottom: '0.65rem' }}>
            <div className="mf-row" style={{ gap: '0.45rem' }}>
              <Sparkles size={16} style={{ color: 'var(--mf-primary)' }} aria-hidden="true" />
              <DialogPrimitive.Title className="mf-h3" style={{ margin: 0 }}>
                {copy.title}
              </DialogPrimitive.Title>
            </div>
            <DialogPrimitive.Close asChild>
              <button
                type="button"
                className="mf-btn mf-btn-ghost mf-btn-sm"
                aria-label={copy.closeLabel}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Description className="mf-sr-only">
            {copy.description}
          </DialogPrimitive.Description>

          <div style={{ position: 'relative', marginBottom: '0.75rem' }}>
            <Search
              size={16}
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--mf-ink-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label={copy.inputLabel}
              aria-expanded={true}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              aria-autocomplete="list"
              className="mf-input"
              style={{ paddingLeft: 38 }}
              placeholder={copy.placeholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleInputKeyDown}
            />
          </div>

          <div
            id={listboxId}
            role="listbox"
            aria-label={copy.listboxLabel}
            className="mf-picker-list"
            style={{
              maxHeight: '320px',
              background: 'var(--mf-surface-subtle)',
              borderColor: 'var(--mf-border)',
            }}
          >
            {filtered.length === 0 ? (
              <p className="mf-muted" style={{ margin: 0, padding: '0.9rem', textAlign: 'center' }}>
                {copy.empty}
              </p>
            ) : (
              filtered.map((cmd, idx) => {
                const isSelected = idx === activeIndex;
                const optionId = `${optionPrefix}-${cmd.id}`;
                return (
                  <button
                    key={cmd.id}
                    id={optionId}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-selected={isSelected}
                    className="mf-picker-item"
                    style={{
                      padding: '0.58rem 0.72rem',
                      background: isSelected ? 'var(--mf-primary-soft)' : 'transparent',
                      borderColor: isSelected ? 'var(--mf-primary)' : 'transparent',
                      color: isSelected ? 'var(--mf-primary)' : 'var(--mf-ink)',
                    }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeCommand(cmd)}
                  >
                    <span className="mf-row" style={{ gap: '0.6rem', minWidth: 0 }}>
                      <span style={{ color: 'var(--mf-primary)', display: 'inline-flex', flexShrink: 0 }}>
                        <CategoryIcon category={cmd.category} />
                      </span>
                      <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
                        <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--mf-ink)' }}>
                          {cmd.labels[locale] ?? cmd.labels.en}
                        </span>
                        <span
                          className="mf-hint"
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {cmd.descriptions[locale] ?? cmd.descriptions.en}
                        </span>
                      </span>
                    </span>
                    <span className="mf-row" style={{ gap: '0.35rem', flexShrink: 0 }}>
                      <span className="mf-badge mf-badge-neutral">
                        {copy.categories[cmd.category]}
                      </span>
                      {cmd.shortcut && (
                        <kbd
                          style={{
                            fontFamily: 'var(--mf-mono)',
                            fontSize: '0.72rem',
                            padding: '0.12rem 0.38rem',
                            borderRadius: '5px',
                            background: 'var(--mf-surface)',
                            border: '1px solid var(--mf-border-strong)',
                            color: 'var(--mf-ink-muted)',
                          }}
                        >
                          {cmd.shortcut}
                        </kbd>
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div
            className="mf-row-between mf-hint"
            style={{
              marginTop: '0.7rem',
              paddingTop: '0.55rem',
              borderTop: '1px solid var(--mf-border)',
            }}
          >
            <span>{copy.footerHint}</span>
            <span>Ctrl+K / ⌘K</span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
