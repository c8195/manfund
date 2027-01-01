export const MODERATION_LABELS: readonly string[];

export interface ClassificationResult {
  label: string;
  compellingnessScore: number;
  signals: Record<string, number>;
  suggestedSeverity: 'NONE' | 'LIMITED' | 'TEMPORARY_HOLD';
  reversible: true;
  requiresHumanAppeal: true;
  engine: 'local-heuristic-v1';
}

export function classifyContent(input?: {
  title?: string;
  body?: string;
  tags?: string[];
  linkCount?: number;
  duplicateCount?: number;
  isStatus?: boolean;
}): ClassificationResult;

export function classifyProfile(input?: {
  name?: string;
  username?: string;
  summary?: string;
  websiteUrl?: string;
  location?: string;
  recentArticles?: Array<{ title?: string; body?: string }>;
}): ClassificationResult;

export function classifyModerationTarget(input?: Record<string, unknown>): ClassificationResult;
