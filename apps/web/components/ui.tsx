'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as LabelPrimitive from '@radix-ui/react-label';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  FolderSearch,
  Inbox,
  Info,
  RotateCcw,
  Search,
  ShieldAlert,
  UserSearch,
  X,
} from 'lucide-react';
import { Component, useEffect, useId, useMemo, useState, type ErrorInfo, type ReactNode } from 'react';
import { apiFetch, formatApiError } from '../lib/api';
import { useI18n } from '../lib/i18n';

export const Tabs = TabsPrimitive.Root;
export const TabsList = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <TabsPrimitive.List className={`mf-tabs-list ${className}`}>{children}</TabsPrimitive.List>
);
export const TabsTrigger = ({ value, children }: { value: string; children: ReactNode }) => (
  <TabsPrimitive.Trigger value={value} className="mf-tab-trigger">{children}</TabsPrimitive.Trigger>
);
export const TabsContent = ({ value, children }: { value: string; children: ReactNode }) => (
  <TabsPrimitive.Content value={value}>{children}</TabsPrimitive.Content>
);

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="mf-dialog-overlay" />
      <DialogPrimitive.Content className="mf-dialog-content">
        <div className="mf-row-between" style={{ marginBottom: '0.75rem' }}>
          <div>
            <DialogPrimitive.Title className="mf-h2">{title}</DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className="mf-muted">{description}</DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close asChild>
            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" aria-label={t('close')}>
              <X size={18} />
            </button>
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function ToggleSwitch({
  id,
  checked,
  onCheckedChange,
  label,
  hint,
  disabled,
}: {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <div className="mf-switch-row">
      <div className="mf-stack-sm" style={{ gap: '0.1rem' }}>
        <LabelPrimitive.Root htmlFor={id} className="mf-label" style={{ cursor: disabled ? 'default' : 'pointer' }}>
          {label}
        </LabelPrimitive.Root>
        {hint && <span className="mf-hint">{hint}</span>}
      </div>
      <SwitchPrimitive.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="mf-switch"
      >
        <SwitchPrimitive.Thumb className="mf-switch-thumb" />
      </SwitchPrimitive.Root>
    </div>
  );
}

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  children: ReactNode;
}) {
  return <span className={`mf-badge mf-badge-${tone}`}>{children}</span>;
}

