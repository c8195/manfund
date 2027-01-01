import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  buildCommunityFeedKey,
  capturePostLocation,
  createSocialRequestId,
  patchPostFieldsInPages,
  restoreRemovedPostInPages,
  rollbackPostFieldsInPages,
  rollbackSetMember,
} from './community-feed-state.ts';
import {
  applySearchFailure,
  applySearchResponse,
  beginSearchRequest,
  buildSearchFingerprint,
  canUseSearchCursor,
  createInitialSearchState,
  invalidateSearchForFilters,
  readSearchFiltersFromParams,
  serializeSearchFiltersToParams,
} from './search-state.ts';

function makePost(id, overrides = {}) {
  return {
    id,
    authorId: '00000000-0000-4000-8000-000000000001',
    authorHandle: 'creator',
    authorStageName: 'Creator',
    postKind: 'NOTE',
    title: '',
    body: `Post ${id}`,
    visibility: 'PUBLIC',
    tags: [],
    hashtags: [],
    contentWarning: '',
    language: 'en',
    likeCount: 1,
    repostCount: 0,
    replyCount: 0,
    viewerLiked: false,
    viewerReposted: false,
    viewerBookmarked: false,
    createdAt: '2026-12-30T10:00:00Z',
    updatedAt: '2026-12-30T10:00:00Z',
    attachments: [],
    ...overrides,
  };
}

test('J08: targeted rollback preserves concurrent save on B, realtime count on C, and page 2', () => {
  const page1 = {
    posts: [makePost('A', { likeCount: 5 }), makePost('B', { viewerBookmarked: false }), makePost('C', { likeCount: 10 })],
    nextCursor: 'cursor-1',
  };
  let cache = { pages: [page1], pageParams: [null] };

  // Optimistic like on A
  const prevA = { viewerLiked: false, likeCount: 5 };
  const optA = { viewerLiked: true, likeCount: 6 };
  cache = patchPostFieldsInPages(cache, 'A', optA);

  // Concurrent bookmark on B
  cache = patchPostFieldsInPages(cache, 'B', { viewerBookmarked: true });
  // Realtime count update on C
  cache = patchPostFieldsInPages(cache, 'C', { likeCount: 17 });
  // Page 2 loaded while A is in flight
  cache = {
    pages: [...cache.pages, { posts: [makePost('D', { likeCount: 2 })], nextCursor: null }],
    pageParams: [null, 'cursor-1'],
  };

  // Now like A fails — ONLY A's affected fields must revert
  const rolled = rollbackPostFieldsInPages(cache, 'A', prevA, optA);
  assert.equal(rolled.reverted, true);
  assert.equal(rolled.ambiguous, false);

  const byId = new Map(rolled.data.pages.flatMap((p) => p.posts).map((p) => [p.id, p]));
  assert.equal(rolled.data.pages.length, 2, 'page 2 must survive rollback of A');
  assert.equal(byId.get('A').viewerLiked, false);
  assert.equal(byId.get('A').likeCount, 5);
  assert.equal(byId.get('B').viewerBookmarked, true, 'concurrent save on B must survive');
  assert.equal(byId.get('C').likeCount, 17, 'realtime count on C must survive');
  assert.equal(byId.get('D').likeCount, 2, 'page 2 post D must survive');
});

test('J08: ambiguous rollback does not clobber newer realtime update on A', () => {
  const initial = { pages: [{ posts: [makePost('A', { viewerLiked: true, likeCount: 12 })], nextCursor: null }], pageParams: [null] };
  const rolled = rollbackPostFieldsInPages(initial, 'A', { viewerLiked: false, likeCount: 5 }, { viewerLiked: true, likeCount: 6 });
  assert.equal(rolled.ambiguous, true);
  assert.equal(rolled.data.pages[0].posts[0].likeCount, 12, 'newer realtime count must not be overwritten');
  assert.equal(rolled.data.pages[0].posts[0].viewerLiked, false, 'uncontested matching field still reverts');
});

test('J08: delete restore re-inserts only the removed post without wiping page 2 or B changes', () => {
  let cache = {
    pages: [{ posts: [makePost('A'), makePost('B', { viewerBookmarked: false })], nextCursor: 'c1' }],
    pageParams: [null],
  };
  const loc = capturePostLocation(cache, 'A');
  assert.ok(loc && loc.pageIndex === 0 && loc.itemIndex === 0);

  cache = {
    pages: [
      { posts: [makePost('B', { viewerBookmarked: true })], nextCursor: 'c1' },
      { posts: [makePost('C')], nextCursor: null },
    ],
    pageParams: [null, 'c1'],
  };
  const restored = restoreRemovedPostInPages(cache, loc);
  assert.equal(restored.pages[0].posts[0].id, 'A');
  assert.equal(restored.pages[0].posts[1].viewerBookmarked, true);
  assert.equal(restored.pages[1].posts[0].id, 'C');
});

test('J08: thread-mute set rollback reverts only target rootId and feed keys isolate accounts/variants', () => {
  const set = new Set(['root-a', 'root-b']);
  const res = rollbackSetMember(set, 'root-a', false, true);
  assert.equal(res.reverted, true);
  assert.equal(res.ambiguous, false);
  assert.equal(res.data.has('root-a'), false);
  assert.equal(res.data.has('root-b'), true);

  const k1 = buildCommunityFeedKey('acct-1', 'all', '', '');
  const k2 = buildCommunityFeedKey('acct-2', 'all', '', '');
  const k3 = buildCommunityFeedKey('acct-1', 'tag', 'camera', '');
  assert.notDeepEqual(k1, k2);
  assert.notDeepEqual(k1, k3);
  assert.notEqual(createSocialRequestId('like'), createSocialRequestId('like'));
});

