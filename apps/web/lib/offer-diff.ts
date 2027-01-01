import { computeLineDiff, type DiffLine } from './text-diff.ts';

export interface OfferCompensationComparison {
  advertised: {
    status: string;
    currency: string | null;
    min: number | null;
    max: number | null;
    basis: string | null;
  };
  negotiated: {
    status: string;
    currency: string | null;
    amount: number | null;
    basis: string | null;
  };
  variance: string;
}

export interface OfferDraftSnapshot {
  payStatus: string;
  currency: string;
  amount: string;
  payBasis: string;
  dutiesSummary: string;
  termsText: string;
  localDeadline: string;
  deadlineTimezone: string;
}

export interface OfferServerVersionSnapshot {
  negotiated_pay_status: string;
  negotiated_currency: string | null;
  negotiated_amount: string | null;
  negotiated_pay_basis: string | null;
  duties_summary: string;
  terms_text: string;
  local_deadline: string | null;
  deadline_timezone: string | null;
}

export interface OfferFieldDiff {
  field: string;
  label: string;
  serverValue: string;
  draftValue: string;
}

export interface OfferDraftDiffResult {
  hasChanges: boolean;
  fieldDiffs: OfferFieldDiff[];
  dutiesLineDiff: DiffLine[];
  termsLineDiff: DiffLine[];
}

export function formatOfferCompensation(comparison: OfferCompensationComparison | null | undefined): {
  advertised: string;
  negotiated: string;
} | null {
  if (!comparison) return null;
  const adv = comparison.advertised;
  const neg = comparison.negotiated;
  const formatBasisSuffix = (basis: string | null | undefined) => {
    const clean = String(basis ?? '').trim();
    return clean ? ` / ${clean}` : '';
  };
  const advText = adv.status === 'UNPAID'
    ? 'Unpaid / credit'
    : adv.min != null && adv.max != null
      ? `${adv.currency ?? ''} ${adv.min} – ${adv.max}${formatBasisSuffix(adv.basis)}`.trim()
      : adv.min != null
        ? `${adv.currency ?? ''} ≥ ${adv.min}${formatBasisSuffix(adv.basis)}`.trim()
        : adv.max != null
          ? `${adv.currency ?? ''} ≤ ${adv.max}${formatBasisSuffix(adv.basis)}`.trim()
          : `${adv.currency ?? ''} unspecified${formatBasisSuffix(adv.basis)}`.trim();
  const negText = neg.status === 'UNPAID'
    ? 'Unpaid / credit'
    : `${neg.currency ?? ''} ${neg.amount != null ? neg.amount : 'unspecified'}${formatBasisSuffix(neg.basis)}`.trim();
  return { advertised: advText, negotiated: negText };
}

function normalizeAmount(raw: string | null | undefined): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const n = Number(s);
  return Number.isFinite(n) ? n.toFixed(2) : s;
}

/**
 * Compares the latest saved server revision against the user's unsaved draft text
 * after a 412 STALE_VERSION conflict so the UI preserves draft text and shows differences.
 */
export function diffOfferDraft(
  serverVersion: OfferServerVersionSnapshot,
  draft: OfferDraftSnapshot,
): OfferDraftDiffResult {
  const fieldDiffs: OfferFieldDiff[] = [];
  const serverPay = String(serverVersion.negotiated_pay_status ?? '').trim().toUpperCase();
  const draftPay = String(draft.payStatus ?? '').trim().toUpperCase();
  if (serverPay !== draftPay) {
    fieldDiffs.push({
      field: 'payStatus',
      label: 'Pay status',
      serverValue: serverPay || '(none)',
      draftValue: draftPay || '(none)',
    });
  }

  const serverCurr = serverPay === 'PAID' ? String(serverVersion.negotiated_currency ?? '').trim().toUpperCase() : '—';
  const draftCurr = draftPay === 'PAID' ? String(draft.currency ?? '').trim().toUpperCase() : '—';
  if (serverCurr !== draftCurr) {
    fieldDiffs.push({
      field: 'currency',
      label: 'Currency',
      serverValue: serverCurr || '(none)',
      draftValue: draftCurr || '(none)',
    });
  }

  const serverAmt = serverPay === 'PAID' ? normalizeAmount(serverVersion.negotiated_amount) : '—';
  const draftAmt = draftPay === 'PAID' ? normalizeAmount(draft.amount) : '—';
  if (serverAmt !== draftAmt) {
    fieldDiffs.push({
      field: 'amount',
      label: 'Amount',
      serverValue: serverAmt || '(none)',
      draftValue: draftAmt || '(none)',
    });
  }

  const serverBasis = serverPay === 'PAID' ? String(serverVersion.negotiated_pay_basis ?? '').trim().toUpperCase() : '—';
  const draftBasis = draftPay === 'PAID' ? String(draft.payBasis ?? '').trim().toUpperCase() : '—';
  if (serverBasis !== draftBasis) {
    fieldDiffs.push({
      field: 'payBasis',
      label: 'Pay basis',
      serverValue: serverBasis || '(none)',
      draftValue: draftBasis || '(none)',
    });
  }

  const serverDl = String(serverVersion.local_deadline ?? '').trim();
  const draftDl = String(draft.localDeadline ?? '').trim();
  if (serverDl !== draftDl) {
    fieldDiffs.push({
      field: 'localDeadline',
      label: 'Local deadline',
      serverValue: serverDl || '(none)',
      draftValue: draftDl || '(none)',
    });
  }

  const serverTz = String(serverVersion.deadline_timezone ?? '').trim();
  const draftTz = String(draft.deadlineTimezone ?? '').trim();
  if (serverTz !== draftTz) {
    fieldDiffs.push({
      field: 'deadlineTimezone',
      label: 'Timezone',
      serverValue: serverTz || '(none)',
      draftValue: draftTz || '(none)',
    });
  }

  const dutiesLineDiff = computeLineDiff(
    String(serverVersion.duties_summary ?? ''),
    String(draft.dutiesSummary ?? ''),
  );
  const termsLineDiff = computeLineDiff(
    String(serverVersion.terms_text ?? ''),
    String(draft.termsText ?? ''),
  );

  const hasTextChange =
    dutiesLineDiff.some((l) => l.kind !== 'context') ||
    termsLineDiff.some((l) => l.kind !== 'context');

  return {
    hasChanges: fieldDiffs.length > 0 || hasTextChange,
    fieldDiffs,
    dutiesLineDiff,
    termsLineDiff,
  };
}
