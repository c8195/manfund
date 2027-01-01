import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  beginVaultProvisioningAttempt,
  clearStoredVaultAttempt,
  getPendingVaultAttempt,
  getProvisioningChecksViewState,
  isUncertainVaultAttemptResult,
  loadStoredVaultAttempts,
  persistVaultAttempt,
  settleVaultProvisioningAttempt,
} from './vault-provisioning.ts';

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function makeSeq(ids) {
  let i = 0;
  return () => {
    const id = ids[i++];
    assert.ok(id, 'unexpected extra UUID generation');
    return id;
  };
}

test('J28 isUncertainVaultAttemptResult classifies uncertain transport/server failures vs definitive 4xx', () => {
  assert.equal(isUncertainVaultAttemptResult({ ok: true, status: 201 }), false);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 0, errorKind: 'timeout', outcomeUncertain: true }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 0, errorKind: 'aborted', outcomeUncertain: true }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 0, errorKind: 'network', outcomeUncertain: true }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 500, errorKind: 'server', outcomeUncertain: true }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 502, errorKind: 'server', outcomeUncertain: true }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 503, errorKind: 'server', outcomeUncertain: true }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 504, errorKind: 'server', outcomeUncertain: true }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 408, errorKind: 'client', outcomeUncertain: true }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 200, errorKind: 'malformed', outcomeUncertain: true }), true);
  // Even without outcomeUncertain flag, status 0 / 408 / 5xx stays uncertain
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 500 }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 0 }), true);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 408 }), true);
  // Definitive 4xx rejections are NOT uncertain
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 400, errorKind: 'client', outcomeUncertain: false }), false);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 401, errorKind: 'auth', outcomeUncertain: false }), false);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 403, errorKind: 'forbidden', outcomeUncertain: false }), false);
  assert.equal(isUncertainVaultAttemptResult({ ok: false, status: 409, errorKind: 'conflict', outcomeUncertain: false }), false);
});

test('J28 carries identical attemptId through timeout, 5xx, network error, and abort retries; mints fresh ID only on deliberate recheck', () => {
  const gen = makeSeq([UUID_1, UUID_2, UUID_3]);
  const uncertainFailures = [
    { ok: false, status: 0, errorKind: 'timeout', outcomeUncertain: true },
    { ok: false, status: 503, errorKind: 'server', outcomeUncertain: true },
    { ok: false, status: 0, errorKind: 'network', outcomeUncertain: true },
    { ok: false, status: 0, errorKind: 'aborted', outcomeUncertain: true },
  ];

  // Initial create mints UUID_1 without recheck flag
  let step = beginVaultProvisioningAttempt({
    attempts: {},
    accountId: 'acct-a',
    projectId: 'proj-1',
    mode: 'create',
    deliberateRecheck: false,
    generateId: gen,
  });
  assert.equal(step.reused, false);
  assert.deepEqual(step.payload, { projectId: 'proj-1', attemptId: UUID_1 });
  let attempts = step.nextAttempts;

  // Each uncertain failure retains UUID_1, and every non-deliberate retry reuses UUID_1
  for (let i = 0; i < uncertainFailures.length; i++) {
    const settled = settleVaultProvisioningAttempt({
      attempts,
      attempt: step.attempt,
      result: uncertainFailures[i],
      errorText: `err-${i}`,
    });
    assert.equal(settled.outcome, 'uncertain');
    assert.equal(settled.retainedAttempt?.attemptId, UUID_1);
    assert.equal(settled.retainedAttempt?.uncertain, true);
    attempts = settled.nextAttempts;

    step = beginVaultProvisioningAttempt({
      attempts,
      accountId: 'acct-a',
      projectId: 'proj-1',
      mode: 'create',
      deliberateRecheck: false,
      generateId: gen,
    });
    assert.equal(step.reused, true);
    assert.deepEqual(step.payload, { projectId: 'proj-1', attemptId: UUID_1 });
    assert.equal(step.attempt.tries, i + 2);
    attempts = step.nextAttempts;
  }

  // Deliberate recheck mints fresh UUID_2 with recheck: true
  const recheck = beginVaultProvisioningAttempt({
    attempts,
    accountId: 'acct-a',
    projectId: 'proj-1',
    mode: 'recheck',
    deliberateRecheck: true,
    generateId: gen,
  });
  assert.equal(recheck.reused, false);
  assert.deepEqual(recheck.payload, { projectId: 'proj-1', attemptId: UUID_2, recheck: true });
  attempts = recheck.nextAttempts;

  // Stale response from old UUID_1 must NOT clobber UUID_2
  const stale = settleVaultProvisioningAttempt({
    attempts,
    attempt: step.attempt,
    result: { ok: true, status: 201 },
  });
  assert.equal(stale.outcome, 'stale');
  assert.equal(getPendingVaultAttempt(stale.nextAttempts, 'acct-a', 'proj-1')?.attemptId, UUID_2);

  // If deliberate recheck times out, retrying it keeps UUID_2 AND recheck: true
  const recheckTimeout = settleVaultProvisioningAttempt({
    attempts: stale.nextAttempts,
    attempt: recheck.attempt,
    result: { ok: false, status: 504, errorKind: 'server', outcomeUncertain: true },
    errorText: 'gateway timeout',
  });
  assert.equal(recheckTimeout.outcome, 'uncertain');
  const recheckRetry = beginVaultProvisioningAttempt({
    attempts: recheckTimeout.nextAttempts,
    accountId: 'acct-a',
    projectId: 'proj-1',
    mode: 'create',
    deliberateRecheck: false,
    generateId: gen,
  });
  assert.equal(recheckRetry.reused, true);
  assert.deepEqual(recheckRetry.payload, { projectId: 'proj-1', attemptId: UUID_2, recheck: true });

  // Once retry succeeds, pending attempt clears so next create mints UUID_3
  const okSettled = settleVaultProvisioningAttempt({
    attempts: recheckRetry.nextAttempts,
    attempt: recheckRetry.attempt,
    result: { ok: true, status: 201 },
  });
  assert.equal(okSettled.outcome, 'succeeded');
  assert.equal(getPendingVaultAttempt(okSettled.nextAttempts, 'acct-a', 'proj-1'), null);

  const nextFresh = beginVaultProvisioningAttempt({
    attempts: okSettled.nextAttempts,
    accountId: 'acct-a',
    projectId: 'proj-1',
    mode: 'create',
    deliberateRecheck: false,
    generateId: gen,
  });
  assert.equal(nextFresh.reused, false);
  assert.deepEqual(nextFresh.payload, { projectId: 'proj-1', attemptId: UUID_3 });
});