test('J10: delayed A, type B, press Show more before debounce, and B failure never mix results or cursors', () => {
  let state = createInitialSearchState();
  const filtersA = { q: 'camera', language: 'telugu', region: 'Hyderabad', payStatus: 'PAID', format: 'film' };
  const filtersB = { q: 'editor', language: 'telugu', region: 'Hyderabad', payStatus: 'PAID', format: 'film' };

  const reqA = beginSearchRequest(state, filtersA, null);
  state = reqA.state;
  state = applySearchResponse(state, {
    fingerprint: reqA.fingerprint,
    cursor: null,
    items: [{ id: 'opp-a1' }],
    profiles: [{ accountId: 'p-a1' }],
    total: 12,
    expanded: ['camera'],
    nextCursor: 'cursor-A',
  });
  assert.equal(canUseSearchCursor(state, filtersA), true);

  // User types B — immediately invalidated before debounce fires
  state = invalidateSearchForFilters(state, filtersB);
  assert.equal(state.items.length, 0);
  assert.equal(state.nextCursor, null);
  assert.equal(canUseSearchCursor(state, filtersB), false);
  assert.equal(canUseSearchCursor(state, filtersA), false);

  // Attempting to paginate with stale cursor-A under filtersB strips cursor safely
  const forcedPaginate = beginSearchRequest(state, filtersB, 'cursor-A');
  assert.equal(forcedPaginate.safeCursor, null);
  state = forcedPaginate.state;

  // Delayed response for A arrives AFTER user changed to B — ignored
  const afterDelayedA = applySearchResponse(state, {
    fingerprint: reqA.fingerprint,
    cursor: null,
    items: [{ id: 'opp-a-stale' }],
    profiles: [],
    total: 99,
    expanded: [],
    nextCursor: 'cursor-A-stale',
  });
  assert.equal(afterDelayedA.items.length, 0);
  assert.equal(afterDelayedA.nextCursor, null);

  // B fails — must show error with empty results (never stale A rows)
  const afterFailB = applySearchFailure(afterDelayedA, {
    fingerprint: buildSearchFingerprint(filtersB),
    cursor: null,
    error: 'Search unavailable',
  });
  assert.equal(afterFailB.error, 'Search unavailable');
  assert.equal(afterFailB.items.length, 0);
  assert.equal(afterFailB.nextCursor, null);
  assert.equal(afterFailB.hasResolvedCurrent, true);
});

test('J10: URL filter serialization round-trips and normalizes fingerprint consistently', () => {
  const qs = serializeSearchFiltersToParams({
    q: '  DP ',
    language: 'Telugu',
    region: ' Hyderabad ',
    payStatus: 'paid',
    format: 'FILM',
  });
  const parsed = readSearchFiltersFromParams(`?${qs}`);
  assert.deepEqual(parsed, {
    q: 'DP',
    language: 'telugu',
    region: 'Hyderabad',
    payStatus: 'PAID',
    format: 'film',
  });
  assert.equal(
    buildSearchFingerprint({ q: '  DP ', language: 'TELUGU', region: 'HYDERABAD', payStatus: 'paid', format: 'FILM' }),
    buildSearchFingerprint(parsed),
  );
});

test('J09/J10/J11 UI source contracts: desired state, Show more, split dialogs, no exposed internal codes', () => {
  const communitySrc = readFileSync(new URL('../app/community/page.tsx', import.meta.url), 'utf8');
  const searchSrc = readFileSync(new URL('../app/search/page.tsx', import.meta.url), 'utf8');
  const appsSrc = readFileSync(new URL('../app/applications/page.tsx', import.meta.url), 'utf8');
  const profileEditSrc = readFileSync(new URL('../app/profile/edit/page.tsx', import.meta.url), 'utf8');
  const pollSrc = readFileSync(new URL('../components/feed/feed-poll-widget.tsx', import.meta.url), 'utf8');

  // J09 desired state & requestId in clients
  assert.match(communitySrc, /liked:\s*vars\.desiredLiked,\s*requestId:\s*vars\.requestId/);
  assert.match(communitySrc, /reposted:\s*vars\.desiredReposted,\s*requestId:\s*vars\.requestId/);
  assert.match(communitySrc, /saved:\s*vars\.desiredSaved,\s*requestId:\s*vars\.requestId/);
  assert.match(communitySrc, /following:\s*!unfollow,\s*requestId:\s*createSocialRequestId\('follow'\)/);
  assert.match(pollSrc, /voteSeqRef/);
  assert.match(pollSrc, /requestId:\s*createSocialRequestId\('vote'\)/);

  // J10 pagination button copy
  assert.match(searchSrc, />\s*Show more\s*</);
  assert.doesNotMatch(searchSrc, /Load next page \(keyset cursor\)/);

  // J11 split component and removed internal codes
  assert.match(communitySrc, /<CommunityDialogs\b/);
  assert.doesNotMatch(communitySrc, /FEP-044f/);
  assert.doesNotMatch(searchSrc, /B05 ·|MF-156|Security-barrier view/);
  assert.doesNotMatch(appsSrc, /B06 ·|B07 —/);
  assert.doesNotMatch(profileEditSrc, /B04 ·|>MF-025<|>MF-028</);
});
