'use client';

import {
  AlertCircle,
  CheckCircle2,
  Info,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import { useI18n, type Locale } from '../lib/i18n';
import {
  clearToasts as clearToastQueue,
  dismissToast as removeToastFromQueue,
  enqueueToast,
  type EnqueueToastInput,
  type ToastAction,
  type ToastItem,
  type ToastTone,
} from '../lib/toast-queue';

export type { ToastAction, ToastItem, ToastTone };

export type ShowToastOptions = Omit<EnqueueToastInput, 'createdAt'>;

interface ToastContextValue {
  showToast: (options: ShowToastOptions) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => '',
  dismissToast: () => {},
  clearToasts: () => {},
});

const TOAST_COPY: Record<
  Locale,
  {
    regionLabel: string;
    dismissLabel: string;
  }
> = {
  en: {
    regionLabel: 'Notifications',
    dismissLabel: 'Dismiss notification',
  },
  hi: {
    regionLabel: 'सूचनाएँ',
    dismissLabel: 'सूचना बंद करें',
  },
  te: {
    regionLabel: 'నోటిఫికేషన్‌లు',
    dismissLabel: 'నోటిఫికేషన్ మూసివేయండి',
  },
  ta: {
    regionLabel: 'அறிவிப்புகள்',
    dismissLabel: 'அறிவிப்பை மூடு',
  },
};

function ToastCard({
  item,
  dismissLabel,
  onDismiss,
}: {
  item: ToastItem;
  dismissLabel: string;
  onDismiss: (id: string) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const actedRef = useRef(false);
  const remainingRef = useRef(item.durationMs);
  const startedAtRef = useRef(0);

  useEffect(() => {
    remainingRef.current = item.durationMs;
  }, [item.id, item.durationMs]);

  const paused = hovered || focusWithin || actionBusy;

  useEffect(() => {
    if (item.durationMs <= 0 || paused) return;
    const remaining = remainingRef.current;
    if (remaining <= 0) {
      onDismiss(item.id);
      return;
    }

    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      remainingRef.current = 0;
      onDismiss(item.id);
    }, remaining);

    return () => {
      window.clearTimeout(timer);
      if (startedAtRef.current > 0) {
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        startedAtRef.current = 0;
      }
    };
  }, [item.id, item.durationMs, paused, onDismiss]);

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setFocusWithin(false);
    }
  }

  function handleActionClick() {
    if (!item.action || actedRef.current) return;
    actedRef.current = true;
    setActionBusy(true);
    Promise.resolve(item.action.onClick())
      .catch(() => {})
      .finally(() => {
        onDismiss(item.id);
      });
  }

  const Icon =
    item.tone === 'success'
      ? CheckCircle2
      : item.tone === 'warning'
        ? ShieldAlert
        : item.tone === 'danger'
          ? AlertCircle
          : Info;

  return (
    <div
      className={`mf-toast mf-toast-${item.tone}`}
      role={item.tone === 'danger' ? 'alert' : 'status'}
      aria-atomic="true"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocusWithin(true)}
      onBlur={handleBlur}
      data-toast-tone={item.tone}
    >
      <Icon size={18} className="mf-toast-icon" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
      <div className="mf-toast-body">
        <div className="mf-toast-title">{item.title}</div>
        {item.description && <div className="mf-toast-desc">{item.description}</div>}
      </div>
      <div className="mf-toast-actions">
        {item.action && (
          <button
            type="button"
            className="mf-btn mf-btn-secondary mf-btn-sm mf-toast-action-btn"
            disabled={actionBusy}
            onClick={handleActionClick}
          >
            {item.action.label}
          </button>
        )}
        <button
          type="button"
          className="mf-btn mf-btn-ghost mf-btn-sm mf-toast-dismiss"
          aria-label={dismissLabel}
          onClick={() => onDismiss(item.id)}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const { locale } = useI18n();
  const copy = TOAST_COPY[locale] ?? TOAST_COPY.en;

  const showToast = useCallback((options: ShowToastOptions) => {
    const createdAt = Date.now();
    const { item } = enqueueToast([], { ...options, createdAt });
    setToasts((prev) => enqueueToast(prev, { ...options, id: item.id, createdAt }).queue);
    return item.id;
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => removeToastFromQueue(prev, id));
  }, []);

  const clearToasts = useCallback(() => {
    setToasts(clearToastQueue());
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({ showToast, dismissToast, clearToasts }),
    [showToast, dismissToast, clearToasts],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="mf-toast-viewport"
        role="region"
        aria-label={copy.regionLabel}
        aria-live="polite"
        aria-relevant="additions text"
      >
        {toasts.map((item) => (
          <ToastCard
            key={item.id}
            item={item}
            dismissLabel={copy.dismissLabel}
            onDismiss={dismissToast}
          />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