test('J28 isolates pending attemptId across projects and accounts and persists safely in sessionStorage', () => {
  const storage = makeMemoryStorage();
  const gen = makeSeq([UUID_1, UUID_2]);

  const a1 = beginVaultProvisioningAttempt({
    attempts: {},
    accountId: 'acct-a',
    projectId: 'proj-1',
    generateId: gen,
  });
  const s1 = settleVaultProvisioningAttempt({
    attempts: a1.nextAttempts,
    attempt: a1.attempt,
    result: { ok: false, status: 502, errorKind: 'server', outcomeUncertain: true },
    errorText: 'bad gateway',
  });
  persistVaultAttempt(storage, s1.retainedAttempt);

  // Different project for same account gets fresh UUID_2 (prevents ATTEMPT_ID_CONFLICT)
  const a2 = beginVaultProvisioningAttempt({
    attempts: s1.nextAttempts,
    accountId: 'acct-a',
    projectId: 'proj-2',
    generateId: gen,
  });
  assert.equal(a2.reused, false);
  assert.equal(a2.attempt.attemptId, UUID_2);

  // Different account sees zero pending attempts from acct-a
  const loadedB = loadStoredVaultAttempts(storage, 'acct-b', ['proj-1', 'proj-2']);
  assert.deepEqual(loadedB, {});

  // Same account restores uncertain attempt across reload
  const loadedA = loadStoredVaultAttempts(storage, 'acct-a', ['proj-1', 'proj-2']);
  assert.equal(getPendingVaultAttempt(loadedA, 'acct-a', 'proj-1')?.attemptId, UUID_1);
  assert.equal(getPendingVaultAttempt(loadedA, 'acct-a', 'proj-1')?.uncertain, true);

  // Clearing with a non-matching expectedAttemptId must NOT delete a newer pending attempt
  clearStoredVaultAttempt(storage, 'acct-a', 'proj-1', UUID_2);
  assert.equal(
    getPendingVaultAttempt(loadStoredVaultAttempts(storage, 'acct-a', ['proj-1']), 'acct-a', 'proj-1')?.attemptId,
    UUID_1,
  );

  // Clearing with matching expectedAttemptId removes only that project's entry
  clearStoredVaultAttempt(storage, 'acct-a', 'proj-1', UUID_1);
  assert.deepEqual(loadStoredVaultAttempts(storage, 'acct-a', ['proj-1']), {});

  // Corrupt entry is safely ignored
  storage.setItem('mf:vault-attempt:acct-a:proj-1', '{"attemptId":"not-a-uuid","accountId":"acct-a","projectId":"proj-1","recheck":false,"uncertain":true}');
  assert.deepEqual(loadStoredVaultAttempts(storage, 'acct-a', ['proj-1']), {});
  // Clearing corrupt entry with expectedAttemptId still removes it
  clearStoredVaultAttempt(storage, 'acct-a', 'proj-1', UUID_1);
  assert.equal(storage.getItem('mf:vault-attempt:acct-a:proj-1'), null);
});

