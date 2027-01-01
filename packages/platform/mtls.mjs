import { readFileSync } from 'node:fs';

function parseEnabledFlag(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return false;
  }
  const norm = String(raw).trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'no') return false;
  throw new Error('INVALID_MTLS_ENABLED');
}

function readRequiredPem(pathVal, inlineVal, readFileImpl) {
  let content;
  if (pathVal && String(pathVal).trim()) {
    try {
      content = readFileImpl(String(pathVal).trim());
    } catch {
      throw new Error('MTLS_MATERIAL_LOAD_FAILED');
    }
  } else if (inlineVal && String(inlineVal).trim()) {
    content = String(inlineVal);
  } else {
    throw new Error('MTLS_CONFIG_INCOMPLETE');
  }

  const text = Buffer.isBuffer(content) ? content.toString('utf8') : String(content ?? '');
  if (!text.trim() || !text.includes('-----BEGIN ') || !text.includes('-----END ')) {
    throw new Error('INVALID_MTLS_PEM_MATERIAL');
  }
  return Buffer.isBuffer(content) ? content : Buffer.from(text, 'utf8');
}

/**
 * Loads opt-in mutual TLS (mTLS) configuration for internal service-to-service
 * or admin-gateway TLS 1.3 listeners (#83).
 *
 * Fails closed whenever `MTLS_ENABLED` is truthy without valid cert, key, and CA.
 */
export function loadMtlsConfig(
  env = process.env,
  { readFileImpl = p => readFileSync(p, 'utf8') } = {},
) {
  const sourceEnv = env && typeof env === 'object' ? env : {};
  const enabled = parseEnabledFlag(sourceEnv.MTLS_ENABLED);
  if (!enabled) {
    return { enabled: false };
  }

  const cert = readRequiredPem(sourceEnv.MTLS_CERT_PATH, sourceEnv.MTLS_CERT_PEM, readFileImpl);
  const key = readRequiredPem(sourceEnv.MTLS_KEY_PATH, sourceEnv.MTLS_KEY_PEM, readFileImpl);
  const ca = readRequiredPem(sourceEnv.MTLS_CA_PATH, sourceEnv.MTLS_CA_PEM, readFileImpl);

  return {
    enabled: true,
    minVersion: 'TLSv1.3',
    maxVersion: 'TLSv1.3',
    requestCert: true,
    rejectUnauthorized: true,
    cert,
    key,
    ca,
  };
}

/**
 * Returns Node `https.createServer` TLS options when mTLS is enabled, or `null` when disabled.
 */
export function createMtlsServerOptions(env = process.env, opts = {}) {
  const cfg = loadMtlsConfig(env, opts);
  if (!cfg.enabled) return null;
  return {
    minVersion: cfg.minVersion,
    maxVersion: cfg.maxVersion,
    requestCert: cfg.requestCert,
    rejectUnauthorized: cfg.rejectUnauthorized,
    cert: cfg.cert,
    key: cfg.key,
    ca: cfg.ca,
  };
}
