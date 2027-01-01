import type { StorageLike } from './onboarding-tour.ts';

export type DashboardWidgetId =
  | 'activation-checklist'
  | 'live-role-calls'
  | 'community-creators';

export const DEFAULT_DASHBOARD_WIDGETS: readonly DashboardWidgetId[] = [
  'activation-checklist',
  'live-role-calls',
  'community-creators',
];

export const DASHBOARD_LAYOUT_STORAGE_PREFIX = 'mf_dashboard_layout:';

export interface DashboardLayoutState {
  order: DashboardWidgetId[];
  hiddenIds: DashboardWidgetId[];
}

const VALID_WIDGET_SET = new Set<string>(DEFAULT_DASHBOARD_WIDGETS);

function isWidgetId(value: unknown): value is DashboardWidgetId {
  return typeof value === 'string' && VALID_WIDGET_SET.has(value);
}

export function getDashboardLayoutStorageKey(accountId: string): string {
  const normalized = typeof accountId === 'string' && accountId.trim() ? accountId.trim() : 'anon';
  return `${DASHBOARD_LAYOUT_STORAGE_PREFIX}${normalized}`;
}

export function normalizeOrder(rawOrder: unknown): DashboardWidgetId[] {
  const result: DashboardWidgetId[] = [];
  const seen = new Set<DashboardWidgetId>();
  if (Array.isArray(rawOrder)) {
    for (const item of rawOrder) {
      if (isWidgetId(item) && !seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  }
  for (const fallback of DEFAULT_DASHBOARD_WIDGETS) {
    if (!seen.has(fallback)) {
      seen.add(fallback);
      result.push(fallback);
    }
  }
  return result;
}

export function normalizeHiddenIds(rawHidden: unknown): DashboardWidgetId[] {
  const result: DashboardWidgetId[] = [];
  const seen = new Set<DashboardWidgetId>();
  if (Array.isArray(rawHidden)) {
    for (const item of rawHidden) {
      if (isWidgetId(item) && !seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  }
  return result;
}

export function createDefaultDashboardLayout(): DashboardLayoutState {
  return {
    order: [...DEFAULT_DASHBOARD_WIDGETS],
    hiddenIds: [],
  };
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readDashboardLayout(
  accountId: string,
  storage?: StorageLike | null,
): DashboardLayoutState {
  const targetStorage = storage === undefined ? getDefaultStorage() : storage;
  if (!targetStorage) return createDefaultDashboardLayout();
  try {
    const raw = targetStorage.getItem(getDashboardLayoutStorageKey(accountId));
    if (!raw) return createDefaultDashboardLayout();
    const parsed = JSON.parse(raw) as { order?: unknown; hiddenIds?: unknown } | null;
    if (!parsed || typeof parsed !== 'object') return createDefaultDashboardLayout();
    return {
      order: normalizeOrder(parsed.order),
      hiddenIds: normalizeHiddenIds(parsed.hiddenIds),
    };
  } catch {
    return createDefaultDashboardLayout();
  }
}

export function writeDashboardLayout(
  accountId: string,
  layout: DashboardLayoutState,
  storage?: StorageLike | null,
): DashboardLayoutState {
  const targetStorage = storage === undefined ? getDefaultStorage() : storage;
  const normalized: DashboardLayoutState = {
    order: normalizeOrder(layout.order),
    hiddenIds: normalizeHiddenIds(layout.hiddenIds),
  };
  if (targetStorage) {
    try {
      targetStorage.setItem(
        getDashboardLayoutStorageKey(accountId),
        JSON.stringify(normalized),
      );
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }
  return normalized;
}

export function moveWidget(
  order: readonly DashboardWidgetId[],
  id: DashboardWidgetId,
  direction: 'up' | 'down',
): DashboardWidgetId[] {
  const next = normalizeOrder(order);
  const idx = next.indexOf(id);
  if (idx < 0) return next;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= next.length) return next;
  const copy = [...next];
  const [item] = copy.splice(idx, 1);
  copy.splice(targetIdx, 0, item);
  return copy;
}

export function reorderWidgets(
  order: readonly DashboardWidgetId[],
  fromId: DashboardWidgetId,
  toId: DashboardWidgetId,
): DashboardWidgetId[] {
  const next = normalizeOrder(order);
  if (fromId === toId) return next;
  const fromIdx = next.indexOf(fromId);
  const toIdx = next.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0) return next;
  const copy = [...next];
  const [item] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, item);
  return copy;
}

export function toggleWidgetVisibility(
  hiddenIds: readonly DashboardWidgetId[],
  id: DashboardWidgetId,
): DashboardWidgetId[] {
  const current = normalizeHiddenIds(hiddenIds);
  if (!isWidgetId(id)) return current;
  if (current.includes(id)) {
    return current.filter((x) => x !== id);
  }
  return [...current, id];
}
