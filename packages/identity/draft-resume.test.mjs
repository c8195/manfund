import assert from 'node:assert/strict';
import test from 'node:test';
import { createDraftResumeStore } from './draft-resume.mjs';
import { createSessionManager } from './sessions.mjs';

const T0 = Date.parse('2026-12-19T04:40:00Z');

test('AT-MF-007 resumes draft for authenticated owner, hides title from other accounts, never auto-replays submit, and blocks open redirects', () => {
  const sessions = createSessionManager();
  const login = accountId => sessions.signIn({ accountId, deviceId: 'device', now: T0 }).token;
  const token = login('user_A');
  const store = createDraftResumeStore({
    sessions, clock: () => T0,
    allowedReturnPaths: ['/applications/resume', '/profile/onboarding'],
  });

  const saved = store.saveDraft({
    token,
    step: 'experience',
    title: 'Senior Cinematographer Role',
    payload: { note: 'synthetic draft' },
    returnPath: '/applications/resume',
    pendingAction: 'submit',
  });
  assert.equal(saved.revision, 1);

  // Open-redirect / cross-origin return path denied
  assert.throws(
    () =>
      store.saveDraft({
        token,
        step: 'experience',
        title: 'x',
        payload: {},
        returnPath: 'https://evil.invalid/steal',
      }),
    /INVALID_RETURN_PATH/,
  );
  assert.throws(
    () =>
      store.saveDraft({
        token,
        step: 'experience',
        title: 'x',
        payload: {},
        returnPath: '//evil.invalid/steal',
      }),
    /INVALID_RETURN_PATH/,
  );

  // Another user gets no draft and no title leakage
  assert.throws(
    () => store.resumeDraft({ token: login('user_B'), draftId: saved.draftId }),
    err => /DRAFT_NOT_FOUND/.test(err.message) && !err.message.includes('Senior Cinematographer Role'),
  );

  // Owner resumes; submit action is NEVER auto-replayed
  const resumed = store.resumeDraft({ token, draftId: saved.draftId });
  assert.equal(resumed.title, 'Senior Cinematographer Role');
  assert.equal(resumed.step, 'experience');
  assert.equal(resumed.revision, 1);
  assert.equal(resumed.returnPath, '/applications/resume');
  assert.equal(resumed.autoReplaySubmit, false);
  assert.equal(resumed.requiresExplicitSubmit, true);
});

test('AT-MF-007 expires mid-edit, denies stale reads and writes and resumes only after owner login', () => {
  let now = T0;
  const sessions = createSessionManager();
  const store = createDraftResumeStore({ sessions, clock: () => now, allowedReturnPaths: ['/resume'] });
  const login = accountId => sessions.signIn({ accountId, deviceId: 'device', now, ttlMs: 100 }).token;
  const token = login('owner');
  const draft = { token, ownerId: 'owner', step: 'details', title: 'Private draft',
    payload: { note: 'saved' }, returnPath: '/resume', pendingAction: 'submit' };
  const { draftId } = store.saveDraft(draft);
  now += 100;
  const read = { token, draftId, requesterId: 'owner', now: T0 };
  const write = { ...draft, draftId, title: 'changed', now: T0 };
  assert.throws(() => store.resumeDraft(read), /SESSION_EXPIRED/);
  assert.throws(() => store.saveDraft(write), /SESSION_EXPIRED/);
  const other = login('other');
  assert.throws(() => store.resumeDraft({ ...read, token: other }), /^Error: DRAFT_NOT_FOUND$/);
  assert.throws(() => store.saveDraft({ ...write, token: other }), /DRAFT_NOT_FOUND/);
  const fresh = login('owner');
  const resumed = store.resumeDraft({ token: fresh, draftId });
  assert.equal(resumed.title, 'Private draft');
  assert.equal(resumed.revision, 1);
  assert.equal(resumed.autoReplaySubmit, false);
  assert.equal(resumed.requiresExplicitSubmit, true);
  sessions.revokeDevice({ accountId: 'owner', deviceId: 'device', now });
  assert.throws(() => store.resumeDraft({ token: fresh, draftId }), /DEVICE_REVOKED/);
});
