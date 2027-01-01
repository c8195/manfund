'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Keyboard, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isEditableTarget } from '../lib/commands';
import { useI18n, type Locale } from '../lib/i18n';

export const OPEN_SHORTCUTS_EVENT = 'mf-open-shortcuts';

interface ShortcutRow {
  keys: string[];
  label: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutRow[];
}

const SHORTCUTS_COPY: Record<
  Locale,
  {
    title: string;
    description: string;
    closeLabel: string;
    groups: ShortcutGroup[];
    footerNote: string;
  }
> = {
  en: {
    title: 'Keyboard shortcuts',
    description: 'Navigate MAN-FUND quickly without leaving the keyboard.',
    closeLabel: 'Close shortcuts dialog',
    groups: [
      {
        title: 'Global',
        items: [
          { keys: ['Ctrl / ⌘', 'K'], label: 'Open Command Palette' },
          { keys: ['?'], label: 'Toggle Keyboard Shortcuts help' },
          { keys: ['Esc'], label: 'Close active modal, popover, or tooltip' },
        ],
      },
      {
        title: 'Command Palette',
        items: [
          { keys: ['↑', '↓'], label: 'Move selection up or down' },
          { keys: ['Home', 'End'], label: 'Jump to first or last command' },
          { keys: ['Enter'], label: 'Run selected command' },
        ],
      },
      {
        title: 'Dashboard & Lists',
        items: [
          { keys: ['Tab'], label: 'Move focus across widgets and actions' },
          { keys: ['Enter / Space'], label: 'Reorder widgets or toggle visibility' },
        ],
      },
    ],
    footerNote: 'Single-key shortcuts like ? are paused while typing in inputs, textareas, or editors.',
  },
  hi: {
    title: 'कीबोर्ड शॉर्टकट',
    description: 'कीबोर्ड छोड़े बिना MAN-FUND में तेज़ी से नेविगेट करें।',
    closeLabel: 'शॉर्टकट संवाद बंद करें',
    groups: [
      {
        title: 'वैश्विक',
        items: [
          { keys: ['Ctrl / ⌘', 'K'], label: 'कमांड पैलेट खोलें' },
          { keys: ['?'], label: 'कीबोर्ड शॉर्टकट सहायता टॉगल करें' },
          { keys: ['Esc'], label: 'सक्रिय मॉडल, पॉपओवर या टूलटिप बंद करें' },
        ],
      },
      {
        title: 'कमांड पैलेट',
        items: [
          { keys: ['↑', '↓'], label: 'चयन ऊपर या नीचे ले जाएँ' },
          { keys: ['Home', 'End'], label: 'पहले या अंतिम कमांड पर जाएँ' },
          { keys: ['Enter'], label: 'चयनित कमांड चलाएँ' },
        ],
      },
      {
        title: 'डैशबोर्ड व सूचियाँ',
        items: [
          { keys: ['Tab'], label: 'विजेट और क्रियाओं के बीच फ़ोकस बदलें' },
          { keys: ['Enter / Space'], label: 'विजेट क्रम बदलें या दृश्यता टॉगल करें' },
        ],
      },
    ],
    footerNote: 'इनपुट, टेक्स्टएरिया या एडिटर में टाइप करते समय ? जैसे सिंगल-की शॉर्टकट स्वतः रुक जाते हैं।',
  },
  te: {
    title: 'కీబోర్డ్ షార్ట్‌కట్‌లు',
    description: 'కీబోర్డ్ వదలకుండా MAN-FUND లో వేగంగా నావిగేట్ చేయండి.',
    closeLabel: 'షార్ట్‌కట్ డైలాగ్ మూసివేయండి',
    groups: [
      {
        title: 'గ్లోబల్',
        items: [
          { keys: ['Ctrl / ⌘', 'K'], label: 'కమాండ్ ప్యాలెట్ తెరవండి' },
          { keys: ['?'], label: 'కీబోర్డ్ షార్ట్‌కట్ల సహాయాన్ని చూపండి' },
          { keys: ['Esc'], label: 'యాక్టివ్ మోడల్, పాప్‌ఓవర్ లేదా టూల్‌టిప్ మూసివేయండి' },
        ],
      },
      {
        title: 'కమాండ్ ప్యాలెట్',
        items: [
          { keys: ['↑', '↓'], label: 'ఎంపికను పైకి లేదా కిందకు జరపండి' },
          { keys: ['Home', 'End'], label: 'మొదటి లేదా చివరి కమాండ్‌కు వెళ్లండి' },
          { keys: ['Enter'], label: 'ఎంచుకున్న కమాండ్‌ను అమలు చేయండి' },
        ],
      },
      {
        title: 'డ్యాష్‌బోర్డ్ & జాబితాలు',
        items: [
          { keys: ['Tab'], label: 'విడ్జెట్లు మరియు చర్యల మధ్య ఫోకస్ మార్చండి' },
          { keys: ['Enter / Space'], label: 'విడ్జెట్లను క్రమం మార్చండి లేదా చూపించు/దాచు' },
        ],
      },
    ],
    footerNote: 'ఇన్‌పుట్‌లు, టెక్స్ట్‌ఏరియాలు లేదా ఎడిటర్‌లలో టైప్ చేసేటప్పుడు ? వంటి సింగిల్-కీ షార్ట్‌కట్‌లు విరామం పొందుతాయి.',
  },
  ta: {
    title: 'விசைப்பலகை குறுக்குவழிகள்',
    description: 'விசைப்பலகையை விடாமல் MAN-FUND இல் விரைவாகச் செல்லுங்கள்.',
    closeLabel: 'குறுக்குவழி உரையாடலை மூடு',
    groups: [
      {
        title: 'உலகளாவியவை',
        items: [
          { keys: ['Ctrl / ⌘', 'K'], label: 'கட்டளைப் பலகையைத் திற' },
          { keys: ['?'], label: 'விசைப்பலகை குறுக்குவழி உதவியை நிலைமாற்று' },
          { keys: ['Esc'], label: 'திறந்த உரையாடல் அல்லது கருவிக்குறிப்பை மூடு' },
        ],
      },
      {
        title: 'கட்டளைப் பலகை',
        items: [
          { keys: ['↑', '↓'], label: 'தேர்வை மேலே அல்லது கீழே நகர்த்து' },
          { keys: ['Home', 'End'], label: 'முதல் அல்லது கடைசி கட்டளைக்குச் செல்' },
          { keys: ['Enter'], label: 'தேர்ந்தெடுத்த கட்டளையை இயக்கு' },
        ],
      },
      {
        title: 'டாஷ்போர்டு & பட்டியல்கள்',
        items: [
          { keys: ['Tab'], label: 'விட்ஜெட்கள் மற்றும் செயல்களுக்கு இடையே கவனத்தை நகர்த்து' },
          { keys: ['Enter / Space'], label: 'விட்ஜெட் வரிசையை மாற்று அல்லது மறை/காட்டு' },
        ],
      },
    ],
    footerNote: 'உள்ளீட்டுப் பெட்டிகள் அல்லது திருத்திகளில் தட்டச்சு செய்யும்போது ? போன்ற ஒற்றை-விசை குறுக்குவழிகள் இடைநிறுத்தப்படும்.',
  },
};

