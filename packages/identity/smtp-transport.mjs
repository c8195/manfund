import nodemailer from 'nodemailer';
import { CircuitBreaker } from '../platform/circuit-breaker.mjs';
import { isTransientError, retryWithBackoff } from '../platform/retry.mjs';
import { resolveServiceHostPort } from '../platform/service-discovery.mjs';

function isTransientSmtpError(err) {
  if (!err || typeof err !== 'object') return false;
  if (isTransientError(err)) return true;
  const code = String(err.code || '').toUpperCase();
  if (code === 'ESOCKET' || code === 'ECONNECTION' || code === 'ETIMEDOUT' || code === 'EAUTH_TEMP') {
    return true;
  }
  const smtpCode = Number(err.responseCode);
  if (Number.isFinite(smtpCode)) {
    if (smtpCode >= 400 && smtpCode < 500) return true;
    if (smtpCode >= 500) return false;
  }
  return false;
}

/**
 * Pluggable SMTP transport backed by nodemailer (MIT).
 * - DISABLED (default): refuses all outbound email.
 * - SANDBOX: loopback Mailpit (127.0.0.1:1025) ONLY for @example.invalid addresses.
 * - LIVE: requires explicit SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM.
 */
export function createEmailTransport(env = {}, options = {}) {
  const mode = String(env.MAIL_MODE ?? 'DISABLED').trim().toUpperCase();
  if (!['DISABLED', 'SANDBOX', 'LIVE'].includes(mode)) {
    throw new Error('INVALID_MAIL_MODE');
  }

  const from = String(env.SMTP_FROM ?? 'no-reply@example.invalid').trim();
  let transporter = options?.transporter ?? null;

  if (!transporter && mode === 'SANDBOX') {
    const endpoint = resolveServiceHostPort('smtp', { env, defaultHost: '127.0.0.1', defaultPort: 1025 });
    const host = endpoint.host;
    const port = endpoint.port;
    if (host !== '127.0.0.1' && host !== 'localhost') {
      throw new Error('SANDBOX_LOOPBACK_ONLY');
    }
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: false,
      tls: { rejectUnauthorized: false },
    });
  } else if (!transporter && mode === 'LIVE') {
    const rawHost = String(env.SMTP_HOST ?? '').trim();
    const user = String(env.SMTP_USER ?? '').trim();
    const pass = String(env.SMTP_PASS ?? '').trim();
    if (!rawHost || !user || !pass || !env.SMTP_FROM) {
      throw new Error('SMTP_CONFIG_REQUIRED');
    }
    const endpoint = resolveServiceHostPort('smtp', { env, defaultHost: rawHost, defaultPort: 587 });
    const host = endpoint.host;
    const port = endpoint.port;
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });
  }

  const breakerCfg = options?.circuitBreaker;
  const breaker = breakerCfg === false
    ? null
    : (breakerCfg instanceof CircuitBreaker
      ? breakerCfg
      : new CircuitBreaker({
        name: 'smtp-transport',
        timeoutMs: 10_000,
        failureThreshold: 5,
        volumeThreshold: 5,
        resetTimeoutMs: 15_000,
        isFailure: isTransientSmtpError,
        ...(breakerCfg && typeof breakerCfg === 'object' ? breakerCfg : {}),
      }));

  const retryCfg = options?.retry;
  const retryOpts = retryCfg === false
    ? null
    : {
      maxAttempts: 3,
      baseDelayMs: 50,
      maxDelayMs: 500,
      shouldRetry: isTransientSmtpError,
      ...(retryCfg && typeof retryCfg === 'object' ? retryCfg : {}),
    };

  return {
    mode,
    breaker,
    async sendVerificationEmail({ to, token, verifyBaseUrl = 'http://127.0.0.1:3000/signup' }) {
      if (mode === 'DISABLED') throw new Error('MAIL_DISABLED');
      const recipient = String(to ?? '').trim();
      if (mode === 'SANDBOX' && !/@example[.]invalid$/i.test(recipient)) {
        throw new Error('SYNTHETIC_ONLY');
      }
      if (!recipient || !token) throw new Error('INVALID_EMAIL_REQUEST');

      const sendOnce = () => transporter.sendMail({
        from,
        to: recipient,
        subject: 'MAN-FUND — Verify your email address',
        text: `Your single-use verification token: ${token}\n\nOpen: ${verifyBaseUrl}\n\nIf you did not request this, ignore this message.`,
      });
      const sendWithRetry = () => (retryOpts ? retryWithBackoff(sendOnce, retryOpts) : sendOnce());
      const info = breaker ? await breaker.execute(sendWithRetry) : await sendWithRetry();
      return { mode, messageId: info.messageId, accepted: info.accepted?.length ?? 0 };
    },
    close() {
      transporter?.close?.();
    },
  };
}
