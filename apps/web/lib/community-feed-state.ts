import type { InfiniteData } from '@tanstack/react-query';
import type { FeedPost } from '../components/feed-post-card';

export interface TimelineResponse {
  posts: FeedPost[];
  nextCursor: string | null;
}

export type FeedInfiniteData = InfiniteData<TimelineResponse, string | null>;

export type CommunityFeedTab = 'all' | 'following' | 'tag';

export function buildCommunityFeedKey(
  accountId: string | null | undefined,
  tab: CommunityFeedTab,
  activeTag: string,
  authorFilterHandle: string,
) {
  return ['community-feed', accountId ?? 'anon', tab, activeTag, authorFilterHandle] as const;
}

export function createSocialRequestId(prefix = 'soc'): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function patchPostFieldsInPages(
  data: FeedInfiniteData | undefined,
  postId: string,
  patch: Partial<FeedPost>,
): FeedInfiniteData | undefined {
  if (!data) return data;
  let changed = false;
  const pages = data.pages.map((page) => {
    let pageChanged = false;
    const posts = page.posts.map((post) => {
      if (post.id !== postId) return post;
      pageChanged = true;
      changed = true;
      return { ...post, ...patch };
    });
    return pageChanged ? { ...page, posts } : page;
  });
  return changed ? { ...data, pages } : data;
}

export interface RollbackFieldResult<T> {
  data: T;
  reverted: boolean;
  ambiguous: boolean;
}

/**
 * Reverts ONLY the specified fields on `postId` if their current cached values
 * still match what this mutation optimistically wrote. Never restores the whole
 * infinite-query snapshot so concurrent mutations (post B), realtime updates
 * (post C), and newly fetched pages (page 2) remain intact.
 */
export function rollbackPostFieldsInPages<K extends keyof FeedPost>(
  data: FeedInfiniteData | undefined,
  postId: string,
  previousFields: Pick<FeedPost, K>,
  expectedOptimisticFields: Pick<FeedPost, K>,
): RollbackFieldResult<FeedInfiniteData | undefined> {
  if (!data) return { data, reverted: false, ambiguous: true };
  let found = false;
  let reverted = false;
  let ambiguous = false;

  const keys = Object.keys(expectedOptimisticFields) as K[];
  const pages = data.pages.map((page) => {
    let pageChanged = false;
    const posts = page.posts.map((post) => {
      if (post.id !== postId) return post;
      found = true;
      const nextPatch: Partial<FeedPost> = {};
      let hasRevert = false;
      for (const k of keys) {
        if (Object.is(post[k], expectedOptimisticFields[k])) {
          nextPatch[k] = previousFields[k];
          hasRevert = true;
        } else {
          ambiguous = true;
        }
      }
      if (!hasRevert) return post;
      pageChanged = true;
      reverted = true;
      return { ...post, ...nextPatch };
    });
    return pageChanged ? { ...page, posts } : page;
  });

  if (!found) {
    return { data, reverted: false, ambiguous: true };
  }
  return {
    data: reverted ? { ...data, pages } : data,
    reverted,
    ambiguous,
  };
}

export interface CapturedPostLocation {
  post: FeedPost;
  pageIndex: number;
  itemIndex: number;
}

export function capturePostLocation(
  data: FeedInfiniteData | undefined,
  postId: string,
): CapturedPostLocation | null {
  if (!data) return null;
  for (let pageIndex = 0; pageIndex < data.pages.length; pageIndex++) {
    const posts = data.pages[pageIndex].posts;
    const itemIndex = posts.findIndex((p) => p.id === postId);
    if (itemIndex !== -1) {
      return { post: posts[itemIndex], pageIndex, itemIndex };
    }
  }
  return null;
}

/**
 * Re-inserts a single optimistically deleted post without wiping concurrent
 * edits, reactions, or newly fetched pages.
 */
export function restoreRemovedPostInPages(
  data: FeedInfiniteData | undefined,
  location: CapturedPostLocation,
): FeedInfiniteData | undefined {
  if (!data || data.pages.length === 0) return data;
  const alreadyPresent = data.pages.some((page) => page.posts.some((p) => p.id === location.post.id));
  if (alreadyPresent) return data;

  const targetPageIndex = Math.min(Math.max(0, location.pageIndex), data.pages.length - 1);
  const pages = data.pages.map((page, idx) => {
    if (idx !== targetPageIndex) return page;
    const posts = [...page.posts];
    const insertAt = Math.min(Math.max(0, location.itemIndex), posts.length);
    posts.splice(insertAt, 0, location.post);
    return { ...page, posts };
  });
  return { ...data, pages };
}

export function rollbackSetMember(
  current: Set<string> | undefined,
  memberId: string,
  previousPresent: boolean,
  expectedOptimisticPresent: boolean,
): RollbackFieldResult<Set<string>> {
  const base = current ?? new Set<string>();
  const currentlyPresent = base.has(memberId);
  if (currentlyPresent !== expectedOptimisticPresent) {
    return { data: new Set(base), reverted: false, ambiguous: true };
  }
  const next = new Set(base);
  if (previousPresent) next.add(memberId);
  else next.delete(memberId);
  return { data: next, reverted: true, ambiguous: false };
}
