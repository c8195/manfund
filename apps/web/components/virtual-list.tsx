'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useVirtualList } from '../lib/use-virtual-list';

export interface VirtualListProps<T> {
  items: readonly T[];
  estimateSize?: number | ((index: number) => number);
  getItemKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  overscan?: number;
  scrollKey?: string;
  accountId?: string | null;
  className?: string;
  itemClassName?: string;
  gap?: number;
  untilFoundLimit?: number;
  ariaLabel?: string;
}

function UntilFoundSlot({
  itemKey,
  itemStart,
  itemSize,
  onBeforeMatch,
  children,
}: {
  itemKey: string;
  itemStart: number;
  itemSize: number;
  onBeforeMatch: () => void;
  children: ReactNode;
}) {
  const slotRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    el.setAttribute('hidden', 'until-found');
    const handleBeforeMatch = () => {
      el.removeAttribute('hidden');
      onBeforeMatch();
    };
    el.addEventListener('beforematch', handleBeforeMatch);
    return () => {
      el.removeEventListener('beforematch', handleBeforeMatch);
    };
  }, [onBeforeMatch]);

  return (
    <div
      ref={slotRef}
      data-virtual-offscreen-key={itemKey}
      style={{
        position: 'absolute',
        top: itemStart,
        left: 0,
        right: 0,
        containIntrinsicSize: `auto ${itemSize}px`,
        pointerEvents: 'none',
      }}
    >
      {children}
    </div>
  );
}

export function VirtualList<T>({
  items,
  estimateSize = 260,
  getItemKey,
  renderItem,
  overscan = 5,
  scrollKey,
  accountId,
  className = 'mf-stack',
  itemClassName = '',
  gap = 16,
  untilFoundLimit = 200,
  ariaLabel,
}: VirtualListProps<T>) {
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});

  const { containerRef, windowResult, getItemSize, measureItem, scrollToIndex } = useVirtualList({
    count: items.length,
    estimateSize: (idx) => {
      const base = typeof estimateSize === 'function' ? estimateSize(idx) : estimateSize;
      return base + gap;
    },
    getItemKey: (idx) => {
      const item = items[idx];
      return item ? getItemKey(item, idx) : String(idx);
    },
    overscan,
    scrollKey,
    accountId,
  });

  if (items.length === 0) {
    return null;
  }

  const keepUntilFound = items.length <= untilFoundLimit;

  const offscreenBefore: Array<{ index: number; start: number; size: number; key: string }> = [];
  const offscreenAfter: Array<{ index: number; start: number; size: number; key: string }> = [];

  if (keepUntilFound && windowResult.endIndex >= windowResult.startIndex) {
    let cursor = 0;
    for (let i = 0; i < items.length; i += 1) {
      const size = getItemSize(i);
      const key = getItemKey(items[i], i);
      if (i < windowResult.startIndex && !revealedKeys[key]) {
        offscreenBefore.push({ index: i, start: cursor, size, key });
      } else if (i > windowResult.endIndex && !revealedKeys[key]) {
        offscreenAfter.push({ index: i, start: cursor, size, key });
      }
      cursor += size;
    }
  }

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ position: 'relative' }}
      aria-label={ariaLabel}
      data-virtual-total={items.length}
      data-virtual-start={windowResult.startIndex}
      data-virtual-end={windowResult.endIndex}
    >
      {windowResult.offsetTop > 0 && (
        <div aria-hidden="true" style={{ height: windowResult.offsetTop, flexShrink: 0 }} />
      )}

      {offscreenBefore.map((entry) => (
        <UntilFoundSlot
          key={`uf-${entry.key}`}
          itemKey={entry.key}
          itemStart={entry.start}
          itemSize={entry.size}
          onBeforeMatch={() => {
            setRevealedKeys((prev) => ({ ...prev, [entry.key]: true }));
            scrollToIndex(entry.index);
          }}
        >
          {renderItem(items[entry.index], entry.index)}
        </UntilFoundSlot>
      ))}

      {items.map((item, index) => {
        const key = getItemKey(item, index);
        const inWindow = index >= windowResult.startIndex && index <= windowResult.endIndex;
        if (!inWindow && !revealedKeys[key]) {
          return null;
        }
        const size = getItemSize(index);
        return (
          <div
            key={key}
            ref={measureItem(index)}
            className={itemClassName}
            data-virtual-index={index}
            style={{
              contentVisibility: 'auto',
              containIntrinsicSize: `auto ${size}px`,
            }}
          >
            {renderItem(item, index)}
          </div>
        );
      })}

      {offscreenAfter.map((entry) => (
        <UntilFoundSlot
          key={`uf-${entry.key}`}
          itemKey={entry.key}
          itemStart={entry.start}
          itemSize={entry.size}
          onBeforeMatch={() => {
            setRevealedKeys((prev) => ({ ...prev, [entry.key]: true }));
            scrollToIndex(entry.index);
          }}
        >
          {renderItem(items[entry.index], entry.index)}
        </UntilFoundSlot>
      ))}

      {windowResult.offsetBottom > 0 && (
        <div aria-hidden="true" style={{ height: windowResult.offsetBottom, flexShrink: 0 }} />
      )}
    </div>
  );
}
