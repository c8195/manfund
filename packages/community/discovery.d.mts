export const M6_DISCOVERY_ROUTES: Set<string>;
export const VALID_COLLECTION_VISIBILITIES: Set<string>;
export const VALID_COLLECTION_ITEM_KINDS: Set<string>;
export const VALID_TARGETING_BUCKETS: Set<string>;
export const VALID_SHORT_LINK_TYPES: Set<string>;
export const VALID_SAFELINK_EVENT_TYPES: Set<string>;
export const VALID_SAFELINK_PATTERNS: Set<string>;
export const VALID_SAFELINK_ACTIONS: Set<string>;
export const VALID_OG_KINDS: Set<string>;
export const VALID_SEARCH_TYPES: Set<string>;

export class DiscoveryValidationError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, extra?: Record<string, unknown>);
}

export function asUuid(val: unknown, field?: string): string;
export function asOptionalUuid(val: unknown, field?: string): string | null;
export function isUuid(val: unknown): boolean;
export function parseStrictPositiveInt(val: unknown, errorCode?: string): number;

export function validateStarterPackInput(input?: Record<string, unknown>): {
  packId: string | null;
  slug: string;
  title: string;
  description: string;
  memberHandles: string[];
  memberAccountIds: string[];
  feedIds: string[];
};

export function validateCollectionInput(input?: Record<string, unknown>): {
  collectionId: string | null;
  title: string;
  slug: string | null;
  description: string;
  visibility: string;
  itemKind: string;
  items: Array<{ type: string; id: string | null; slug: string | null; handle: string | null; note: string }> | null;
};

export function validateCollectionItemsMutation(input?: Record<string, unknown>): Record<string, unknown>;

export function validateFeedConfigInput(input?: Record<string, unknown>): {
  configId: string | null;
  name: string;
  slug: string | null;
  description: string;
  targetingBucket: string;
  chronologicalOnly: boolean;
  isPublic: boolean;
  isDefault: boolean;
  lookbackHours: number;
  recencyWeight: number;
  tagWeight: number;
  followWeight: number;
  ftsWeight: number;
  diversityWeight: number;
  includeTags: string[];
  excludeTags: string[];
  languages: string[];
  archived: boolean;
  semanticSearchEnabled: false;
};

export function scoreFeedItems<T extends Record<string, unknown>>(
  items: T[],
  config?: Record<string, unknown>,
  options?: { nowMs?: number; followedAuthorIds?: Set<string>; preferredTags?: Set<string> },
): Array<T & { score: number }>;

export function validateShortLinkInput(input?: Record<string, unknown>): {
  slug: string;
  targetUrl: string;
  targetType: string;
  targetRefId: string | null;
  expiresAt: string | null;
  inspection: Record<string, unknown>;
};

export function validateSafeLinkRuleInput(input?: Record<string, unknown>): {
  eventType: string;
  pattern: string;
  action: string;
  url: string;
  reason: string;
};

export function validateAccountLabelInput(input?: Record<string, unknown>): {
  op: 'issue' | 'revoke';
  accountId: string;
  labelVal: string;
  reason: string;
};

export function parseOembedTargetUrl(
  rawUrl: unknown,
  origin?: string,
): Record<string, unknown>;

export function buildOembedPayload(options: {
  target: Record<string, unknown>;
  item: Record<string, unknown>;
  origin?: string;
  maxWidth?: number;
}): Record<string, unknown>;

export function buildAppleAppSiteAssociation(): Record<string, unknown>;
export function buildAndroidAssetLinks(): Array<Record<string, unknown>>;
export function buildAtprotoDid(): string;
export function getDiscoveryCursorSecret(): string;
export function encodeDiscoveryCursor(input: {
  rank: number;
  id: string;
  scopeKey: string;
  filterKey: string;
}): string;
export function decodeDiscoveryCursor(input: {
  cursor: string;
  expectedScopeKey: string;
  expectedFilterKey: string;
}): { rank: number; id: string; snapshotAt: number };
export function encodeDiscoveryKeysetCursor(input: {
  payload: Record<string, unknown>;
  scopeKey: string;
  filterKey: string;
}): string;
export function decodeDiscoveryKeysetCursor(input: {
  cursor: string;
  expectedScopeKey: string;
  expectedFilterKey: string;
}): Record<string, unknown>;
