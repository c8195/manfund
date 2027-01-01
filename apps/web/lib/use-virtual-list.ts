'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getSessionStorageSafe,
  readScrollOffset,
  writeScrollOffset,
} from './scroll-storage.ts';

export interface ComputeVirtualWindowInput {
  count: number;
  scrollOffset: number;
  viewportHeight: number;
  overscan?: number;
  getItemSize: (index: number) => number;
}

export interface VirtualItemLayout {
  index: number;
  start: number;
  size: number;
}

export interface VirtualWindowResult {
  startIndex: number;
  endIndex: number;
  totalSize: number;
  offsetTop: number;
  offsetBottom: number;
  items: VirtualItemLayout[];
}

export function computeVirtualWindow({
  count,
  scrollOffset,
  viewportHeight,
  overscan = 4,
  getItemSize,
}: ComputeVirtualWindowInput): VirtualWindowResult {
  if (!Number.isFinite(count) || count <= 0) {
    return {
      startIndex: 0,
      endIndex: -1,
      totalSize: 0,
      offsetTop: 0,
      offsetBottom: 0,
      items: [],
    };
  }

  const totalCount = Math.floor(count);
  const clampedScroll = Number.isFinite(scrollOffset) ? Math.max(0, scrollOffset) : 0;
  const clampedViewport = Number.isFinite(viewportHeight) ? Math.max(0, viewportHeight) : 0;
  const safeOverscan = Number.isFinite(overscan) ? Math.max(0, Math.floor(overscan)) : 4;

  const starts = new Float64Array(totalCount);
  const sizes = new Float64Array(totalCount);
  let cursor = 0;

  for (let i = 0; i < totalCount; i += 1) {
    const rawSize = getItemSize(i);
    const size = Number.isFinite(rawSize) && rawSize >= 1 ? rawSize : 1;
    starts[i] = cursor;
    sizes[i] = size;
    cursor += size;
  }

  const totalSize = cursor;
  const viewportEnd = clampedScroll + clampedViewport;

  // Binary search for first item whose bottom > clampedScroll
  let low = 0;
  let high = totalCount - 1;
  let firstVisible = totalCount - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (starts[mid] + sizes[mid] > clampedScroll) {
      firstVisible = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  let lastVisible = firstVisible;
  while (lastVisible + 1 < totalCount && starts[lastVisible + 1] < viewportEnd) {
    lastVisible += 1;
  }

  const startIndex = Math.max(0, firstVisible - safeOverscan);
  const endIndex = Math.min(totalCount - 1, lastVisible + safeOverscan);

  const offsetTop = starts[startIndex];
  const lastEnd = starts[endIndex] + sizes[endIndex];
  const offsetBottom = Math.max(0, totalSize - lastEnd);

  const items: VirtualItemLayout[] = [];
  for (let i = startIndex; i <= endIndex; i += 1) {
    items.push({
      index: i,
      start: starts[i],
      size: sizes[i],
    });
  }

  return {
    startIndex,
    endIndex,
    totalSize,
    offsetTop,
    offsetBottom,
    items,
  };
}

export interface UseVirtualListOptions {
  count: number;
  estimateSize: number | ((index: number) => number);
  getItemKey: (index: number) => string;
  overscan?: number;
  scrollKey?: string;
  accountId?: string | null;
}

export function useVirtualList({
  count,
  estimateSize,
  getItemKey,
  overscan = 4,
  scrollKey,
  accountId,
}: UseVirtualListOptions) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const heightCacheRef = useRef<Map<string, number>>(new Map());
  const elementMapRef = useRef<Map<HTMLElement, string>>(new Map());
  const observerRef = useRef<ResizeObserver | null>(null);
  const restoredForAccountRef = useRef<string | null>(null);

  const [measureVersion, setMeasureVersion] = useState(0);
  const [scrollOffset, setScrollOffset] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(960);

  const getEstimated = useCallback(
    (index: number) => {
      const val = typeof estimateSize === 'function' ? estimateSize(index) : estimateSize;
      return Number.isFinite(val) && val >= 1 ? val : 120;
    },
    [estimateSize],
  );

  const getItemSize = useCallback(
    (index: number) => {
      const key = getItemKey(index);
      const cached = heightCacheRef.current.get(key);
      if (typeof cached === 'number' && Number.isFinite(cached) && cached >= 1) {
        return cached;
      }
      return getEstimated(index);
    },
    [getItemKey, getEstimated],
  );

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const key = elementMapRef.current.get(el);
        if (!key) continue;
        const nextHeight = Math.round(entry.contentRect.height);
        if (nextHeight >= 1) {
          const prev = heightCacheRef.current.get(key);
          if (prev === undefined || Math.abs(prev - nextHeight) >= 2) {
            heightCacheRef.current.set(key, nextHeight);
            changed = true;
          }
        }
      }
      if (changed) {
        setMeasureVersion((v) => v + 1);
      }
    });
    observerRef.current = observer;
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, []);

  const measureItem = useCallback(
    (index: number) => {
      const key = getItemKey(index);
      return (el: HTMLElement | null) => {
        const observer = observerRef.current;
        if (!el) return;
        const prevKey = elementMapRef.current.get(el);
        if (prevKey !== key) {
          elementMapRef.current.set(el, key);
          if (observer) {
            observer.observe(el);
          }
        }
        const rect = el.getBoundingClientRect();
        if (rect.height >= 1) {
          const rounded = Math.round(rect.height);
          const cached = heightCacheRef.current.get(key);
          if (cached === undefined || Math.abs(cached - rounded) >= 2) {
            heightCacheRef.current.set(key, rounded);
          }
        }
      };
    },
    [getItemKey],
  );

  // Restore saved scroll position once items load for this accountId + scrollKey
  useEffect(() => {
    if (!scrollKey || typeof window === 'undefined' || count === 0) return;
    const token = `${accountId ?? 'anon'}:${scrollKey}`;
    if (restoredForAccountRef.current === token) return;
    restoredForAccountRef.current = token;
    const saved = readScrollOffset(getSessionStorageSafe(), accountId, scrollKey);
    if (saved > 0) {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: saved, behavior: 'auto' });
      });
    }
  }, [accountId, scrollKey, count]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId = 0;

    const syncMetrics = () => {
      rafId = 0;
      const vh = window.innerHeight || 960;
      const container = containerRef.current;
      let nextOffset = window.scrollY;
      if (container) {
        const rect = container.getBoundingClientRect();
        const containerTop = rect.top + window.scrollY;
        nextOffset = Math.max(0, window.scrollY - containerTop);
      }
      setViewportHeight(vh);
      setScrollOffset(nextOffset);
      if (scrollKey) {
        writeScrollOffset(getSessionStorageSafe(), accountId, scrollKey, window.scrollY);
      }
    };

    const scheduleSync = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(syncMetrics);
    };

    syncMetrics();
    window.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });
    return () => {
      window.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [accountId, scrollKey]);

  const windowResult = useMemo(
    () =>
      computeVirtualWindow({
        count,
        scrollOffset,
        viewportHeight,
        overscan,
        getItemSize,
      }),
    // measureVersion intentionally invalidates cached item heights
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [count, scrollOffset, viewportHeight, overscan, getItemSize, measureVersion],
  );

  const scrollToIndex = useCallback(
    (targetIndex: number) => {
      if (typeof window === 'undefined' || targetIndex < 0 || targetIndex >= count) return;
      let offset = 0;
      for (let i = 0; i < targetIndex; i += 1) {
        offset += getItemSize(i);
      }
      const container = containerRef.current;
      const containerTop = container ? container.getBoundingClientRect().top + window.scrollY : 0;
      window.scrollTo({ top: Math.max(0, containerTop + offset), behavior: 'smooth' });
    },
    [count, getItemSize],
  );

  return {
    containerRef,
    windowResult,
    getItemSize,
    measureItem,
    scrollToIndex,
  };
}
