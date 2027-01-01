export function evaluateCorsCsrf(input: {
  method?: string;
  origin?: string;
  csrfHeader?: string;
  csrfCookie?: string;
  allowedOrigins: string[];
  hasSessionCookie?: boolean;
}): {
  allowed: boolean;
  status: number;
  code: string;
  corsHeaders: Record<string, string>;
};
