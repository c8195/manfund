'use client';

import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react';

export type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

interface TriggerHandlers {
  'aria-describedby'?: string;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  onBlur?: (event: FocusEvent<HTMLElement>) => void;
  onMouseEnter?: (event: MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (event: MouseEvent<HTMLElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
}

function mergeDescribedBy(existing: unknown, tooltipId: string, open: boolean): string | undefined {
  const tokens = typeof existing === 'string'
    ? existing.split(/\s+/).filter(Boolean)
    : [];
  const filtered = tokens.filter((id) => id !== tooltipId);
  if (open) filtered.push(tooltipId);
  return filtered.length > 0 ? filtered.join(' ') : undefined;
}

export function Tooltip({
  content,
  children,
  side = 'top',
}: {
  content: ReactNode;
  children: ReactElement;
  side?: TooltipSide;
}) {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);

  const hasContent =
    content !== null &&
    content !== undefined &&
    (typeof content !== 'string' || content.trim().length > 0);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const handleDocKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', handleDocKeyDown);
    return () => document.removeEventListener('keydown', handleDocKeyDown);
  }, [open]);

  if (!hasContent) {
    return <>{children}</>;
  }

  const childProps = isValidElement(children)
    ? (children.props as TriggerHandlers)
    : null;

  const trigger = isValidElement(children) && childProps
    ? cloneElement(children as ReactElement<TriggerHandlers>, {
        'aria-describedby': mergeDescribedBy(childProps['aria-describedby'], tooltipId, open),
        onFocus: (event: FocusEvent<HTMLElement>) => {
          childProps.onFocus?.(event);
          setOpen(true);
        },
        onBlur: (event: FocusEvent<HTMLElement>) => {
          childProps.onBlur?.(event);
          setOpen(false);
        },
        onMouseEnter: (event: MouseEvent<HTMLElement>) => {
          childProps.onMouseEnter?.(event);
          setOpen(true);
        },
        onMouseLeave: (event: MouseEvent<HTMLElement>) => {
          childProps.onMouseLeave?.(event);
          setOpen(false);
        },
        onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
          childProps.onKeyDown?.(event);
          if (event.key === 'Escape') {
            close();
          }
        },
      })
    : (
        <span
          tabIndex={0}
          aria-describedby={open ? tooltipId : undefined}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') close();
          }}
        >
          {children}
        </span>
      );

  return (
    <span className="mf-tooltip-anchor" data-side={side}>
      {trigger}
      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className="mf-tooltip"
          data-side={side}
        >
          {content}
        </span>
      )}
    </span>
  );
}

export function DisabledReason({
  disabled,
  reason,
  children,
  side = 'top',
}: {
  disabled: boolean;
  reason: string;
  children: ReactNode;
  side?: TooltipSide;
}) {
  if (!disabled || !reason.trim()) {
    return <>{children}</>;
  }

  return (
    <Tooltip content={reason} side={side}>
      <span
        className="mf-disabled-reason"
        tabIndex={0}
        aria-disabled="true"
      >
        {children}
      </span>
    </Tooltip>
  );
}