export function ShortcutsDialog() {
  const { locale } = useI18n();
  const copy = SHORTCUTS_COPY[locale] ?? SHORTCUTS_COPY.en;
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const isQuestionMark = event.key === '?' || (event.key === '/' && event.shiftKey);
      if (!isQuestionMark) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      setOpen((prev) => !prev);
    }

    function handleOpenEvent() {
      setOpen(true);
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener(OPEN_SHORTCUTS_EVENT, handleOpenEvent);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener(OPEN_SHORTCUTS_EVENT, handleOpenEvent);
    };
  }, []);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="mf-dialog-overlay" />
        <DialogPrimitive.Content
          className="mf-dialog-content mf-shortcuts-dialog"
          data-testid="shortcuts-dialog"
          style={{
            background: 'var(--mf-surface)',
            color: 'var(--mf-ink)',
            borderColor: 'var(--mf-border-strong)',
          }}
        >
          <div className="mf-row-between" style={{ marginBottom: '0.9rem' }}>
            <div className="mf-row" style={{ gap: '0.55rem' }}>
              <Keyboard size={18} style={{ color: 'var(--mf-primary)' }} aria-hidden="true" />
              <div>
                <DialogPrimitive.Title className="mf-h2" style={{ margin: 0 }}>
                  {copy.title}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="mf-muted" style={{ margin: '0.15rem 0 0' }}>
                  {copy.description}
                </DialogPrimitive.Description>
              </div>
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

          <div className="mf-stack" style={{ gap: '1rem' }}>
            {copy.groups.map((group) => (
              <section key={group.title} className="mf-stack-sm">
                <h3
                  className="mf-eyebrow"
                  style={{ margin: 0, color: 'var(--mf-ink-muted)' }}
                >
                  {group.title}
                </h3>
                <div
                  className="mf-card-subtle mf-stack-sm"
                  style={{
                    background: 'var(--mf-surface-subtle)',
                    border: '1px solid var(--mf-border)',
                    borderRadius: 'var(--mf-radius-sm)',
                    padding: '0.65rem 0.85rem',
                  }}
                >
                  {group.items.map((item) => (
                    <div
                      key={item.label}
                      className="mf-row-between"
                      style={{
                        gap: '0.75rem',
                        padding: '0.28rem 0',
                      }}
                    >
                      <span style={{ fontSize: '0.88rem', color: 'var(--mf-ink)' }}>
                        {item.label}
                      </span>
                      <span className="mf-row" style={{ gap: '0.3rem', flexShrink: 0 }}>
                        {item.keys.map((keyLabel) => (
                          <kbd
                            key={keyLabel}
                            className="mf-kbd"
                            style={{
                              fontFamily: 'var(--mf-mono)',
                              fontSize: '0.75rem',
                              fontWeight: 600,
                              padding: '0.18rem 0.48rem',
                              borderRadius: '6px',
                              background: 'var(--mf-surface)',
                              color: 'var(--mf-ink)',
                              border: '1px solid var(--mf-border-strong)',
                            }}
                          >
                            {keyLabel}
                          </kbd>
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>

          <p
            className="mf-hint"
            style={{
              margin: '1rem 0 0',
              paddingTop: '0.75rem',
              borderTop: '1px solid var(--mf-border)',
            }}
          >
            {copy.footerNote}
          </p>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
