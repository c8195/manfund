import { z } from 'zod';

export { z };

export const UuidSchema: z.ZodType<string>;
export const HandleSchema: z.ZodType<string>;
export const SafeSlugSchema: z.ZodType<string>;
export const PaginationQuerySchema: z.ZodType<{
  limit: number;
  cursor?: string;
  offset?: number;
}>;
export const CspReportSchema: z.ZodType<unknown>;
export const TurnstileVerifySchema: z.ZodType<{
  token: string;
  remoteIp?: string;
  action?: string;
}>;
export const AuthSessionRevokeSchema: z.ZodType<{
  current?: boolean;
  deviceId?: string;
  sessionId?: string;
}>;

export function parseWithSchema<T>(
  schema: z.ZodType<T>,
  input: unknown,
  options?: { code?: string },
):
  | { ok: true; data: T }
  | { ok: false; status: 400; code: string; errors: Array<{ field: string; reason: string }> };