export function Alert({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'success' | 'warning' | 'danger';
  children: ReactNode;
}) {
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning'
        ? ShieldAlert
        : tone === 'danger'
          ? AlertCircle
          : Info;
  return (
    <div className={`mf-alert mf-alert-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon size={18} style={{ flexShrink: 0, marginTop: 2 }} />
      <div style={{ flex: 1 }}>{children}</div>
    </div>
  );
}

export function Field({
  htmlFor,
  label,
  hint,
  error,
  badge,
  children,
}: {
  htmlFor?: string;
  label: string;
  hint?: string;
  error?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mf-field">
      <div className="mf-label">
        <LabelPrimitive.Root htmlFor={htmlFor}>{label}</LabelPrimitive.Root>
        {badge}
      </div>
      {children}
      {hint && !error && <span className="mf-hint">{hint}</span>}
      {error && <span className="mf-error" role="alert">{error}</span>}
    </div>
  );
}

export function Stepper({
  steps,
  currentIndex,
}: {
  steps: string[];
  currentIndex: number;
}) {
  return (
    <ol className="mf-stepper" aria-label="Progress">
      {steps.map((label, idx) => {
        const state = idx < currentIndex ? 'done' : idx === currentIndex ? 'active' : 'upcoming';
        return (
          <li key={label} className="mf-step" data-state={state} aria-current={state === 'active' ? 'step' : undefined}>
            <span>{idx < currentIndex ? '✓' : idx + 1}</span>
            <span>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function Disclosure({
  summary,
  children,
  defaultOpen = false,
}: {
  summary: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details className="mf-disclosure" open={defaultOpen}>
      <summary>{summary}</summary>
      <div>{children}</div>
    </details>
  );
}

export function Skeleton({
  width = '100%',
  height = '1rem',
  rounded = false,
  count = 1,
  className = '',
  label,
}: {
  width?: string | number;
  height?: string | number;
  rounded?: boolean;
  count?: number;
  className?: string;
  label?: string;
}) {
  const rows = Math.max(1, Math.min(12, count));
  return (
    <div className={`mf-stack-sm ${className}`} role={label ? 'status' : undefined} aria-busy="true">
      {label && <span className="mf-sr-only">{label}</span>}
      {Array.from({ length: rows }).map((_, idx) => (
        <span
          key={idx}
          aria-hidden="true"
          className="mf-skeleton"
          style={{
            width: rows > 1 && idx === rows - 1 ? '72%' : width,
            height,
            borderRadius: rounded ? '999px' : undefined,
          }}
        />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  body,
  icon,
  action,
  className = '',
}: {
  title?: string;
  body?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div className={`mf-empty-state ${className}`}>
      <div className="mf-empty-state-icon" aria-hidden="true">
        {icon ?? <Inbox size={20} />}
      </div>
      <h3 className="mf-h3" style={{ margin: 0 }}>{title ?? t('emptyTitle')}</h3>
      <p className="mf-muted" style={{ margin: 0, maxWidth: '46ch' }}>{body ?? t('emptyBody')}</p>
      {action && <div style={{ marginTop: '0.4rem' }}>{action}</div>}
    </div>
  );
}

function ErrorBoundaryFallback({
  title,
  body,
  onReset,
}: {
  title?: string;
  body?: string;
  onReset: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mf-card mf-stack-sm" role="alert">
      <div className="mf-row" style={{ gap: '0.5rem' }}>
        <ShieldAlert size={20} color="var(--mf-danger)" aria-hidden="true" />
        <h2 className="mf-h2" style={{ margin: 0 }}>{title ?? t('errorBoundaryTitle')}</h2>
      </div>
      <p className="mf-muted" style={{ margin: 0 }}>{body ?? t('errorBoundaryBody')}</p>
      <div className="mf-row">
        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={onReset}>
          <RotateCcw size={14} />
          <span>{t('retry')}</span>
        </button>
      </div>
    </div>
  );
}

interface ErrorBoundaryProps {
  children: ReactNode;
  title?: string;
  body?: string;
  fallback?: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Capture redacted client boundary failure without crashing the outer AppShell.
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      void fetch('/api/error-report', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: error?.name || 'ErrorBoundary',
          message: String(error?.message || 'UI render failure').slice(0, 512),
          route: window.location?.pathname || '/',
          digest: info?.componentStack ? String(info.componentStack).split('\n').slice(0, 3).join(' | ').slice(0, 128) : undefined,
        }),
        keepalive: true,
      }).catch(() => {});
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;
      return (
        <ErrorBoundaryFallback
          title={this.props.title}
          body={this.props.body}
          onReset={this.handleReset}
        />
      );
    }
    return this.props.children;
  }
}

export interface LookupAccountOption {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

export function AccountHandlePicker({
  id,
  label,
  placeholder,
  value,
  selectedLabel,
  onSelect,
  disabled,
  excludeAccountIds,
  hint,
  error,
}: {
  id?: string;
  label?: string;
  placeholder?: string;
  value: string | null;
  selectedLabel?: string | null;
  onSelect: (account: LookupAccountOption | null) => void;
  disabled?: boolean;
  excludeAccountIds?: string[];
  hint?: string;
  error?: string;
}) {
  const { t } = useI18n();
  const autoId = useId();
  const inputId = id ?? `account-picker-${autoId}`;
  const listboxId = `${inputId}-listbox`;

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [items, setItems] = useState<LookupAccountOption[]>([]);
  const [pickedDisplay, setPickedDisplay] = useState<string | null>(selectedLabel ?? null);

  useEffect(() => {
    if (selectedLabel !== undefined) {
      setPickedDisplay(selectedLabel);
    } else if (!value) {
      setPickedDisplay(null);
    }
  }, [selectedLabel, value]);

  useEffect(() => {
    if (!open || disabled) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      setFetchError(null);
      const cleanQ = query.trim().replace(/^@/, '');
      void apiFetch<{ accounts?: LookupAccountOption[] }>(
        `superset/accounts/lookup?q=${encodeURIComponent(cleanQ)}`,
      ).then((res) => {
        if (cancelled) return;
        setLoading(false);
        if (!res.ok) {
          setFetchError(formatApiError(res.error, res.status));
          return;
        }
        setItems(res.data.accounts ?? []);
      });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, disabled]);

  const visibleItems = useMemo(() => {
    const excluded = new Set(excludeAccountIds ?? []);
    return items.filter((item) => !excluded.has(item.accountId));
  }, [items, excludeAccountIds]);

  const displaySelected = useMemo(() => {
    if (!value) return null;
    if (pickedDisplay) return pickedDisplay;
    const match = items.find((i) => i.accountId === value);
    if (!match) return '@selected';
    return match.handle ? `@${match.handle}` : (match.stageName ?? '@selected');
  }, [value, pickedDisplay, items]);

  return (
    <Field
      htmlFor={inputId}
      label={label ?? t('accountPickerLabel')}
      hint={hint}
      error={error ?? fetchError ?? undefined}
      badge={
        displaySelected ? (
          <Badge tone="success">
            <UserSearch size={12} />
            {displaySelected}
          </Badge>
        ) : undefined
      }
    >
      <div className="mf-picker-wrap">
        <div className="mf-row" style={{ gap: '0.45rem' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
            <Search
              size={15}
              aria-hidden="true"
              style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--mf-ink-muted)', pointerEvents: 'none' }}
            />
            <input
              id={inputId}
              type="search"
              role="combobox"
              className="mf-input"
              style={{ paddingLeft: 36 }}
              value={query}
              disabled={disabled}
              placeholder={placeholder ?? t('accountPickerPlaceholder')}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-controls={listboxId}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
            />
          </div>
          {value && (
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              disabled={disabled}
              aria-label={t('clearFilters')}
              onClick={() => {
                setPickedDisplay(null);
                setQuery('');
                onSelect(null);
              }}
            >
              <X size={14} />
              <span>{t('close')}</span>
            </button>
          )}
        </div>

        {open && (
          <div id={listboxId} role="listbox" aria-label={label ?? t('accountPickerLabel')} className="mf-picker-list">
            {loading ? (
              <div style={{ padding: '0.35rem' }}>
                <Skeleton count={2} label={t('loading')} />
              </div>
            ) : visibleItems.length === 0 ? (
              <p className="mf-muted" style={{ margin: 0, padding: '0.45rem 0.6rem' }}>{t('accountPickerEmpty')}</p>
            ) : (
              visibleItems.map((item) => {
                const isSelected = item.accountId === value;
                const primary = item.handle ? `@${item.handle}` : (item.stageName ?? 'Creator');
                return (
                  <button
                    key={item.accountId}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-selected={isSelected}
                    className="mf-picker-item"
                    onClick={() => {
                      setPickedDisplay(primary);
                      setQuery(primary);
                      setOpen(false);
                      onSelect(item);
                    }}
                  >
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <strong>{primary}</strong>
                      {item.handle && item.stageName ? (
                        <span className="mf-muted" style={{ marginLeft: '0.4rem' }}>{item.stageName}</span>
                      ) : null}
                    </span>
                    {isSelected && <Check size={14} aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>
    </Field>
  );
}

export type LookupResourceType = 'project' | 'channel' | 'event' | 'opportunity';

export interface LookupResourceOption {
  id: string;
  label: string;
  type: LookupResourceType;
}

export function ResourcePicker({
  id,
  label,
  placeholder,
  resourceType,
  value,
  selectedLabel,
  onSelect,
  disabled,
  hint,
  error,
}: {
  id?: string;
  label?: string;
  placeholder?: string;
  resourceType?: LookupResourceType;
  value: string | null;
  selectedLabel?: string | null;
  onSelect: (resource: LookupResourceOption | null) => void;
  disabled?: boolean;
  hint?: string;
  error?: string;
}) {
  const { t } = useI18n();
  const autoId = useId();
  const inputId = id ?? `resource-picker-${autoId}`;
  const listboxId = `${inputId}-listbox`;

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [items, setItems] = useState<LookupResourceOption[]>([]);
  const [pickedDisplay, setPickedDisplay] = useState<string | null>(selectedLabel ?? null);

  useEffect(() => {
    if (selectedLabel !== undefined) {
      setPickedDisplay(selectedLabel);
    } else if (!value) {
      setPickedDisplay(null);
    }
  }, [selectedLabel, value]);

  useEffect(() => {
    if (!open || disabled) return;
    let cancelled = false;
    setLoading(true);
    setFetchError(null);
    void apiFetch<{ resources?: LookupResourceOption[] }>('superset/resources/lookup').then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (!res.ok) {
        setFetchError(formatApiError(res.error, res.status));
        return;
      }
      setItems(res.data.resources ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [open, disabled]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (resourceType && item.type !== resourceType) return false;
      if (!q) return true;
      return item.label.toLowerCase().includes(q) || item.type.toLowerCase().includes(q);
    });
  }, [items, resourceType, query]);

  const displaySelected = useMemo(() => {
    if (!value) return null;
    if (pickedDisplay) return pickedDisplay;
    const match = items.find((i) => i.id === value);
    return match?.label ?? null;
  }, [value, pickedDisplay, items]);

  return (
    <Field
      htmlFor={inputId}
      label={label ?? t('resourcePickerLabel')}
      hint={hint}
      error={error ?? fetchError ?? undefined}
      badge={
        displaySelected ? (
          <Badge tone="info">
            <FolderSearch size={12} />
            {displaySelected}
          </Badge>
        ) : undefined
      }
    >
      <div className="mf-picker-wrap">
        <div className="mf-row" style={{ gap: '0.45rem' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
            <Search
              size={15}
              aria-hidden="true"
              style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--mf-ink-muted)', pointerEvents: 'none' }}
            />
            <input
              id={inputId}
              type="search"
              role="combobox"
              className="mf-input"
              style={{ paddingLeft: 36 }}
              value={query}
              disabled={disabled}
              placeholder={placeholder ?? t('resourcePickerPlaceholder')}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-controls={listboxId}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
            />
          </div>
          {value && (
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              disabled={disabled}
              aria-label={t('clearFilters')}
              onClick={() => {
                setPickedDisplay(null);
                setQuery('');
                onSelect(null);
              }}
            >
              <X size={14} />
              <span>{t('close')}</span>
            </button>
          )}
        </div>

        {open && (
          <div id={listboxId} role="listbox" aria-label={label ?? t('resourcePickerLabel')} className="mf-picker-list">
            {loading ? (
              <div style={{ padding: '0.35rem' }}>
                <Skeleton count={2} label={t('loading')} />
              </div>
            ) : filtered.length === 0 ? (
              <p className="mf-muted" style={{ margin: 0, padding: '0.45rem 0.6rem' }}>{t('resourcePickerEmpty')}</p>
            ) : (
              filtered.map((item) => {
                const isSelected = item.id === value;
                return (
                  <button
                    key={`${item.type}:${item.id}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-selected={isSelected}
                    className="mf-picker-item"
                    onClick={() => {
                      setPickedDisplay(item.label);
                      setQuery(item.label);
                      setOpen(false);
                      onSelect(item);
                    }}
                  >
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.label}
                    </span>
                    <span className="mf-row" style={{ gap: '0.35rem', flexShrink: 0 }}>
                      <Badge tone="neutral">{item.type}</Badge>
                      {isSelected && <Check size={14} aria-hidden="true" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>
    </Field>
  );
}
