export interface SebDeviceSupport {
  platform: string;
  isMobile: boolean;
  sebSupported: boolean;
  alternative: string | null;
}

export interface SebVerificationResult {
  verified: boolean;
  capability: 'CONFIDENTIAL_READY' | 'ROUTINE_ONLY' | 'GAP_PENDING';
  mode: string;
  reason: string;
  usedConfigKeyHash?: boolean;
  browserExamKeyVerified?: boolean;
  device: SebDeviceSupport;
  alternative: string | null;
}

export function computeSebConfigKey(configDict: Record<string, unknown>): string;
export function buildSebConfig(options?: {
  startUrl?: string;
  allowedOrigins?: string[];
  quitUrl?: string;
  allowQuit?: boolean;
  allowDownloads?: boolean;
  allowPrint?: boolean;
  allowClipboard?: boolean;
  allowDeveloperConsole?: boolean;
  browserExamKeySeed?: string;
}): {
  configDict: Record<string, unknown>;
  configKey: string;
  browserExamKey: string | null;
  xml: string;
};
export function stripUrlFragment(rawUrl: string): string;
export function computeSebRequestHash(fullUrl: string, keyHexOrSecret: string): string;
export function detectLockdownDeviceSupport(userAgent?: string): SebDeviceSupport;
export function createSebHandoffToken(options?: { ttlSeconds?: number }): {
  rawToken: string;
  tokenHash: Buffer;
  tokenHashHex: string;
  nonce: string;
  expiresAt: string;
  ttlSeconds: number;
};
export function signSebConfigLaunchToken(options: {
  projectId: string;
  actorId?: string;
  ttlSeconds?: number;
  secret?: string;
  now?: number;
}): { token: string; expiresAt: string; ttlSeconds: number };
export function verifySebConfigLaunchToken(
  rawToken: string,
  options: { projectId: string; secret?: string; now?: number },
): { valid: boolean; reason?: string; projectId?: string; actorId?: string; exp?: number };
export function verifySebHeaders(options?: {
  fullUrl?: string;
  headers?: Record<string, unknown> | Headers;
  configKey?: string;
  browserExamKey?: string;
  mode?: string;
  strict?: boolean;
  requireBrowserExamKey?: boolean;
  requireFullUrl?: boolean;
  userAgent?: string;
}): SebVerificationResult;
