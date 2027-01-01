import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  T01_T14_PACK,
  T13_LOCAL_RUN_CAVEAT,
  parseCliArgs,
  runAcceptancePack,
  validateAcceptancePack,
} from './acceptance-t01-t14.mjs';

const CLI_PATH = resolve(dirname(fileURLToPath(import.meta.url)), 'acceptance-t01-t14.mjs');

test('T01_T14_PACK is frozen, has 14 scenarios T01-T14, and all backing suites exist on disk', () => {
  assert.equal(Object.isFrozen(T01_T14_PACK), true);
  assert.equal(T01_T14_PACK.length, 14);
  const validation = validateAcceptancePack(T01_T14_PACK);
  assert.equal(validation.ok, true, validation.errors.join('; '));
  assert.deepEqual(
    T01_T14_PACK.map(s => s.id),
    ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13', 'T14'],
  );
});

test('validateAcceptancePack rejects missing scenarios and nonexistent backing suite paths', () => {
  const broken = [
    ...T01_T14_PACK.slice(0, 13),
    {
      ...T01_T14_PACK[13],
      backingUnitSuites: ['tools/does-not-exist-anywhere.test.mjs'],
    },
  ];
  const res = validateAcceptancePack(broken);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some(e => e.includes('missing backing suite path')));
});

test('runAcceptancePack dry-run executes all 14 unit checks and passes 14/14', async () => {
  const report = await runAcceptancePack({ mode: 'dry-run' });
  assert.equal(report.ok, true);
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.total, 14);
  assert.equal(report.passed, 14);
  assert.equal(report.failed, 0);
  assert.equal(report.results.length, 14);
  for (const r of report.results) {
    assert.equal(r.status, 'PASS', `${r.id} failed: ${r.summary}`);
    assert.ok(r.assertions >= 1, `${r.id} should record real assertions`);
  }
  const t13 = report.results.find(r => r.id === 'T13');
  assert.ok(t13);
  assert.match(t13.summary, /do NOT claim support for thousands/i);
  assert.match(T13_LOCAL_RUN_CAVEAT, /do NOT claim support for thousands/i);
});

test('runAcceptancePack supports scenario filtering and fails closed in live mode without executeLive', async () => {
  const filtered = await runAcceptancePack({ mode: 'dry-run', scenarios: ['T01', 'T08'] });
  assert.equal(filtered.ok, true);
  assert.equal(filtered.total, 2);
  assert.deepEqual(filtered.results.map(r => r.id), ['T01', 'T08']);

  const liveBlocked = await runAcceptancePack({ mode: 'live', executeLive: false });
  assert.equal(liveBlocked.ok, false);
  assert.equal(liveBlocked.mode, 'live');
  assert.equal(liveBlocked.status, 'DEFERRED_POST_H10');
  assert.equal(liveBlocked.reason, 'LIVE_EXECUTION_REQUIRES_EXPLICIT_FLAG');
  assert.equal(liveBlocked.passed, 0);
  assert.ok(liveBlocked.results.every(r => r.status === 'NOT_RUN'));
});

test('runAcceptancePack fails closed on unknown or empty scenario IDs', async () => {
  await assert.rejects(
    () => runAcceptancePack({ mode: 'dry-run', scenarios: ['T01', 'T99'] }),
    /UNKNOWN_ACCEPTANCE_SCENARIO: T99/,
  );
  await assert.rejects(
    () => runAcceptancePack({ mode: 'live', executeLive: false, scenarios: ['T99'] }),
    /UNKNOWN_ACCEPTANCE_SCENARIO: T99/,
  );
  await assert.rejects(
    () => runAcceptancePack({ mode: 'dry-run', scenarios: ['T01', ''] }),
    /UNKNOWN_ACCEPTANCE_SCENARIO: <empty>/,
  );
  await assert.rejects(
    () => runAcceptancePack({ mode: 'dry-run', scenarios: ['   '] }),
    /UNKNOWN_ACCEPTANCE_SCENARIO: <empty>/,
  );
  await assert.rejects(
    () => runAcceptancePack({ mode: 'dry-run', scenarios: [] }),
    /UNKNOWN_ACCEPTANCE_SCENARIO: <empty>/,
  );
});

test('parseCliArgs rejects unknown flags and empty --scenario values', () => {
  assert.deepEqual(
    parseCliArgs(['--mode=dry-run', '--scenario=T01,T08', '--json']),
    { mode: 'dry-run', scenarios: ['T01', 'T08'], executeLive: false, json: true, outPath: null },
  );
  assert.deepEqual(
    parseCliArgs(['--mode', 'live', '--scenario', 'T01', '--execute-live', '--out', 'tmp/out.json']),
    { mode: 'live', scenarios: ['T01'], executeLive: true, json: false, outPath: 'tmp/out.json' },
  );

  for (const args of [
    ['--bogus'],
    ['--bogus=1'],
    ['--json=true'],
    ['positional-arg'],
  ]) {
    assert.throws(() => parseCliArgs(args), /UNKNOWN_CLI_ARGUMENT/);
  }

  for (const args of [
    ['--scenario='],
    ['--scenario', ''],
    ['--scenario', '   '],
    ['--scenario'],
    ['--scenario', '--json'],
    ['--scenario', 'T01,'],
    ['--scenario=T01,'],
    ['--scenario=,T01'],
    ['--scenario=T01,,T02'],
    ['--mode='],
    ['--mode'],
    ['--out='],
    ['--out'],
  ]) {
    assert.throws(() => parseCliArgs(args), /INVALID_CLI_ARGUMENT/);
  }
});

test('CLI fails closed with non-zero exit for unknown flags, empty --scenario, and unknown scenario IDs', () => {
  for (const [args, expectedError] of [
    [['--bogus'], /UNKNOWN_CLI_ARGUMENT: --bogus/],
    [['--scenario='], /INVALID_CLI_ARGUMENT/],
    [['--scenario', ''], /INVALID_CLI_ARGUMENT/],
    [['--scenario', 'T01,'], /INVALID_CLI_ARGUMENT/],
    [['--mode', 'dry-run', '--scenario', 'T01,T99'], /UNKNOWN_ACCEPTANCE_SCENARIO: T99/],
  ]) {
    const res = spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: 'utf8' });
    assert.notEqual(res.status, 0, `Expected non-zero exit for ${args.join(' ')}`);
    assert.match(res.stderr, expectedError);
  }
});