test('J28 definitive 4xx rejection clears pending attempt instead of locking user into stale ID', () => {
  const step = beginVaultProvisioningAttempt({
    attempts: {},
    accountId: 'acct-a',
    projectId: 'proj-1',
    generateId: () => UUID_1,
  });
  const settled = settleVaultProvisioningAttempt({
    attempts: step.nextAttempts,
    attempt: step.attempt,
    result: { ok: false, status: 403, errorKind: 'forbidden', outcomeUncertain: false },
    errorText: 'MFA required',
  });
  assert.equal(settled.outcome, 'rejected');
  assert.equal(getPendingVaultAttempt(settled.nextAttempts, 'acct-a', 'proj-1'), null);
});

test('J28 getProvisioningChecksViewState distinguishes hidden, unavailable, never_checked, and available', () => {
  assert.equal(getProvisioningChecksViewState({ isOwner: false, provisioningChecks: [] }), 'hidden');
  assert.equal(getProvisioningChecksViewState({ isOwner: false, provisioningChecksStatus: 'unavailable', provisioningChecks: null }), 'hidden');
  assert.equal(getProvisioningChecksViewState({ isOwner: true, provisioningChecksStatus: 'unavailable', provisioningChecks: null }), 'unavailable');
  assert.equal(getProvisioningChecksViewState({ isOwner: true, provisioningChecks: null }), 'unavailable');
  assert.equal(getProvisioningChecksViewState({ isOwner: true, provisioningChecksStatus: 'never_checked', provisioningChecks: [] }), 'never_checked');
  assert.equal(getProvisioningChecksViewState({ isOwner: true, provisioningChecks: [] }), 'never_checked');
  assert.equal(getProvisioningChecksViewState({ isOwner: true, provisioningChecksStatus: 'available', provisioningChecks: [{}] }), 'available');
  assert.equal(getProvisioningChecksViewState({ isOwner: true, provisioningChecks: [{}] }), 'available');
});

test('J28 apps/web/app/vault/page.tsx wires vault-provisioning helper and never sends projectId alone', () => {
  const vaultPage = readFileSync(resolve(WEB_ROOT, 'app/vault/page.tsx'), 'utf8');
  assert.match(vaultPage, /from '\.\.\/\.\.\/lib\/vault-provisioning'/);
  assert.match(vaultPage, /beginVaultProvisioningAttempt\(/);
  assert.match(vaultPage, /settleVaultProvisioningAttempt\(/);
  assert.match(vaultPage, /busyRef\.current/);
  assert.match(vaultPage, /persistVaultAttempt\(browserSessionStorage\(\), \{ \.\.\.begun\.attempt, uncertain: true \}\)/);
  assert.match(vaultPage, /clearStoredVaultAttempt\(browserSessionStorage\(\), reqAccountId, targetProjectId, begun\.attempt\.attemptId\)/);
  assert.match(vaultPage, /Recheck reported a probe failure/);
  assert.match(vaultPage, /apiPost<'hiring\/vault\/create', VaultRow>\('hiring\/vault\/create', begun\.payload\)/);
  assert.doesNotMatch(vaultPage, /'hiring\/vault\/create',\s*\{\s*projectId,?\s*\}/);
  assert.match(vaultPage, /getProvisioningChecksViewState\(v\)/);
  assert.match(vaultPage, /checksState === 'unavailable'/);
  assert.match(vaultPage, /checksState === 'never_checked'/);
  assert.match(vaultPage, /checksState === 'available'/);
  assert.match(vaultPage, /Recheck server probes/);
  assert.match(vaultPage, /Retry pending attempt/);
  assert.match(vaultPage, /Start fresh recheck \(new attempt\)/);
});
