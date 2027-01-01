'use client';

import { useMemo } from 'react';
import { useI18n, type Locale } from '../lib/i18n';
import { computeLineDiff, summarizeLineDiff } from '../lib/text-diff';

const DIFF_COPY: Record<
  Locale,
  {
    regionLabel: string;
    addedLabel: string;
    removedLabel: string;
    unchangedLabel: string;
    noDiff: string;
    emptyLine: string;
  }
> = {
  en: {
    regionLabel: 'Text revision differences',
    addedLabel: 'added',
    removedLabel: 'removed',
    unchangedLabel: 'unchanged',
    noDiff: 'No differences between these revisions.',
    emptyLine: '(empty line)',
  },
  hi: {
    regionLabel: 'पाठ संशोधन अंतर',
    addedLabel: 'जोड़ा गया',
    removedLabel: 'हटाया गया',
    unchangedLabel: 'अपरिवर्तित',
    noDiff: 'इन संशोधनों के बीच कोई अंतर नहीं है।',
    emptyLine: '(रिक्त पंक्ति)',
  },
  te: {
    regionLabel: 'పాఠ్య సవరణ తేడాలు',
    addedLabel: 'జోడించబడింది',
    removedLabel: 'తొలగించబడింది',
    unchangedLabel: 'మారనిది',
    noDiff: 'ఈ సవరణల మధ్య తేడాలు లేవు.',
    emptyLine: '(ఖాళీ లైన్)',
  },
  ta: {
    regionLabel: 'உரைத் திருத்த வேறுபாடுகள்',
    addedLabel: 'சேர்க்கப்பட்டது',
    removedLabel: 'நீக்கப்பட்டது',
    unchangedLabel: 'மாறாதது',
    noDiff: 'இந்தத் திருத்தங்களுக்கு இடையில் வேறுபாடுகள் இல்லை.',
    emptyLine: '(காலி வரி)',
  },
};

export function TextDiffViewer({
  before,
  after,
  beforeLabel,
  afterLabel,
  compact = false,
  className = '',
}: {
  before: string;
  after: string;
  beforeLabel?: string;
  afterLabel?: string;
  compact?: boolean;
  className?: string;
}) {
  const { locale } = useI18n();
  const c = DIFF_COPY[locale] ?? DIFF_COPY.en;

  const lines = useMemo(() => computeLineDiff(before, after), [before, after]);
  const summary = useMemo(() => summarizeLineDiff(lines), [lines]);
  const hasChanges = summary.added > 0 || summary.removed > 0;

  return (
    <div
      className={`mf-card-subtle mf-stack-sm mf-diff-viewer ${className}`.trim()}
      role="region"
      aria-label={c.regionLabel}
      data-testid="text-diff-viewer"
      style={{ padding: compact ? '0.55rem 0.65rem' : '0.75rem 0.9rem' }}
    >
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem', fontSize: '0.78rem' }}>
        {(beforeLabel || afterLabel) && (
          <span className="mf-muted">
            {beforeLabel ?? 'Before'} → {afterLabel ?? 'After'}
          </span>
        )}
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          <span style={{ color: 'var(--mf-primary)', fontWeight: 600 }}>
            +{summary.added} {c.addedLabel}
          </span>
          <span style={{ color: 'var(--mf-danger)', fontWeight: 600 }}>
            -{summary.removed} {c.removedLabel}
          </span>
          <span className="mf-hint">
            {summary.unchanged} {c.unchangedLabel}
          </span>
        </div>
      </div>

      {!hasChanges ? (
        <p className="mf-hint" style={{ margin: 0 }}>{c.noDiff}</p>
      ) : (
        <div
          className="mf-mono"
          style={{
            border: '1px solid var(--mf-border)',
            borderRadius: 'var(--mf-radius-xs)',
            overflowX: 'auto',
            fontSize: compact ? '0.76rem' : '0.8rem',
            lineHeight: 1.5,
            background: 'var(--mf-surface)',
          }}
        >
          {lines.map((line, idx) => {
            const isAdd = line.kind === 'added';
            const isRem = line.kind === 'removed';
            const prefix = isAdd ? '+' : isRem ? '-' : ' ';
            const bg = isAdd
              ? 'var(--mf-primary-soft)'
              : isRem
                ? 'var(--mf-danger-soft)'
                : 'transparent';
            const ink = isAdd
              ? 'var(--mf-primary-soft-ink, var(--mf-primary))'
              : isRem
                ? 'var(--mf-danger-soft-ink, var(--mf-danger))'
                : 'var(--mf-ink)';

            return (
              <div
                key={`${line.kind}-${line.oldLine ?? 'x'}-${line.newLine ?? 'y'}-${idx}`}
                data-diff-kind={line.kind}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '2.5rem 2.5rem 1.25rem minmax(0, 1fr)',
                  gap: '0.25rem',
                  padding: '0.12rem 0.5rem',
                  background: bg,
                  color: ink,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                <span className="mf-hint" style={{ userSelect: 'none', textAlign: 'right' }}>
                  {line.oldLine ?? ''}
                </span>
                <span className="mf-hint" style={{ userSelect: 'none', textAlign: 'right' }}>
                  {line.newLine ?? ''}
                </span>
                <span aria-hidden="true" style={{ userSelect: 'none', fontWeight: 700 }}>
                  {prefix}
                </span>
                <span>
                  {isAdd || isRem ? (
                    <span className="mf-sr-only">
                      {isAdd ? `${c.addedLabel}: ` : `${c.removedLabel}: `}
                    </span>
                  ) : null}
                  {line.text.length > 0 ? line.text : <span className="mf-hint">{c.emptyLine}</span>}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
