'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as LabelPrimitive from '@radix-ui/react-label';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { AlertCircle, CheckCircle2, Info, ShieldAlert, X } from 'lucide-react';
import type { ReactNode } from 'react';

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
            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" aria-label="Close dialog">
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
