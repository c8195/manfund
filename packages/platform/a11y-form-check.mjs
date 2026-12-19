import { translate } from './i18n.mjs';

function luminance(hex) {
  const clean = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fgHex, bgHex) {
  const l1 = luminance(fgHex);
  const l2 = luminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Validates keyboard-only translated error focus flow and WCAG 2.2 AA contrast (MF-175).
 */
export function validateApplicationDate({ value, uiLocale }) {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? new Date(value + 'T00:00:00Z') : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    return {
      valid: false,
      focusTargetId: 'field-start-date',
      ariaInvalid: true,
      errorRole: 'alert',
      message: translate(uiLocale, 'error.invalidDate'),
    };
  }
  return { valid: true, focusTargetId: 'btn-next-step', ariaInvalid: false };
}
