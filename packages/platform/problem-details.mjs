import { randomUUID } from 'node:crypto';

/**
 * RFC 9457 / application/problem+json builder with stable codes and zero leaks (MF-160).
 */
export function problemResponse({ code, status, title, traceId = randomUUID(), errors }) {
  const body = {
    type: 'https://manfund.invalid/problems/' + encodeURIComponent(code),
    title,
    status,
    code,
    traceId,
  };
  if (Array.isArray(errors) && errors.length) {
    body.errors = errors.map(({ field, reason }) => ({ field: String(field), reason: String(reason) }));
  }
  return {
    status,
    headers: { 'Content-Type': 'application/problem+json; charset=utf-8', 'Cache-Control': 'no-store' },
    body,
  };
}

export function validationProblem(errors, traceId) {
  return problemResponse({
    code: 'VALIDATION_FAILED',
    status: 400,
    title: 'Request validation failed',
    traceId,
    errors,
  });
}

/** Always returns an identical generic 404 whether missing or forbidden (no existence oracle). */
export function inaccessibleResourceProblem(traceId) {
  return problemResponse({
    code: 'RESOURCE_NOT_FOUND',
    status: 404,
    title: 'Resource not found',
    traceId,
  });
}
