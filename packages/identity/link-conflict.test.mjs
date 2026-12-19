import assert from 'node:assert/strict';
import test from 'node:test';
import { createConflictSafeLinker } from './link-conflict.mjs';

test('AT-MF-018 races two link requests for one external subject: one survives and loser learns zero owner details', async () => {
  const linker = createConflictSafeLinker();
  const [resA, resB] = await Promise.all([
    linker.link({ accountId: 'acc_winner_candidate_A', issuer: 'https://accounts.google.com', subject: 'sub-race-1' }),
    linker.link({ accountId: 'acc_winner_candidate_B', issuer: 'https://accounts.google.com', subject: 'sub-race-1' }),
  ]);

  const outcomes = [resA, resB];
  const winners = outcomes.filter(o => o.status === 'LINKED');
  const losers = outcomes.filter(o => o.status === 'CONFLICT_RECOVERY_REQUIRED');
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);

  const winnerId = winners[0].accountId;
  const serializedLoser = JSON.stringify(losers[0]);
  assert.ok(!serializedLoser.includes(winnerId));
  assert.equal(losers[0].recoveryRequired, true);
  assert.equal(linker.ownerOf('https://accounts.google.com', 'sub-race-1'), winnerId);
});
