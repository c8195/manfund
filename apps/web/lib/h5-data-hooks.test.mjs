import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SCROLL_STORAGE_PREFIX,
  clearScrollOffset,
  makeScrollStorageKey,
  readScrollOffset,
  writeScrollOffset,
} from './scroll-storage.ts';
import { computeLineDiff, summarizeLineDiff } from './text-diff.ts';
import { computeVirtualWindow } from './use-virtual-list.ts';

function createMemoryStorage({ throwOnRead = false, throwOnWrite = false } = {}) {
  const map = new Map();
  return {
    map,
    getItem(key) {
      if (throwOnRead) throw new Error('storage read blocked');
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (throwOnWrite) throw new Error('storage write quota exceeded');
      map.set(key, String(value));
    },
    removeItem(key) {
      if (throwOnWrite) throw new Error('storage remove blocked');
      map.delete(key);
    },
  };
}

// --- scroll-storage.ts tests ---

test('scroll-storage keys are scoped by accountId and scrollKey and prevent cross-account leakage', () => {
  assert.equal(SCROLL_STORAGE_PREFIX, 'mf_scroll_v1');
  assert.equal(makeScrollStorageKey('acct-1', 'community-feed'), 'mf_scroll_v1:acct-1:community-feed');
  assert.equal(makeScrollStorageKey(null, 'community-feed'), 'mf_scroll_v1:anon:community-feed');
  assert.equal(makeScrollStorageKey('  ', ''), 'mf_scroll_v1:anon:default');

  const storage = createMemoryStorage();
  writeScrollOffset(storage, 'acct-1', 'community-feed', 480.7);
  writeScrollOffset(storage, 'acct-2', 'community-feed', 120);

  assert.equal(readScrollOffset(storage, 'acct-1', 'community-feed'), 481);
  assert.equal(readScrollOffset(storage, 'acct-2', 'community-feed'), 120);
  assert.equal(readScrollOffset(storage, 'anon', 'community-feed'), 0);

  clearScrollOffset(storage, 'acct-1', 'community-feed');
  assert.equal(readScrollOffset(storage, 'acct-1', 'community-feed'), 0);
  assert.equal(readScrollOffset(storage, 'acct-2', 'community-feed'), 120);
});

test('scroll-storage handles invalid values and storage exceptions safely', () => {
  const storage = createMemoryStorage();
  storage.setItem(makeScrollStorageKey('acct-1', 'feed'), '-50');
  assert.equal(readScrollOffset(storage, 'acct-1', 'feed'), 0);

  storage.setItem(makeScrollStorageKey('acct-1', 'feed'), 'not-a-number');
  assert.equal(readScrollOffset(storage, 'acct-1', 'feed'), 0);

  writeScrollOffset(storage, 'acct-1', 'feed', -100);
  assert.equal(readScrollOffset(storage, 'acct-1', 'feed'), 0);

  writeScrollOffset(storage, 'acct-1', 'feed', Number.NaN);
  assert.equal(readScrollOffset(storage, 'acct-1', 'feed'), 0);

  const throwing = createMemoryStorage({ throwOnRead: true, throwOnWrite: true });
  assert.doesNotThrow(() => writeScrollOffset(throwing, 'acct-1', 'feed', 200));
  assert.equal(readScrollOffset(throwing, 'acct-1', 'feed'), 0);
  assert.doesNotThrow(() => clearScrollOffset(throwing, 'acct-1', 'feed'));
  assert.equal(readScrollOffset(null, 'acct-1', 'feed'), 0);
});

// --- computeVirtualWindow tests ---

test('computeVirtualWindow handles empty lists and variable-height windowed ranges with overscan', () => {
  const empty = computeVirtualWindow({
    count: 0,
    scrollOffset: 0,
    viewportHeight: 800,
    overscan: 4,
    getItemSize: () => 200,
  });
  assert.deepEqual(empty, {
    startIndex: 0,
    endIndex: -1,
    totalSize: 0,
    offsetTop: 0,
    offsetBottom: 0,
    items: [],
  });

  // 20 items of alternating heights 100 and 200 => totalSize = 10 * 300 = 3000
  const sizes = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 200));
  const win = computeVirtualWindow({
    count: 20,
    scrollOffset: 450,
    viewportHeight: 500,
    overscan: 2,
    getItemSize: (i) => sizes[i],
  });

  // Starts: 0:0..100, 1:100..300, 2:300..400, 3:400..600 (first visible = 3),
  // 4:600..700, 5:700..900, 6:900..1000 (viewportEnd = 950 -> last visible = 6)
  // With overscan=2 => startIndex=1, endIndex=8
  assert.equal(win.totalSize, 3000);
  assert.equal(win.startIndex, 1);
  assert.equal(win.endIndex, 8);
  assert.equal(win.offsetTop, 100);
  // Item 8 ends at 100+200+100+200+100+200+100+200+100 = 1300 => offsetBottom = 1700
  assert.equal(win.offsetBottom, 1700);
  assert.equal(win.items.length, 8);
  assert.deepEqual(win.items[0], { index: 1, start: 100, size: 200 });
  assert.deepEqual(win.items[7], { index: 8, start: 1200, size: 100 });
});

test('computeVirtualWindow clamps scroll past end and invalid sizes', () => {
  const win = computeVirtualWindow({
    count: 5,
    scrollOffset: 99999,
    viewportHeight: 300,
    overscan: 1,
    getItemSize: () => 0,
  });
  assert.equal(win.totalSize, 5);
  assert.equal(win.startIndex, 3);
  assert.equal(win.endIndex, 4);
  assert.equal(win.offsetBottom, 0);
});

// --- text-diff.ts tests ---

test('computeLineDiff computes LCS additions, removals, context, and line numbers accurately', () => {
  assert.deepEqual(computeLineDiff('', ''), []);

  const allAdded = computeLineDiff('', 'line 1\nline 2');
  assert.deepEqual(summarizeLineDiff(allAdded), { added: 2, removed: 0, unchanged: 0 });
  assert.deepEqual(
    allAdded.map((l) => [l.kind, l.oldLine, l.newLine, l.text]),
    [
      ['added', null, 1, 'line 1'],
      ['added', null, 2, 'line 2'],
    ],
  );

  const allRemoved = computeLineDiff('alpha\nbeta', '');
  assert.deepEqual(summarizeLineDiff(allRemoved), { added: 0, removed: 2, unchanged: 0 });

  const diff = computeLineDiff(
    'Scene 1\nEXT. ROOFTOP - NIGHT\nCamera: Alexa\nWrap at 22:00',
    'Scene 1\nEXT. ROOFTOP - DAWN\nCamera: Alexa\nLens: Anamorphic\nWrap at 22:00',
  );
  assert.deepEqual(summarizeLineDiff(diff), { added: 2, removed: 1, unchanged: 3 });
  assert.deepEqual(
    diff.map((l) => [l.kind, l.oldLine, l.newLine, l.text]),
    [
      ['context', 1, 1, 'Scene 1'],
      ['removed', 2, null, 'EXT. ROOFTOP - NIGHT'],
      ['added', null, 2, 'EXT. ROOFTOP - DAWN'],
      ['context', 3, 3, 'Camera: Alexa'],
      ['added', null, 4, 'Lens: Anamorphic'],
      ['context', 4, 5, 'Wrap at 22:00'],
    ],
  );
});

test('computeLineDiff normalizes CRLF line endings', () => {
  const diff = computeLineDiff('a\r\nb\r\nc', 'a\nb\nc');
  assert.deepEqual(summarizeLineDiff(diff), { added: 0, removed: 0, unchanged: 3 });
});
