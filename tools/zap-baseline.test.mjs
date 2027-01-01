import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ZAP_TARGETS,
  buildZapDockerArgs,
  evaluateZapReport,
  parseZapBaselineConf,
  runZapBaseline,
  validateZapTargetUrl,
} from './zap-baseline.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CONF_PATH = path.join(REPO_ROOT, 'infra', 'security', 'zap-baseline.conf');

test('validateZapTargetUrl accepts loopback http only and rejects external/https/userinfo/metadata URLs', () => {
  assert.equal(validateZapTargetUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000/');
  assert.equal(validateZapTargetUrl('http://localhost:3001/api/v1/health/live'), 'http://localhost:3001/api/v1/health/live');

  for (const bad of [
    'https://127.0.0.1:3000',
    'https://manfund.example.com',
    'http://10.0.0.5:3000',
    'http://169.254.169.254/latest/meta-data',
    'http://user:pass@127.0.0.1:3000',
    'http://[::1]:3000',
    '',
  ]) {
    assert.throws(() => validateZapTargetUrl(bad), /NON_LOOPBACK_ZAP_TARGET_FORBIDDEN/);
  }
});

test('infra/security/zap-baseline.conf parses cleanly with passive rules and documented actions', () => {
  const confText = readFileSync(CONF_PATH, 'utf8');
  const rules = parseZapBaselineConf(confText);
  assert.ok(rules.length >= 10);
  const byId = new Map(rules.map((r) => [r.ruleId, r]));
  assert.equal(byId.get('10038')?.action, 'FAIL');
  assert.equal(byId.get('10021')?.action, 'FAIL');
  assert.equal(byId.get('10020')?.action, 'FAIL');
  assert.equal(byId.get('10035')?.action, 'WARN');
  assert.equal(byId.get('10015')?.action, 'IGNORE');

  assert.throws(() => parseZapBaselineConf('10038\tACTIVE\tbad action'), /INVALID_ZAP_CONF/);
  assert.throws(() => parseZapBaselineConf('abc\tFAIL\tbad id'), /INVALID_ZAP_CONF/);
  assert.throws(() => parseZapBaselineConf('10038\tFAIL\t'), /INVALID_ZAP_CONF/);
});

test('buildZapDockerArgs uses passive zap-baseline.py and aligns -v mount with -c /zap/wrk/zap-baseline.conf', () => {
  const args = buildZapDockerArgs({ targetUrl: DEFAULT_ZAP_TARGETS[0] });
  assert.ok(args.includes('zap-baseline.py'));
  assert.ok(!args.includes('zap-full-scan.py'));

  const vIdx = args.indexOf('-v');
  assert.notEqual(vIdx, -1);
  const mountSpec = args[vIdx + 1];
  const expectedDir = path.dirname(CONF_PATH);
  assert.equal(mountSpec, `${expectedDir}:/zap/wrk:rw`);

  const cIdx = args.indexOf('-c');
  assert.notEqual(cIdx, -1);
  assert.equal(args[cIdx + 1], '/zap/wrk/zap-baseline.conf');
});

test('evaluateZapReport coerces string riskcode and filters IGNORE rules', () => {
  const report = {
    site: [
      {
        alerts: [
          { pluginid: '10015', name: 'Cache-Control', riskcode: '2', riskdesc: 'Medium', instances: [{ uri: '/' }] },
          { pluginid: '10038', name: 'CSP Wildcard', riskcode: '3', riskdesc: 'High', instances: [{ uri: '/' }] },
          { pluginid: '10035', name: 'HSTS Missing', riskcode: '1', riskdesc: 'Low', instances: [{ uri: '/' }] },
          { pluginid: '10109', name: 'Modern Web App', riskcode: '0', riskdesc: 'Informational', instances: [{ uri: '/' }] },
        ],
      },
    ],
  };

  const ignored = new Set(['10015', '10109']);
  const failRes = evaluateZapReport(report, { ignoredRuleIds: ignored });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.summary.ignored, 2);
  assert.equal(failRes.summary.high, 1);
  assert.equal(failRes.summary.low, 1);
  assert.equal(failRes.failures.length, 1);
  assert.equal(failRes.failures[0].ruleId, '10038');
  assert.equal(failRes.failures[0].riskCode, 3);

  const passRes = evaluateZapReport(
    {
      site: [
        {
          alerts: [
            { pluginid: '10015', name: 'Cache-Control', riskcode: '2', instances: [] },
            { pluginid: '10035', name: 'HSTS Missing', riskcode: '1', instances: [] },
          ],
        },
      ],
    },
    { ignoredRuleIds: ignored },
  );
  assert.equal(passRes.ok, true);
  assert.equal(passRes.failures.length, 0);
});

test('runZapBaseline defaults to dryRun without invoking Docker and fails closed when dryRun=false without execute=true', async () => {
  const dry = await runZapBaseline();
  assert.equal(dry.ok, true);
  assert.equal(dry.mode, 'dry-run');
  assert.equal(dry.targetUrl, 'http://127.0.0.1:3000/');
  assert.ok(dry.ruleCount >= 10);
  assert.ok(dry.dockerArgs.includes('zap-baseline.py'));

  const blocked = await runZapBaseline({ dryRun: false });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.mode, 'blocked');
  assert.equal(blocked.reason, 'ZAP_EXECUTION_REQUIRES_EXECUTE_TRUE');

  await assert.rejects(
    () => runZapBaseline({ targetUrl: 'https://example.com', dryRun: true }),
    /NON_LOOPBACK_ZAP_TARGET_FORBIDDEN/,
  );
});

test('regression: buildZapDockerArgs and runZapBaseline confine confPath inside REPO_ROOT with .conf extension', async () => {
  for (const outsidePath of [
    '../../Windows/System32/drivers/etc/hosts',
    '../outside.conf',
    path.resolve(REPO_ROOT, '..', 'outside.conf'),
    REPO_ROOT,
  ]) {
    assert.throws(
      () => buildZapDockerArgs({ targetUrl: DEFAULT_ZAP_TARGETS[0], confPath: outsidePath }),
      /CONF_PATH_OUTSIDE_REPO/,
    );
    await assert.rejects(
      () => runZapBaseline({ targetUrl: DEFAULT_ZAP_TARGETS[0], confPath: outsidePath, dryRun: true }),
      /CONF_PATH_OUTSIDE_REPO/,
    );
  }

  for (const nonConfPath of ['package.json', 'infra/security/zap-baseline.txt', 'infra/security/hosts']) {
    assert.throws(
      () => buildZapDockerArgs({ targetUrl: DEFAULT_ZAP_TARGETS[0], confPath: nonConfPath }),
      /INVALID_ZAP_CONF_PATH/,
    );
    await assert.rejects(
      () => runZapBaseline({ targetUrl: DEFAULT_ZAP_TARGETS[0], confPath: nonConfPath, dryRun: true }),
      /INVALID_ZAP_CONF_PATH/,
    );
  }
});

test('regression: evaluateZapReport fails closed on malformed or missing alert.riskcode', () => {
  for (const badRiskCode of ['', '   ', 'High', '4', '-1', 4, -1, 1.5, null, undefined]) {
    assert.throws(
      () =>
        evaluateZapReport({
          site: [
            {
              alerts: [
                { pluginid: '10038', name: 'Bad Risk Alert', riskcode: badRiskCode, instances: [{ uri: '/' }] },
              ],
            },
          ],
        }),
      /INVALID_ZAP_RISKCODE/,
    );
  }
});
