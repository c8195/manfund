/**
 * Pluggable SMS OTP transport boundary (MF-003).
 * - DISABLED: refuses OTP delivery.
 * - SANDBOX (default): simulated delivery for +91000000XXXX only (never calls external APIs).
 * - MSG91 / TWILIO / SNS: requires explicit provider + DLT template credentials (no live calls made here).
 */
export function createSmsTransport(env = {}) {
  const mode = String(env.SMS_MODE ?? 'SANDBOX').trim().toUpperCase();
  if (!['DISABLED', 'SANDBOX', 'MSG91', 'TWILIO', 'SNS'].includes(mode)) {
    throw new Error('INVALID_SMS_MODE');
  }

  if (mode === 'MSG91') {
    if (!env.MSG91_AUTH_KEY || !env.MSG91_TEMPLATE_ID || !env.SMS_DLT_ENTITY_ID) {
      throw new Error('SMS_PROVIDER_CONFIG_REQUIRED');
    }
  } else if (mode === 'TWILIO') {
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM_NUMBER) {
      throw new Error('SMS_PROVIDER_CONFIG_REQUIRED');
    }
  } else if (mode === 'SNS') {
    if (!env.AWS_REGION || !env.SMS_DLT_ENTITY_ID || !env.SMS_SENDER_ID) {
      throw new Error('SMS_PROVIDER_CONFIG_REQUIRED');
    }
  }

  return {
    mode,
    async sendOtp({ phone, code, purpose }) {
      if (mode === 'DISABLED') throw new Error('SMS_DISABLED');
      if (!['REGISTRATION', 'STEP_UP'].includes(purpose)) throw new Error('INVALID_PURPOSE');
      if (!code || !/^[0-9]{6}$/.test(String(code))) throw new Error('INVALID_CODE');

      if (mode === 'SANDBOX') {
        if (typeof phone !== 'string' || !/^[+]91000000[0-9]{4}$/.test(phone)) {
          throw new Error('SYNTHETIC_ONLY');
        }
        return { mode, simulated: true, delivered: false, purpose };
      }

      // Live provider calls are intentionally gated off in the local repo;
      // implement behind an explicit deployment adapter once DLT approval is complete.
      throw new Error('LIVE_SMS_NOT_ENABLED');
    },
  };
}
