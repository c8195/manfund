import { z } from 'zod';

export { z };

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HANDLE_REGEX = /^[a-z0-9](?:[a-z0-9_-]{1,28}[a-z0-9]|[a-z0-9]{2,29})$/;
const SAFE_SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;

export const UuidSchema = z
  .string()
  .trim()
  .regex(UUID_REGEX, 'Must be a valid UUID')
  .transform(value => value.toLowerCase());

export const HandleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(30)
  .regex(HANDLE_REGEX, 'Must be 3-30 lowercase alphanumeric, underscore, or hyphen characters');

export const SafeSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(80)
  .regex(SAFE_SLUG_REGEX, 'Must be a lowercase alphanumeric/hyphen slug');

export const PaginationQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().trim().min(1).max(256).optional(),
    offset: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .strict();

const CspLegacyReportBodySchema = z
  .object({
    'document-uri': z.string().max(2048).optional(),
    referrer: z.string().max(2048).optional(),
    'violated-directive': z.string().max(256).optional(),
    'effective-directive': z.string().max(256).optional(),
    'original-policy': z.string().max(4096).optional(),
    disposition: z.enum(['enforce', 'report']).optional(),
    'blocked-uri': z.string().max(2048).optional(),
    'line-number': z.coerce.number().int().min(0).max(1000000).optional(),
    'column-number': z.coerce.number().int().min(0).max(1000000).optional(),
    'source-file': z.string().max(2048).optional(),
    'status-code': z.coerce.number().int().min(0).max(999).optional(),
    'script-sample': z.string().max(512).optional(),
  })
  .refine(
    body =>
      Boolean(
        body['document-uri'] ||
          body['effective-directive'] ||
          body['violated-directive'] ||
          body['blocked-uri'],
      ),
    { message: 'CSP report body must include at least one violation directive or URI' },
  );

const CspReportingApiBodySchema = z.object({
  documentURL: z.string().max(2048).optional(),
  referrer: z.string().max(2048).optional(),
  blockedURL: z.string().max(2048).optional(),
  effectiveDirective: z.string().max(256).optional(),
  originalPolicy: z.string().max(4096).optional(),
  sourceFile: z.string().max(2048).optional(),
  sample: z.string().max(512).optional(),
  disposition: z.enum(['enforce', 'report']).optional(),
  statusCode: z.coerce.number().int().min(0).max(999).optional(),
  lineNumber: z.coerce.number().int().min(0).max(1000000).optional(),
  columnNumber: z.coerce.number().int().min(0).max(1000000).optional(),
});

const CspReportingApiItemSchema = z.object({
  type: z.literal('csp-violation'),
  age: z.coerce.number().int().min(0).max(86400000).optional(),
  url: z.string().max(2048).optional(),
  user_agent: z.string().max(512).optional(),
  body: CspReportingApiBodySchema,
});

export const CspReportSchema = z.union([
  z.object({ 'csp-report': CspLegacyReportBodySchema }).strict(),
  CspReportingApiItemSchema,
  z.array(CspReportingApiItemSchema).min(1).max(32),
]);

export const TurnstileVerifySchema = z
  .object({
    token: z.string().trim().min(1).max(2048),
    remoteIp: z.string().trim().min(1).max(64).optional(),
    action: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const AuthSessionRevokeSchema = z
  .object({
    current: z.boolean().optional(),
    deviceId: z.string().trim().min(1).max(128).optional(),
    sessionId: UuidSchema.optional(),
  })
  .strict()
  .refine(
    val => val.current === true || Boolean(val.deviceId) || Boolean(val.sessionId),
    { message: 'One of current=true, deviceId, or sessionId is required' },
  );

export function parseWithSchema(schema, input, { code = 'INVALID_INPUT' } = {}) {
  const parsed = schema.safeParse(input);
  if (parsed.success) {
    return { ok: true, data: parsed.data };
  }
  const issues = Array.isArray(parsed.error?.issues) ? parsed.error.issues : [];
  const errors = issues.map(issue => ({
    field: issue.path && issue.path.length > 0 ? issue.path.join('.') : '_root',
    reason: String(issue.message || 'Invalid value'),
  }));
  return {
    ok: false,
    status: 400,
    code,
    errors: errors.length > 0 ? errors : [{ field: '_root', reason: 'Validation failed' }],
  };
}
