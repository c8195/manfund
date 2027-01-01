import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Clean-room Safe Exam Browser (SEB, R33 / MPL-2.0 protocol spec) utilities.
 * Zero AGPL/MPL source code copied; implemented directly from the public SEB spec:
 * - Config Key: SHA-256 over canonical sorted JSON of plist dict omitting `originatorVersion`
 * - ConfigKeyHash / BrowserExamKey header: SHA-256(urlWithoutFragment + hexKey)
 * - Comparisons always use `crypto.timingSafeEqual`
 */

function escapeXml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function stableCanonicalize(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(v => stableCanonicalize(v)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value)
      .filter(k => k !== 'originatorVersion')
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const entries = [];
    for (const k of keys) {
      const v = value[k];
      if (v === undefined) continue;
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
      entries.push(`${JSON.stringify(k)}:${stableCanonicalize(v)}`);
    }
    return `{${entries.join(',')}}`;
  }
  return 'null';
}

function plistValueXml(value, indent = '  ') {
  if (typeof value === 'boolean') return `${indent}<${value ? 'true' : 'false'}/>`;
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? `${indent}<integer>${value}</integer>`
      : `${indent}<real>${value}</real>`;
  }
  if (typeof value === 'string') return `${indent}<string>${escapeXml(value)}</string>`;
  if (Array.isArray(value)) {
    if (value.length === 0) return `${indent}<array/>`;
    return [
      `${indent}<array>`,
      ...value.map(v => plistValueXml(v, `${indent}  `)),
      `${indent}</array>`,
    ].join('\n');
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (keys.length === 0) return `${indent}<dict/>`;
    const lines = [`${indent}<dict>`];
    for (const k of keys) {
      if (value[k] === undefined) continue;
      lines.push(`${indent}  <key>${escapeXml(k)}</key>`);
      lines.push(plistValueXml(value[k], `${indent}  `));
    }
    lines.push(`${indent}</dict>`);
    return lines.join('\n');
  }
  return `${indent}<string></string>`;
}

