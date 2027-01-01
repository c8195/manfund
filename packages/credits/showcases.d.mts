export const SHOWCASE_SLUG_RE: RegExp;
export const ALLOWED_PREFERRED_CONTACTS: Set<string>;
export const ALLOWED_LEAD_STATUSES: Set<string>;

export class ShowcaseValidationError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, extra?: Record<string, unknown>);
}

export interface ValidatedShowcasePageInput {
  slug: string;
  title: string;
  bodyMarkdown: string;
  bodyHtml: string;
  published: boolean;
  leadFormEnabled: boolean;
  leadFormTitle: string;
  leadFormDescription: string;
  leadButtonText: string;
}

export interface ValidatedLeadSubmissionInput {
  contactConsent: true;
  message: string;
  preferredContact: 'IN_APP' | 'EMAIL';
}

export interface ValidatedLeadStatusInput {
  status: 'NEW' | 'REVIEWED' | 'ARCHIVED';
}

export function validateShowcasePageInput(
  input?: Record<string, unknown>,
  options?: { existing?: Record<string, unknown> | null },
): ValidatedShowcasePageInput;

export function validateLeadSubmissionInput(
  input?: Record<string, unknown>,
): ValidatedLeadSubmissionInput;

export function validateLeadStatusInput(
  input?: Record<string, unknown>,
): ValidatedLeadStatusInput;
