import { createHash } from 'node:crypto';

export const ENGAGEMENT_TYPES = Object.freeze(['EMPLOYEE', 'CONTRACT', 'FREELANCE', 'INTERNSHIP', 'VOLUNTEER']);
export const PAY_STATUSES = Object.freeze(['PAID', 'UNPAID']);
export const PAY_BASES = Object.freeze(['HOUR', 'DAY', 'WEEK', 'MONTH', 'PROJECT']);

/**
 * Computes canonical SHA-256 hash over offer terms for exact-version acceptance (MF-092 / MF-093).
 * Clean-room pattern inspired by Documenso/DocuSeal (AGPL-3.0, zero code copied).
 */
export function computeTermsHash({
  engagementType,
  payStatus,
  currency,
  amount,
  payBasis,
  compensationPeriod,
  dutiesSummary,
  termsText,
}) {
  const canonical = JSON.stringify({
    engagementType: String(engagementType || '').trim(),
    payStatus: String(payStatus || '').trim(),
    currency: payStatus === 'PAID' ? String(currency || '').trim().toUpperCase() : null,
    amount: payStatus === 'PAID' ? Number(amount).toFixed(2) : null,
    payBasis: payStatus === 'PAID' ? String(payBasis || '').trim() : null,
    compensationPeriod: compensationPeriod ? String(compensationPeriod).trim() : null,
    dutiesSummary: String(dutiesSummary || '').trim(),
    termsText: String(termsText || '').trim(),
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function validateOfferDraft(input) {
  const engagementType = String(input?.engagementType || '').trim().toUpperCase();
  if (!ENGAGEMENT_TYPES.includes(engagementType)) throw new Error('INVALID_ENGAGEMENT_TYPE');

  const payStatus = String(input?.payStatus || '').trim().toUpperCase();
  if (!PAY_STATUSES.includes(payStatus)) throw new Error('INVALID_PAY_STATUS');

  let currency = null;
  let amount = null;
  let payBasis = null;
  if (payStatus === 'PAID') {
    currency = String(input?.currency || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error('INVALID_CURRENCY');
    amount = Number(input?.amount);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('INVALID_AMOUNT');
    payBasis = String(input?.payBasis || '').trim().toUpperCase();
    if (!PAY_BASES.includes(payBasis)) throw new Error('INVALID_PAY_BASIS');
  }

  const compensationPeriod = input?.compensationPeriod ? String(input.compensationPeriod).trim().slice(0, 120) : null;
  const dutiesSummary = String(input?.dutiesSummary || '').trim();
  if (dutiesSummary.length < 1 || dutiesSummary.length > 2000) throw new Error('INVALID_DUTIES');
  const termsText = String(input?.termsText || '').trim();
  if (termsText.length < 10 || termsText.length > 8000) throw new Error('INVALID_TERMS');

  const deadline = parseOnboardingDeadline(input);
  const termsHash = computeTermsHash({
    engagementType, payStatus, currency, amount, payBasis, compensationPeriod, dutiesSummary, termsText,
  });

  return {
    engagementType,
    payStatus,
    currency,
    amount,
    payBasis,
    compensationPeriod,
    dutiesSummary,
    termsText,
    termsHash,
    ...deadline,
  };
}

const LOCAL_DT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function readZonedWallParts(epochMs, formatter) {
  const parts = formatter.formatToParts(new Date(epochMs));
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second ?? 0,
  };
}

/**
 * Converts a wall-clock `datetime-local` string (`YYYY-MM-DDTHH:mm[:ss]`) in an
 * explicit IANA timezone to an authoritative UTC ISO-8601 instant.
 * Rejects invalid dates, invalid timezones, and nonexistent DST gap times.
 */
export function zonedLocalToUtcIso(localValue, timeZone) {
  const trimmedLocal = String(localValue ?? '').trim();
  const trimmedTz = String(timeZone ?? '').trim();
  const match = LOCAL_DT_RE.exec(trimmedLocal);
  if (!match) throw new Error('INVALID_LOCAL_DEADLINE');
  if (!trimmedTz) throw new Error('INVALID_TIMEZONE');

  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: trimmedTz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    throw new Error('INVALID_TIMEZONE');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  const calendarCheck = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    calendarCheck.getUTCFullYear() !== year
    || calendarCheck.getUTCMonth() !== month - 1
    || calendarCheck.getUTCDate() !== day
    || calendarCheck.getUTCHours() !== hour
    || calendarCheck.getUTCMinutes() !== minute
    || calendarCheck.getUTCSeconds() !== second
  ) {
    throw new Error('INVALID_LOCAL_DEADLINE');
  }

  const wallAsUtcMs = calendarCheck.getTime();
  let guess = wallAsUtcMs;
  for (let i = 0; i < 3; i += 1) {
    const parts = readZonedWallParts(guess, formatter);
    const renderedWallMs = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const next = wallAsUtcMs - (renderedWallMs - guess);
    if (next === guess) break;
    guess = next;
  }

  const verified = readZonedWallParts(guess, formatter);
  if (
    verified.year !== year
    || verified.month !== month
    || verified.day !== day
    || verified.hour !== hour
    || verified.minute !== minute
    || verified.second !== second
  ) {
    throw new Error('DST_NONEXISTENT_LOCAL_TIME');
  }

  return new Date(guess).toISOString();
}

/**
 * Parses explicit local deadline + IANA timezone + UTC instant (MASTER.md:100).
 * Accepts explicit `deadlineUtc` ISO string or derives it accurately from
 * `localDeadline` + `deadlineTimezone` when `deadlineUtc` is omitted.
 */
export function parseOnboardingDeadline(input) {
  const localDeadline = input?.localDeadline ? String(input.localDeadline).trim() : null;
  const deadlineTimezone = input?.deadlineTimezone ? String(input.deadlineTimezone).trim() : null;
  const rawUtc = input?.deadlineUtc ? String(input.deadlineUtc).trim() : null;
  if (!rawUtc && !localDeadline && !deadlineTimezone) {
    return { localDeadline: null, deadlineTimezone: null, deadlineUtc: null };
  }
  if (!localDeadline || !deadlineTimezone) {
    throw new Error('ONBOARDING_DEADLINE_REQUIRED');
  }
  // Verify IANA timezone validity using built-in Intl
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: deadlineTimezone });
  } catch {
    throw new Error('INVALID_TIMEZONE');
  }
  const deadlineUtc = rawUtc
    ? (() => {
        const dt = new Date(rawUtc);
        if (Number.isNaN(dt.getTime())) throw new Error('INVALID_DEADLINE');
        return dt.toISOString();
      })()
    : zonedLocalToUtcIso(localDeadline, deadlineTimezone);
  return { localDeadline, deadlineTimezone, deadlineUtc };
}

