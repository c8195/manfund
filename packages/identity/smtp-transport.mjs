import nodemailer from 'nodemailer';

/**
 * Pluggable SMTP transport backed by nodemailer (MIT).
 * - DISABLED (default): refuses all outbound email.
 * - SANDBOX: loopback Mailpit (127.0.0.1:1025) ONLY for @example.invalid addresses.
 * - LIVE: requires explicit SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM.
 */
export function createEmailTransport(env = {}) {
  const mode = String(env.MAIL_MODE ?? 'DISABLED').trim().toUpperCase();
  if (!['DISABLED', 'SANDBOX', 'LIVE'].includes(mode)) {
    throw new Error('INVALID_MAIL_MODE');
  }

  const from = String(env.SMTP_FROM ?? 'no-reply@example.invalid').trim();
  let transporter = null;

  if (mode === 'SANDBOX') {
    const host = String(env.SMTP_HOST ?? '127.0.0.1').trim();
    const port = Number(env.SMTP_PORT ?? 1025);
    if (host !== '127.0.0.1' && host !== 'localhost') {
      throw new Error('SANDBOX_LOOPBACK_ONLY');
    }
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: false,
      tls: { rejectUnauthorized: false },
    });
  } else if (mode === 'LIVE') {
    const host = String(env.SMTP_HOST ?? '').trim();
    const port = Number(env.SMTP_PORT ?? 587);
    const user = String(env.SMTP_USER ?? '').trim();
    const pass = String(env.SMTP_PASS ?? '').trim();
    if (!host || !user || !pass || !env.SMTP_FROM) {
      throw new Error('SMTP_CONFIG_REQUIRED');
    }
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });
  }

  return {
    mode,
    async sendVerificationEmail({ to, token, verifyBaseUrl = 'http://127.0.0.1:3000/signup' }) {
      if (mode === 'DISABLED') throw new Error('MAIL_DISABLED');
      const recipient = String(to ?? '').trim();
      if (mode === 'SANDBOX' && !/@example[.]invalid$/i.test(recipient)) {
        throw new Error('SYNTHETIC_ONLY');
      }
      if (!recipient || !token) throw new Error('INVALID_EMAIL_REQUEST');
      const info = await transporter.sendMail({
        from,
        to: recipient,
        subject: 'MAN-FUND — Verify your email address',
        text: `Your single-use verification token: ${token}\n\nOpen: ${verifyBaseUrl}\n\nIf you did not request this, ignore this message.`,
      });
      return { mode, messageId: info.messageId, accepted: info.accepted?.length ?? 0 };
    },
    close() {
      transporter?.close();
    },
  };
}
