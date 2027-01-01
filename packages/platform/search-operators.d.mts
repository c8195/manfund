export class SearchQueryError extends Error {
  code: 'INVALID_SEARCH_DATE' | 'INVALID_DATE_RANGE';
  status: number;
  constructor(code: 'INVALID_SEARCH_DATE' | 'INVALID_DATE_RANGE', message?: string);
}

export interface ParsedSearchOperators {
  freeText: string;
  from: string | null;
  fromHandles: string[];
  tags: string[];
  hasMedia: boolean;
  lang: string | null;
  since: string | null;
  until: string | null;
  operators: {
    from: string | null;
    fromHandles: string[];
    tags: string[];
    hasMedia: boolean;
    lang: string | null;
    since: string | null;
    until: string | null;
  };
}

export function parseSearchDate(rawValue: unknown, boundKind?: 'since' | 'until'): string;
export function parseSearchOperators(rawQuery: unknown): ParsedSearchOperators;
