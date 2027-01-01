export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
  durationMs: number;
  action?: ToastAction;
  createdAt: number;
}

export interface EnqueueToastInput {
  id?: string;
  title: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
  action?: ToastAction;
  createdAt?: number;
}

export const MAX_VISIBLE_TOASTS = 4;
export const DEFAULT_TOAST_DURATION_MS = 4500;
export const DEFAULT_ACTION_TOAST_DURATION_MS = 7000;

let fallbackCounter = 0;

export function resolveToastDuration(input: Pick<EnqueueToastInput, 'durationMs' | 'action'>): number {
  if (typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0) {
    return Math.round(input.durationMs);
  }
  return input.action ? DEFAULT_ACTION_TOAST_DURATION_MS : DEFAULT_TOAST_DURATION_MS;
}

export function enqueueToast(
  queue: readonly ToastItem[],
  input: EnqueueToastInput,
): { queue: ToastItem[]; item: ToastItem } {
  const createdAt =
    typeof input.createdAt === 'number' && Number.isFinite(input.createdAt)
      ? input.createdAt
      : Date.now();
  fallbackCounter += 1;
  const id = input.id && input.id.trim().length > 0
    ? input.id.trim()
    : `mf-toast-${createdAt}-${fallbackCounter}`;

  const item: ToastItem = {
    id,
    title: input.title,
    ...(input.description ? { description: input.description } : {}),
    tone: input.tone ?? 'info',
    durationMs: resolveToastDuration(input),
    ...(input.action ? { action: input.action } : {}),
    createdAt,
  };

  const withoutDuplicate = queue.filter((existing) => existing.id !== id);
  const appended = [...withoutDuplicate, item];
  const bounded = appended.length > MAX_VISIBLE_TOASTS
    ? appended.slice(appended.length - MAX_VISIBLE_TOASTS)
    : appended;

  return { queue: bounded, item };
}

export function dismissToast(queue: readonly ToastItem[], id: string): ToastItem[] {
  return queue.filter((item) => item.id !== id);
}

export function clearToasts(): ToastItem[] {
  return [];
}
