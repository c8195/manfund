export interface RefreshTokenRecord {
  tokenHash: string;
  familyId: string;
  accountId: string;
  deviceId: string;
  generation: number;
  issuedAt: number;
  expiresAt: number;
  replacedByHash: string | null;
}

export interface RefreshTokenFamily {
  familyId: string;
  accountId: string;
  deviceId: string;
  createdAt: number;
  revokedAt: number | null;
  revokedReason: string | null;
  currentGeneration: number;
}

export interface RefreshTokenStore {
  saveFamily(family: RefreshTokenFamily): void;
  getFamily(familyId: string): RefreshTokenFamily | null;
  saveToken(record: RefreshTokenRecord): void;
  getTokenByHash(tokenHash: string): RefreshTokenRecord | null;
  markTokenReplaced(tokenHash: string, replacedByHash: string): void;
  updateFamilyGeneration?(familyId: string, generation: number): void;
  revokeFamily(options: { familyId: string; reason: string; now: number }): boolean;
  revokeAccountFamilies(options: { accountId: string; reason: string; now: number }): number;
}

export interface IssuedRefreshToken {
  familyId: string;
  accountId: string;
  deviceId: string;
  refreshToken: string;
  generation: number;
  expiresAt: number;
}

export interface RefreshTokenManager {
  issueFamily(options: { accountId: string; deviceId: string; now?: number }): IssuedRefreshToken;
  rotate(options: { refreshToken: string; now?: number }): IssuedRefreshToken;
  revokeFamily(options: { familyId: string; reason?: string; now?: number }): boolean;
  revokeAccountFamilies(options: { accountId: string; reason?: string; now?: number }): number;
  getFamily(familyId: string): RefreshTokenFamily | null;
}

export function createRefreshTokenManager(options?: {
  store?: RefreshTokenStore;
  refreshTtlMs?: number;
  events?: { record(event: { accountId: string; familyId?: string; type: string; now?: number }): unknown };
}): RefreshTokenManager;