/**
 * Compares original advertised range with negotiated offer (MF-092 / T08).
 * Above-range and below-range negotiations are allowed and transparently labeled.
 */
export function compareCompensation(offer) {
  if (!offer) return null;
  const advStatus = offer.advertised_pay_status ?? offer.advertisedPayStatus;
  const negStatus = offer.negotiated_pay_status ?? offer.negotiatedPayStatus;
  const advMin = offer.advertised_min != null ? Number(offer.advertised_min) : null;
  const advMax = offer.advertised_max != null ? Number(offer.advertised_max) : null;
  const negAmt = offer.negotiated_amount != null ? Number(offer.negotiated_amount) : null;
  const advBasis = offer.advertised_pay_basis ?? offer.advertisedPayBasis ?? null;
  const negBasis = offer.negotiated_pay_basis ?? offer.negotiatedPayBasis ?? null;
  const advCurr = offer.advertised_currency ?? offer.advertisedCurrency ?? null;
  const negCurr = offer.negotiated_currency ?? offer.negotiatedCurrency ?? null;

  let variance = 'MATCHED';
  if (advStatus !== negStatus) variance = 'STATUS_CHANGED';
  else if (advStatus === 'PAID') {
    if (advCurr !== negCurr || advBasis !== negBasis) variance = 'BASIS_OR_CURRENCY_CHANGED';
    else if (negAmt == null) variance = 'RANGE_UNSPECIFIED';
    else if (advMin != null && negAmt < advMin) variance = 'BELOW_RANGE';
    else if (advMax != null && negAmt > advMax) variance = 'ABOVE_RANGE';
    else if (advMin == null && advMax == null) variance = 'RANGE_UNSPECIFIED';
    else variance = 'WITHIN_RANGE';
  }
  return {
    advertised: { status: advStatus, currency: advCurr, min: advMin, max: advMax, basis: advBasis },
    negotiated: { status: negStatus, currency: negCurr, amount: negAmt, basis: negBasis },
    variance,
  };
}

/**
 * Port interface for future e-signature provider integration (Documenso / DocuSeal / eSign).
 * Zero paid external provider is wired in B07.
 */
export function createLocalInternalAcceptanceAdapter() {
  return {
    providerId: 'MANFUND_INTERNAL',
    async recordAcceptance({ offerVersionId, termsHash, candidateId, authMethod }) {
      if (!offerVersionId || !/^[a-f0-9]{64}$/.test(termsHash || '') || !candidateId) {
        throw new Error('INVALID_ACCEPTANCE_INPUT');
      }
      return {
        provider: 'MANFUND_INTERNAL',
        certificateDigest: createHash('sha256')
          .update(`${offerVersionId}|${termsHash}|${candidateId}|${authMethod || 'SESSION'}`)
          .digest('hex'),
      };
    },
  };
}