export function computeSebConfigKey(configDict) {
  const canonical = stableCanonicalize(configDict || {});
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function buildSebConfig({
  startUrl,
  allowedOrigins = [],
  quitUrl = '',
  allowQuit = true,
  allowDownloads = false,
  allowPrint = false,
  allowClipboard = false,
  allowDeveloperConsole = false,
  browserExamKeySeed = '',
} = {}) {
  const cleanStartUrl = String(startUrl || '').trim();
  if (!/^https?:\/\/[^\s#]+$/i.test(cleanStartUrl)) {
    throw new Error('INVALID_SEB_START_URL');
  }
  const rules = [];
  for (const origin of allowedOrigins) {
    const trimmed = String(origin || '').trim().replace(/\/+$/, '');
    if (/^https?:\/\/[^\s/]+$/i.test(trimmed)) {
      rules.push({
        action: 1,
        active: true,
        expression: `${trimmed}/*`,
        regex: false,
      });
    }
  }
  const configDict = {
    allowDeveloperConsole: Boolean(allowDeveloperConsole),
    allowDownloads: Boolean(allowDownloads),
    allowPDFReaderToolbar: false,
    allowPrint: Boolean(allowPrint),
    allowQuit: Boolean(allowQuit),
    allowScreenSharing: false,
    allowUploads: false,
    allowVirtualMachine: false,
    allowWlan: false,
    allowedDisplaysMaxNumber: 1,
    browserWindowAllowAddressBar: false,
    browserWindowAllowReload: true,
    browserWindowShowURL: 0,
    clipboardPolicy: allowClipboard ? 0 : 1,
    downloadAndOpenSebConfig: false,
    downloadPDFFiles: false,
    enableBrowserWindowToolbar: false,
    enablePrintScreen: false,
    enableRightMouse: false,
    hashedQuitPassword: '',
    originatorVersion: 'MAN-FUND-SV1',
    quitURL: String(quitUrl || ''),
    sendBrowserExamKey: true,
    showTaskBar: false,
    startURL: cleanStartUrl,
    URLFilterEnable: rules.length > 0,
    URLFilterRules: rules,
  };
  if (browserExamKeySeed) {
    configDict.examSessionClearCookiesOnEnd = true;
    configDict.examSessionClearCookiesOnStart = true;
  }
  const configKey = computeSebConfigKey(configDict);
  const browserExamKey = browserExamKeySeed
    ? createHash('sha256').update(`${configKey}:${browserExamKeySeed}`, 'utf8').digest('hex')
    : null;
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    plistValueXml(configDict, ''),
    '</plist>',
    '',
  ].join('\n');
  return { configDict, configKey, browserExamKey, xml };
}

export function stripUrlFragment(rawUrl) {
  const s = String(rawUrl || '').trim();
  const hashIdx = s.indexOf('#');
  return hashIdx >= 0 ? s.slice(0, hashIdx) : s;
}

export function computeSebRequestHash(fullUrl, keyHexOrSecret) {
  return createHash('sha256')
    .update(`${stripUrlFragment(fullUrl)}${String(keyHexOrSecret || '')}`, 'utf8')
    .digest('hex');
}

function timingSafeHexEqual(aHex, bHex) {
  const a = Buffer.from(String(aHex || '').trim().toLowerCase(), 'utf8');
  const b = Buffer.from(String(bHex || '').trim().toLowerCase(), 'utf8');
  if (a.length !== 64 || b.length !== 64 || a.length !== b.length) return false;
  if (!/^[0-9a-f]{64}$/.test(a.toString('utf8')) || !/^[0-9a-f]{64}$/.test(b.toString('utf8'))) return false;
  return timingSafeEqual(a, b);
}

/**
 * Inspect User-Agent strictly for unsupported-OS SEB guidance (never as an auth bypass).
 * Official SEB supports Windows, macOS, and iOS — NOT Android or Linux.
 */
export function detectLockdownDeviceSupport(userAgent = '') {
  const ua = String(userAgent || '').toLowerCase();
  if (ua.includes('android')) {
    return {
      platform: 'android',
      isMobile: true,
      sebSupported: false,
      alternative: 'Safe Exam Browser is unavailable on Android. Use an approved Windows, macOS, or iOS device, or request a non-confidential alternative task, supervised session, loan device, or deadline extension.',
    };
  }
  if (ua.includes('linux') && !ua.includes('cros')) {
    return {
      platform: 'linux',
      isMobile: false,
      sebSupported: false,
      alternative: 'Safe Exam Browser is unavailable on Linux. Use an approved Windows, macOS, or iOS device, or request a non-confidential alternative task, supervised session, loan device, or deadline extension.',
    };
  }
  if (ua.includes('iphone') || ua.includes('ipad')) {
    return { platform: 'ios', isMobile: true, sebSupported: true, alternative: null };
  }
  if (ua.includes('mac os x') || ua.includes('macintosh')) {
    return { platform: 'macos', isMobile: false, sebSupported: true, alternative: null };
  }
  if (ua.includes('windows')) {
    return { platform: 'windows', isMobile: false, sebSupported: true, alternative: null };
  }
  return {
    platform: 'unknown',
    isMobile: ua.includes('mobile'),
    sebSupported: false,
    alternative: 'Confirm your device supports Safe Exam Browser (Windows/macOS/iOS) or request a non-confidential alternative without penalty.',
  };
}

export function buildSebLaunchUri(configDownloadUrl) {
  const clean = String(configDownloadUrl || '').trim();
  if (/^https:\/\//i.test(clean)) {
    return `sebs://${clean.slice('https://'.length)}`;
  }
  if (/^http:\/\//i.test(clean)) {
    return `seb://${clean.slice('http://'.length)}`;
  }
  throw new Error('INVALID_SEB_CONFIG_URL');
}

/**
 * Choice 1 (Two-Mode Lockdown Policy: A + B):
 * - In `live` or `staging`, confidential files/admin ALWAYS require real SEB attestation.
 * - Dev-only synthetic preview flag is strictly honored only in `local-synthetic` mode.
 */
export function evaluateTwoModeLockdown({
  mode = process.env.MANFUND_ENV || process.env.MANFUND_MODE || 'local-synthetic',
  sebVerified = false,
  strictLockdownRequired = true,
  allowSyntheticPreview = process.env.MANFUND_VAULT_ALLOW_SYNTHETIC_PREVIEW === '1',
  userAgent = '',
} = {}) {
  const isStrictEnv = mode === 'live' || mode === 'staging';
  if (sebVerified) {
    return {
      allowedConfidential: true,
      sessionMode: 'SEB_LOCKDOWN',
      reason: 'SEB_ATTESTED',
      syntheticOverrideActive: false,
      device: detectLockdownDeviceSupport(userAgent),
    };
  }
  if (!isStrictEnv && allowSyntheticPreview) {
    return {
      allowedConfidential: true,
      sessionMode: 'SYNTHETIC_PREVIEW',
      reason: 'DEV_LOCAL_SYNTHETIC_PREVIEW',
      syntheticOverrideActive: true,
      device: detectLockdownDeviceSupport(userAgent),
    };
  }
  const device = detectLockdownDeviceSupport(userAgent);
  return {
    allowedConfidential: !strictLockdownRequired && !isStrictEnv,
    sessionMode: 'ROUTINE_WEB',
    reason: isStrictEnv ? 'SEB_REQUIRED_STRICT_MODE' : 'SEB_REQUIRED_FOR_CONFIDENTIAL',
    syntheticOverrideActive: false,
    device,
    alternative: device.alternative || 'Launch Safe Exam Browser (.seb) for confidential scripts, PDFs, images, videos, and receipts.',
  };
}

export function createSebHandoffToken({ ttlSeconds = 180 } = {}) {
  const rawToken = randomBytes(24).toString('base64url');
  const nonce = randomBytes(16).toString('base64url');
  const boundedTtl = Math.min(Math.max(Math.floor(Number(ttlSeconds) || 180), 30), 600);
  return {
    rawToken,
    tokenHash: createHash('sha256').update(rawToken, 'utf8').digest(),
    tokenHashHex: createHash('sha256').update(rawToken, 'utf8').digest('hex'),
    nonce,
    expiresAt: new Date(Date.now() + boundedTtl * 1000).toISOString(),
    ttlSeconds: boundedTtl,
  };
}

const SEB_LAUNCH_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Signs a short-lived, single-project `.seb` config download token so the native
 * Safe Exam Browser launcher process (which does NOT share browser cookies) can
 * fetch `/api/proxy/engagements/seb/config?projectId=...&launchToken=...` without 401.
 * The returned plist contains zero secrets, cookies, or PII.
 */
export function signSebConfigLaunchToken({
  projectId,
  actorId = '',
  ttlSeconds = 180,
  secret = '',
  now = Date.now(),
} = {}) {
  if (!SEB_LAUNCH_UUID_RE.test(String(projectId || ''))) {
    throw new Error('INVALID_PROJECT_ID');
  }
  const key = String(secret || '').trim();
  if (key.length < 16) {
    throw new Error('SEB_LAUNCH_SECRET_REQUIRED');
  }
  const boundedTtl = Math.min(Math.max(Math.floor(Number(ttlSeconds) || 180), 30), 300);
  const exp = Math.floor(now / 1000) + boundedTtl;
  const payload = Buffer.from(
    JSON.stringify({ p: String(projectId).toLowerCase(), a: String(actorId || ''), exp }),
    'utf8',
  ).toString('base64url');
  const sig = createHmac('sha256', key).update(`seb-cfg-v1.${payload}`, 'utf8').digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt: new Date(exp * 1000).toISOString(), ttlSeconds: boundedTtl };
}

