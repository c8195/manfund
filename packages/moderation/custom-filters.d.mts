export const VALID_FILTER_CONTEXTS: readonly ['home', 'notifications', 'public', 'thread', 'account', 'feed', 'search'];
export const VALID_FILTER_ACTIONS: readonly ['warn', 'blur', 'hide'];

export type FilterContext = 'home' | 'notifications' | 'public' | 'thread' | 'account' | 'feed' | 'search';
export type FilterAction = 'warn' | 'blur' | 'hide';

export interface CustomFilterKeywordRule {
  keyword: string;
  wholeWord?: boolean;
  whole_word?: boolean;
}

export interface CustomFilterRule {
  id?: string | null;
  title?: string;
  phrase?: string;
  action: FilterAction;
  contexts?: string[];
  expiresAt?: string | null;
  keywords?: Array<CustomFilterKeywordRule | string>;
  statusIds?: string[];
}

export interface CustomFilterMatchDetail {
  filterId: string | null;
  title: string;
  action: FilterAction;
  matched: string[];
  matchedKeywords: string[];
  matchedStatuses: string[];
}

export interface CustomFilterEvaluationResult {
  action: 'none' | FilterAction;
  matched: string[];
  matchedFilters: CustomFilterMatchDetail[];
}

export function escapeRegExp(input: string): string;
export function contextMatchesFilter(filterContexts: string[] | undefined, runtimeContext?: string): boolean;
export function compileKeywordMatcher(keyword: string, wholeWord?: boolean): RegExp | null;
export function normalizeFilterInput(input?: Record<string, unknown>): {
  title: string;
  phrase: string;
  action: FilterAction;
  contexts: FilterContext[];
  expiresAt: string | null;
  keywords: Array<{ keyword: string; wholeWord: boolean }>;
  statusIds: string[];
};
export function matchFilterRule(
  filter: CustomFilterRule,
  text: string,
  context?: string,
  now?: number,
  extra?: { statusId?: string | null; quotedPostId?: string | null; reblogOfId?: string | null },
): CustomFilterMatchDetail | null;
export function evaluateCustomFiltersV2(
  text: string,
  filters?: CustomFilterRule[],
  context?: string,
  now?: number,
  extra?: { statusId?: string | null; quotedPostId?: string | null; reblogOfId?: string | null },
): CustomFilterEvaluationResult;
