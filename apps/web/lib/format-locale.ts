import { resolveLocale, type Locale } from './i18n-catalog.ts';

const INTL_LOCALE_TAG: Record<Locale, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  te: 'te-IN',
  ta: 'ta-IN',
};

type PayBasisKey = 'DAY' | 'HOUR' | 'WEEK' | 'MONTH' | 'PROJECT';

const PAY_COPY: Record<
  Locale,
  {
    unpaid: string;
    paid: string;
    basis: Record<PayBasisKey, string>;
  }
> = {
  en: {
    unpaid: 'Unpaid',
    paid: 'Paid',
    basis: {
      DAY: 'day',
      HOUR: 'hour',
      WEEK: 'week',
      MONTH: 'month',
      PROJECT: 'project',
    },
  },
  hi: {
    unpaid: 'अवैतनिक',
    paid: 'सवैतनिक',
    basis: {
      DAY: 'दिन',
      HOUR: 'घंटा',
      WEEK: 'सप्ताह',
      MONTH: 'माह',
      PROJECT: 'प्रोजेक्ट',
    },
  },
  te: {
    unpaid: 'వేతనం లేనిది',
    paid: 'వేతనంతో',
    basis: {
      DAY: 'రోజు',
      HOUR: 'గంట',
      WEEK: 'వారం',
      MONTH: 'నెల',
      PROJECT: 'ప్రాజెక్ట్',
    },
  },
  ta: {
    unpaid: 'ஊதியமற்றது',
    paid: 'ஊதியத்துடன்',
    basis: {
      DAY: 'நாள்',
      HOUR: 'மணி',
      WEEK: 'வாரம்',
      MONTH: 'மாதம்',
      PROJECT: 'திட்டம்',
    },
  },
};

export interface PayRangeInput {
  payStatus?: string | null;
  engagementType?: string | null;
  currency?: string | null;
  amountMin?: number | null;
  amountMax?: number | null;
  payBasis?: string | null;
}

function getTag(locale: Locale): string {
  return INTL_LOCALE_TAG[resolveLocale(locale)];
}

export function formatLocaleDate(
  value: string | number | Date | null | undefined,
  locale: Locale = 'en',
  options?: Intl.DateTimeFormatOptions,
): string {
  if (value === null || value === undefined || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(
    getTag(locale),
    options ?? { dateStyle: 'medium', timeZone: 'UTC' },
  ).format(date);
}

export function formatLocaleDateTime(
  value: string | number | Date | null | undefined,
  locale: Locale = 'en',
  options?: Intl.DateTimeFormatOptions,
): string {
  if (value === null || value === undefined || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(
    getTag(locale),
    options ?? { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' },
  ).format(date);
}

export function formatLocaleNumber(
  value: number | null | undefined,
  locale: Locale = 'en',
  options?: Intl.NumberFormatOptions,
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return new Intl.NumberFormat(getTag(locale), options).format(value);
}

export function formatLocaleCurrency(
  amount: number | null | undefined,
  currency: string | null | undefined = 'INR',
  locale: Locale = 'en',
  options?: Intl.NumberFormatOptions,
): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '';
  const normalizedCurrency =
    typeof currency === 'string' && /^[A-Za-z]{3}$/.test(currency.trim())
      ? currency.trim().toUpperCase()
      : 'INR';
  const tag = getTag(locale);
  try {
    return new Intl.NumberFormat(tag, {
      style: 'currency',
      currency: normalizedCurrency,
      maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      ...options,
    }).format(amount);
  } catch {
    return `${normalizedCurrency} ${formatLocaleNumber(amount, locale)}`;
  }
}

export function formatPayRange(input: PayRangeInput, locale: Locale = 'en'): string {
  const loc = resolveLocale(locale);
  const copy = PAY_COPY[loc];
  const payStatus = typeof input.payStatus === 'string' ? input.payStatus.trim().toUpperCase() : '';
  const engagementType = typeof input.engagementType === 'string' ? input.engagementType.trim() : '';

  if (payStatus === 'UNPAID') {
    return engagementType ? `${copy.unpaid} · ${engagementType}` : copy.unpaid;
  }

  const hasMin = typeof input.amountMin === 'number' && Number.isFinite(input.amountMin);
  const hasMax = typeof input.amountMax === 'number' && Number.isFinite(input.amountMax);
  const currency = input.currency ?? 'INR';

  let amountPart = '';
  if (hasMin && hasMax) {
    const min = input.amountMin as number;
    const max = input.amountMax as number;
    amountPart = min === max
      ? formatLocaleCurrency(min, currency, loc)
      : `${formatLocaleCurrency(min, currency, loc)}–${formatLocaleCurrency(max, currency, loc)}`;
  } else if (hasMin) {
    amountPart = formatLocaleCurrency(input.amountMin as number, currency, loc);
  } else if (hasMax) {
    amountPart = formatLocaleCurrency(input.amountMax as number, currency, loc);
  }

  if (!amountPart) {
    if (payStatus === 'PAID') {
      return engagementType ? `${copy.paid} · ${engagementType}` : copy.paid;
    }
    return engagementType;
  }

  const rawBasis = typeof input.payBasis === 'string' ? input.payBasis.trim().toUpperCase() : '';
  const basisLabel =
    rawBasis === 'DAY' || rawBasis === 'HOUR' || rawBasis === 'WEEK' || rawBasis === 'MONTH' || rawBasis === 'PROJECT'
      ? copy.basis[rawBasis]
      : rawBasis
        ? rawBasis.toLowerCase()
        : '';

  return basisLabel ? `${amountPart} / ${basisLabel}` : amountPart;
}
