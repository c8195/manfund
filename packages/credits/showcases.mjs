import { renderArticleMarkdown, stripBidiChars } from '../platform/markdown-safe.mjs';

export const SHOWCASE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
export const ALLOWED_PREFERRED_CONTACTS = new Set(['IN_APP', 'EMAIL']);
export const ALLOWED_LEAD_STATUSES = new Set(['NEW', 'REVIEWED', 'ARCHIVED']);

export class ShowcaseValidationError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.name = 'ShowcaseValidationError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function parseBooleanOption(raw, fallback, errorCode) {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw === 'boolean') return raw;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new ShowcaseValidationError(400, errorCode);
}

/**
 * Validates and sanitizes an organization showcase page draft/publish payload.
 * Mirrors Forem OrganizationLeadForm bounds (title <= 150, description <= 500, buttonText <= 40)
 * and renders bodyMarkdown through the fail-closed AST Markdown sanitizer.
 */
export function validateShowcasePageInput(input = {}, { existing = null } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ShowcaseValidationError(400, 'INVALID_REQUEST');
  }

  let slug;
  if (input.slug !== undefined && input.slug !== null) {
    if (typeof input.slug !== 'string') {
      throw new ShowcaseValidationError(400, 'INVALID_SLUG');
    }
    slug = stripBidiChars(input.slug).trim().toLowerCase();
    if (!SHOWCASE_SLUG_RE.test(slug)) {
      throw new ShowcaseValidationError(400, 'INVALID_SLUG');
    }
  } else if (existing?.slug) {
    slug = stripBidiChars(String(existing.slug)).trim().toLowerCase();
    if (!SHOWCASE_SLUG_RE.test(slug)) {
      throw new ShowcaseValidationError(400, 'INVALID_SLUG');
    }
  } else {
    throw new ShowcaseValidationError(400, 'INVALID_SLUG');
  }

  const rawTitle = input.title !== undefined ? input.title : existing?.title;
  if (typeof rawTitle !== 'string') {
    throw new ShowcaseValidationError(400, 'INVALID_TITLE');
  }
  const title = stripBidiChars(rawTitle).trim();
  if (title.length < 2 || title.length > 120) {
    throw new ShowcaseValidationError(400, 'INVALID_TITLE');
  }

  const rawBody = input.bodyMarkdown !== undefined
    ? input.bodyMarkdown
    : (existing?.body_markdown ?? existing?.bodyMarkdown ?? '');
  if (typeof rawBody !== 'string') {
    throw new ShowcaseValidationError(400, 'INVALID_BODY');
  }
  const bodyMarkdown = stripBidiChars(rawBody);
  if (bodyMarkdown.length > 100_000) {
    throw new ShowcaseValidationError(400, 'INVALID_BODY');
  }
  const rendered = renderArticleMarkdown(bodyMarkdown);
  const bodyHtml = rendered.html;

  const published = parseBooleanOption(
    input.published,
    existing ? Boolean(existing.published) : false,
    'INVALID_PUBLISHED',
  );

  const leadFormEnabled = parseBooleanOption(
    input.leadFormEnabled,
    existing ? Boolean(existing.lead_form_enabled ?? existing.leadFormEnabled ?? true) : true,
    'INVALID_LEAD_FORM_ENABLED',
  );

  const rawLeadFormTitle = input.leadFormTitle !== undefined
    ? input.leadFormTitle
    : (existing?.lead_form_title ?? existing?.leadFormTitle ?? 'Get in touch');
  if (typeof rawLeadFormTitle !== 'string') {
    throw new ShowcaseValidationError(400, 'INVALID_LEAD_FORM_TITLE');
  }
  const leadFormTitle = stripBidiChars(rawLeadFormTitle).trim();
  if (leadFormTitle.length < 1 || leadFormTitle.length > 150) {
    throw new ShowcaseValidationError(400, 'INVALID_LEAD_FORM_TITLE');
  }

  const rawLeadFormDescription = input.leadFormDescription !== undefined
    ? input.leadFormDescription
    : (existing?.lead_form_description ?? existing?.leadFormDescription ?? '');
  if (rawLeadFormDescription !== null && typeof rawLeadFormDescription !== 'string') {
    throw new ShowcaseValidationError(400, 'INVALID_LEAD_FORM_DESCRIPTION');
  }
  const leadFormDescription = stripBidiChars(rawLeadFormDescription ?? '').trim();
  if (leadFormDescription.length > 500) {
    throw new ShowcaseValidationError(400, 'INVALID_LEAD_FORM_DESCRIPTION');
  }

  const rawLeadButtonText = input.leadButtonText !== undefined
    ? input.leadButtonText
    : (existing?.lead_button_text ?? existing?.leadButtonText ?? 'Send enquiry');
  if (typeof rawLeadButtonText !== 'string') {
    throw new ShowcaseValidationError(400, 'INVALID_LEAD_BUTTON_TEXT');
  }
  const leadButtonText = stripBidiChars(rawLeadButtonText).trim();
  if (leadButtonText.length < 1 || leadButtonText.length > 40) {
    throw new ShowcaseValidationError(400, 'INVALID_LEAD_BUTTON_TEXT');
  }

  return {
    slug,
    title,
    bodyMarkdown,
    bodyHtml,
    published,
    leadFormEnabled,
    leadFormTitle,
    leadFormDescription,
    leadButtonText,
  };
}

/**
 * Validates consent-gated organization lead submission payloads.
 * Requires explicit `contactConsent === true` (400 CONSENT_REQUIRED otherwise).
 */
export function validateLeadSubmissionInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ShowcaseValidationError(400, 'INVALID_REQUEST');
  }
  if (input.contactConsent !== true) {
    throw new ShowcaseValidationError(400, 'CONSENT_REQUIRED');
  }
  if (typeof input.message !== 'string') {
    throw new ShowcaseValidationError(400, 'INVALID_MESSAGE');
  }
  const message = stripBidiChars(input.message).trim();
  if (message.length < 10 || message.length > 2000) {
    throw new ShowcaseValidationError(400, 'INVALID_MESSAGE');
  }

  const rawPreferred = input.preferredContact === undefined || input.preferredContact === null || input.preferredContact === ''
    ? 'IN_APP'
    : input.preferredContact;
  if (typeof rawPreferred !== 'string') {
    throw new ShowcaseValidationError(400, 'INVALID_PREFERRED_CONTACT');
  }
  const preferredContact = stripBidiChars(rawPreferred).trim().toUpperCase();
  if (!ALLOWED_PREFERRED_CONTACTS.has(preferredContact)) {
    throw new ShowcaseValidationError(400, 'INVALID_PREFERRED_CONTACT');
  }

  return {
    contactConsent: true,
    message,
    preferredContact,
  };
}

/**
 * Validates owner-only lead triage status transitions.
 */
export function validateLeadStatusInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ShowcaseValidationError(400, 'INVALID_REQUEST');
  }
  if (typeof input.status !== 'string') {
    throw new ShowcaseValidationError(400, 'INVALID_LEAD_STATUS');
  }
  const status = stripBidiChars(input.status).trim().toUpperCase();
  if (!ALLOWED_LEAD_STATUSES.has(status)) {
    throw new ShowcaseValidationError(400, 'INVALID_LEAD_STATUS');
  }
  return { status };
}
