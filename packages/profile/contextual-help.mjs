const ROUTES = new Map([
  ['verification:DOC_REJECTED', '/help/verification/appeal'],
  ['verification:EXPIRED', '/help/verification/renew'],
  ['onboarding:DEFAULT', '/help/onboarding/getting-started'],
]);

/**
 * Contextual help router and sanitized support case builder (MF-012).
 * Strips images, document numbers, and signed URLs; shares narrative only with explicit consent.
 */
export function createContextualHelp() {
  return {
    routeFor(screen, failureCode = 'DEFAULT') {
      return ROUTES.get(`${screen}:${failureCode}`) ?? ROUTES.get(`${screen}:DEFAULT`) ?? '/help/general';
    },

    openSupportCase({ screen, failureCode, correlationId, narrative = '', consentToShareNarrative = false }) {
      if (!correlationId) throw new Error('CORRELATION_REQUIRED');
      // Deliberately drop attachments, documentNumber, signedUrl, and any unlisted sensitive fields
      return {
        route: this.routeFor(screen, failureCode),
        screen: String(screen || 'general'),
        failureCode: String(failureCode || 'DEFAULT'),
        correlationId: String(correlationId),
        narrative: consentToShareNarrative ? String(narrative) : null,
      };
    },
  };
}
