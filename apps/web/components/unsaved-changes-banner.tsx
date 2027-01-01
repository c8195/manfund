'use client';

import { AlertTriangle, RotateCcw } from 'lucide-react';
import { useI18n, type Locale } from '../lib/i18n';

const BANNER_COPY: Record<
  Locale,
  {
    title: string;
    body: string;
    discard: string;
  }
> = {
  en: {
    title: 'Unsaved changes',
    body: 'You have unsaved edits. Save your changes before leaving this page.',
    discard: 'Discard edits',
  },
  hi: {
    title: 'असहेजे गए बदलाव',
    body: 'आपके पास असहेजे गए संपादन हैं। इस पृष्ठ को छोड़ने से पहले अपने बदलाव सहेजें।',
    discard: 'संपादन छोड़ें',
  },
  te: {
    title: 'సేవ్ చేయని మార్పులు',
    body: 'మీ వద్ద సేవ్ చేయని మార్పులు ఉన్నాయి. ఈ పేజీ నుండి వెళ్ళే ముందు వాటిని సేవ్ చేయండి.',
    discard: 'మార్పులు వదిలివేయండి',
  },
  ta: {
    title: 'சேமிக்கப்படாத மாற்றங்கள்',
    body: 'உங்களிடம் சேமிக்கப்படாத திருத்தங்கள் உள்ளன. இந்தப் பக்கத்தை விட்டுச் செல்லும் முன் சேமிக்கவும்.',
    discard: 'திருத்தங்களைக் கைவிடு',
  },
};

export function UnsavedChangesBanner({
  isDirty,
  message,
  onDiscard,
  discardLabel,
  className = '',
}: {
  isDirty: boolean;
  message?: string;
  onDiscard?: () => void;
  discardLabel?: string;
  className?: string;
}) {
  const { locale } = useI18n();
  if (!isDirty) return null;

  const copy = BANNER_COPY[locale] ?? BANNER_COPY.en;

  return (
    <div
      className={`mf-alert mf-alert-warning mf-unsaved-banner ${className}`.trim()}
      role="status"
      aria-live="polite"
      data-testid="unsaved-changes-banner"
    >
      <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
      <div className="mf-row-between" style={{ flex: 1, flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <strong>{copy.title}:</strong> {message ?? copy.body}
        </div>
        {onDiscard && (
          <button
            type="button"
            className="mf-btn mf-btn-secondary mf-btn-sm"
            onClick={onDiscard}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>{discardLabel ?? copy.discard}</span>
          </button>
        )}
      </div>
    </div>
  );
}