export function verifySebConfigLaunchToken(
  rawToken,
  { projectId, secret = '', now = Date.now() } = {},
) {
  const token = String(rawToken || '').trim();
  const key = String(secret || '').trim();
  if (!token || key.length < 16 || !SEB_LAUNCH_UUID_RE.test(String(projectId || ''))) {
    return { valid: false, reason: 'INVALID_LAUNCH_TOKEN' };
  }
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) {
    return { valid: false, reason: 'MALFORMED_LAUNCH_TOKEN' };
  }
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = createHmac('sha256', key).update(`seb-cfg-v1.${payload}`, 'utf8').digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded || String(decoded.p || '').toLowerCase() !== String(projectId).toLowerCase()) {
      return { valid: false, reason: 'PROJECT_MISMATCH' };
    }
    if (!Number.isSafeInteger(decoded.exp) || decoded.exp <= Math.floor(now / 1000)) {
      return { valid: false, reason: 'TOKEN_EXPIRED' };
    }
    return { valid: true, projectId: decoded.p, actorId: String(decoded.a || ''), exp: decoded.exp };
  } catch {
    return { valid: false, reason: 'MALFORMED_PAYLOAD' };
  }
}

/**
 * Verify SEB HTTP headers using constant-time comparison and full URL hashing.
 * Rejects spoof-friendly `x-mf-lockdown-hash` legacy alias in `live` or `strict` mode.
 */
