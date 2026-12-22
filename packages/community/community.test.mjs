import assert from 'node:assert/strict';
import test from 'node:test';
import { validateCommunityPost, validatePoll } from './community.mjs';

test('validateCommunityPost requires attribution for news and blocks spam', () => {
  assert.throws(() => validateCommunityPost({ postKind: 'NEWS_SUBMISSION', body: 'Festival opens' }), /SOURCE_ATTRIBUTION_REQUIRED/);
  assert.throws(() => validateCommunityPost({ body: 'Buy followers today!' }), /SPAM_FILTER_HELD/);
  assert.equal(validateCommunityPost({ postKind: 'QUESTION', body: 'Best anamorphic lens?' }).postKind, 'QUESTION');
});

test('validatePoll enforces 2-6 options', () => {
  assert.throws(() => validatePoll({ question: 'Which poster?', options: ['Only one'] }), /INVALID_POLL_OPTIONS/);
  assert.deepEqual(validatePoll({ question: 'Which poster?', options: ['A', 'B'] }).options, ['A', 'B']);
});
