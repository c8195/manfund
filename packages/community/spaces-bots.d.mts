import type { KeyRing } from '../platform/crypto-envelope.mjs';

export const M9_SPACES_BOTS_ROUTES: Set<string>;
export const VALID_SPACE_ROLES: Set<string>;
export const VALID_SPACE_MEMBER_STATUSES: Set<string>;
export const VALID_BOT_SCOPES: Set<string>;

export class SpacesBotsValidationError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, extra?: Record<string, unknown>);
}

export function asUuid(val: unknown, field?: string): string;
export function asOptionalUuid(val: unknown, field?: string): string | null;
export function sha256Buffer(value: string | Buffer): Buffer;
export function generateOpaqueToken(prefix?: string, bytes?: number): string;

export function validateSubcommunityInput(body?: Record<string, unknown>): {
  id: string | null;
  slug: string;
  displayName: string;
  description: string;
  domain: string | null;
  isRoot: boolean;
  defaultLocale: string;
  rulesMarkdown: string;
  discoverable: boolean;
};

export function validateBotScopes(
  rawScopes: unknown,
  options?: { fallback?: string[] },
): string[];

export function validateBotCreateInput(body?: Record<string, unknown>): {
  botHandle: string;
  displayName: string;
  description: string;
  scopes: string[];
};

export function validateSlashCommandInput(
  body?: Record<string, unknown>,
  options?: { allowLoopbackHttp?: boolean },
): {
  id: string | null;
  triggerWord: string;
  targetUrl: string;
  channelId: string | null;
  subcommunityId: string | null;
  displayName: string;
  description: string;
  autoComplete: boolean;
  autoCompleteHint: string;
  enabled: boolean;
  hmacSecret: string | null;
};

export function buildSlashCommandAad(commandId: string, ownerId: string): string;
export function encryptSlashHmacSecret(
  secret: string,
  commandId: string,
  ownerId: string,
  keyRing?: KeyRing,
): Record<string, unknown>;
export function decryptSlashHmacSecret(
  envelope: Record<string, unknown>,
  commandId: string,
  ownerId: string,
  keyRing?: KeyRing,
): string;
export function signSlashCommandPayload(secret: string, timestampSec: number, rawBody: string): string;
export function verifySlashCommandSignature(
  secret: string,
  header: string,
  rawBody: string,
  options?: { toleranceSec?: number; nowSec?: number },
): boolean;
export function sanitizeSlashResponseText(rawText: unknown): string;

export function executeSlashCommandWebhook(options?: {
  commandId?: string;
  ownerId?: string;
  triggerWord?: string;
  targetUrl?: string;
  channelId?: string | null;
  callerId?: string;
  callerHandle?: string | null;
  commandText?: string;
  hmacSecretEnvelope?: Record<string, unknown> | null;
  hmacSecret?: string | null;
  keyRing?: KeyRing;
  nowSec?: number;
  dnsLookup?: (...args: unknown[]) => Promise<unknown>;
  testLoopbackTransport?: unknown;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  blockedSsrf: boolean;
  statusCode: number;
  signatureHeader: string;
  responseType: 'ephemeral' | 'in_channel' | 'error';
  responseText: string;
  reason: string | null;
}>;

export function validateOAuthRedirectUri(rawUri: unknown): string;
export function normalizeOAuthScopes(rawScopes: unknown, options?: { fallback?: string[] }): string[];
export function validateOAuthAppInput(body?: Record<string, unknown>): {
  id: string | null;
  clientId: string | null;
  displayName: string;
  description: string;
  homepageUrl: string | null;
  redirectUris: string[];
  scopes: string[];
  isTrusted: false;
  isPublic: boolean;
  requirePkce: true;
  enabled: boolean;
};

export function validateOAuthAuthorizeInput(body?: Record<string, unknown>): {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  challengeMethod: 'S256';
  requestedScopes: string[];
  stateNonce: string;
};

export function validateOAuthTokenExchangeInput(body?: Record<string, unknown>): {
  clientId: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
};

export function computePkceS256Challenge(verifier: string): string;
export function verifyPkceS256(verifier: string, challenge: string): boolean;