export function verifySebHeaders({
  fullUrl,
  headers = {},
  configKey = '',
  browserExamKey = '',
  mode = process.env.MANFUND_ENV || process.env.MANFUND_MODE || 'local-synthetic',
  strict = mode === 'live',
  requireBrowserExamKey = false,
  requireFullUrl = strict,
  userAgent = '',
} = {}) {
  const isLive = mode === 'live';
  if (isLive && String(configKey || '').startsWith('local-lockdown-fixture')) {
    throw new Error('TEST_LOCKDOWN_KEY_FORBIDDEN_IN_LIVE_MODE');
  }

  const getHeader = (name) => {
    const target = name.toLowerCase();
    if (typeof headers?.get === 'function') return headers.get(target) || '';
    for (const [k, v] of Object.entries(headers || {})) {
      if (k.toLowerCase() === target) {
        return Array.isArray(v) ? String(v[0] || '') : String(v || '');
      }
    }
    return '';
  };

  const configKeyHeader = getHeader('x-safeexambrowser-configkeyhash');
  const bekHeader = getHeader('x-safeexambrowser-browserexamkey');
  const legacyReqHash = getHeader('x-safeexambrowser-requesthash');
  const spoofAlias = getHeader('x-mf-lockdown-hash');

  if (spoofAlias && strict && !configKeyHeader && !legacyReqHash) {
    return {
      verified: false,
      capability: 'ROUTINE_ONLY',
      mode,
      reason: 'LEGACY_LOCKDOWN_ALIAS_REJECTED',
      device: detectLockdownDeviceSupport(userAgent || getHeader('user-agent')),
      alternative: 'Use official Safe Exam Browser headers (X-SafeExamBrowser-ConfigKeyHash / BrowserExamKey).',
    };
  }

  if (requireFullUrl && !/^https?:\/\/[^/\s]+/i.test(String(fullUrl || ''))) {
    return {
      verified: false,
      capability: 'GAP_PENDING',
      mode,
      reason: 'FULL_REQUEST_URL_REQUIRED',
      device: detectLockdownDeviceSupport(userAgent || getHeader('user-agent')),
      alternative: 'SEB hash verification requires the full scheme+host request URL.',
    };
  }

  const providedConfigOrReqHash = configKeyHeader || legacyReqHash || (!strict ? spoofAlias : '');
  if (!providedConfigOrReqHash || !configKey) {
    const device = detectLockdownDeviceSupport(userAgent || getHeader('user-agent'));
    return {
      verified: false,
      capability: 'ROUTINE_ONLY',
      mode,
      reason: 'NO_LOCKDOWN_PROOF',
      device,
      alternative: device.alternative || 'Non-confidential summary and routine coordination remain available.',
    };
  }

  const expectedConfigHash = computeSebRequestHash(fullUrl, configKey);
  const configMatched = timingSafeHexEqual(expectedConfigHash, providedConfigOrReqHash);
  if (!configMatched) {
    return {
      verified: false,
      capability: 'GAP_PENDING',
      mode,
      reason: 'LOCKDOWN_HASH_MISMATCH',
      device: detectLockdownDeviceSupport(userAgent || getHeader('user-agent')),
      alternative: 'Use an approved Safe Exam Browser launch configuration or request a non-confidential summary.',
    };
  }

  let bekMatched = null;
  if (requireBrowserExamKey || bekHeader) {
    if (!browserExamKey || !bekHeader) {
      return {
        verified: false,
        capability: 'GAP_PENDING',
        mode,
        reason: 'BROWSER_EXAM_KEY_REQUIRED',
        device: detectLockdownDeviceSupport(userAgent || getHeader('user-agent')),
        alternative: 'Launch with an approved .seb file sending X-SafeExamBrowser-BrowserExamKey.',
      };
    }
    const expectedBekHash = computeSebRequestHash(fullUrl, browserExamKey);
    bekMatched = timingSafeHexEqual(expectedBekHash, bekHeader);
    if (!bekMatched) {
      return {
        verified: false,
        capability: 'GAP_PENDING',
        mode,
        reason: 'BROWSER_EXAM_KEY_MISMATCH',
        device: detectLockdownDeviceSupport(userAgent || getHeader('user-agent')),
        alternative: 'Re-download the latest approved .seb launch configuration.',
      };
    }
  }

  return {
    verified: true,
    capability: 'CONFIDENTIAL_READY',
    mode,
    reason: 'ATTESTED',
    usedConfigKeyHash: Boolean(configKeyHeader),
    browserExamKeyVerified: bekMatched === true,
    device: detectLockdownDeviceSupport(userAgent || getHeader('user-agent')),
    alternative: null,
  };
}
