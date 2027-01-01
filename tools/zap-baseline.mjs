import { readFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_ZAP_TARGETS = Object.freeze([
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001/api/v1/health/live',
]);

const DEFAULT_CONF_PATH = path.join(REPO_ROOT, 'infra', 'security', 'zap-baseline.conf');
const VALID_ACTIONS = new Set(['IGNORE', 'WARN', 'FAIL']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * Strictly enforces loopback HTTP targets (http://127.0.0.1 or http://localhost) with zero userinfo.
 */
export function validateZapTargetUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error('NON_LOOPBACK_ZAP_TARGET_FORBIDDEN: empty target URL');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`NON_LOOPBACK_ZAP_TARGET_FORBIDDEN: invalid URL ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:') {
    throw new Error(`NON_LOOPBACK_ZAP_TARGET_FORBIDDEN: protocol ${parsed.protocol} is not http:`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('NON_LOOPBACK_ZAP_TARGET_FORBIDDEN: embedded userinfo is forbidden');
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`NON_LOOPBACK_ZAP_TARGET_FORBIDDEN: host ${parsed.hostname} is not loopback`);
  }
  return parsed.toString();
}

/**
 * Parses ZAP baseline rule configuration (`<ruleId>\t<IGNORE|WARN|FAIL>\t<reason>`).
 */
export function parseZapBaselineConf(confText) {
  if (typeof confText !== 'string') {
    throw new Error('INVALID_ZAP_CONF: configuration text must be a string');
  }
  const rules = [];
  const seen = new Set();
  const lines = confText.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const raw = lines[idx];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = raw.split('\t');
    if (parts.length < 3) {
      throw new Error(`INVALID_ZAP_CONF: line ${idx + 1} must be tab-delimited <ruleId>\\t<ACTION>\\t<reason>`);
    }
    const ruleId = parts[0].trim();
    const action = parts[1].trim().toUpperCase();
    const note = parts.slice(2).join('\t').trim();
    if (!/^\d+$/.test(ruleId)) {
      throw new Error(`INVALID_ZAP_CONF: invalid ruleId "${ruleId}" on line ${idx + 1}`);
    }
    if (!VALID_ACTIONS.has(action)) {
      throw new Error(`INVALID_ZAP_CONF: invalid action "${action}" on line ${idx + 1}`);
    }
    if (!note) {
      throw new Error(`INVALID_ZAP_CONF: missing reason for rule ${ruleId} on line ${idx + 1}`);
    }
    if (seen.has(ruleId)) {
      throw new Error(`INVALID_ZAP_CONF: duplicate ruleId ${ruleId} on line ${idx + 1}`);
    }
    seen.add(ruleId);
    rules.push({ ruleId, action, note });
  }
  if (rules.length === 0) {
    throw new Error('INVALID_ZAP_CONF: configuration contains no rules');
  }
  return rules;
}

function assertSafeReportName(name, label) {
  if (typeof name !== 'string' || !name.trim() || name.includes('/') || name.includes('\\') || name.includes('..')) {
    throw new Error(`INVALID_ZAP_REPORT_NAME: ${label}`);
  }
  return name.trim();
}

function resolveSafeConfPath(confPath) {
  if (typeof confPath !== 'string' || !confPath.trim()) {
    throw new Error('INVALID_ZAP_CONF_PATH');
  }
  const resolvedConf = path.isAbsolute(confPath)
    ? path.resolve(confPath)
    : path.resolve(REPO_ROOT, confPath);
  const rel = path.relative(REPO_ROOT, resolvedConf);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`CONF_PATH_OUTSIDE_REPO: ${confPath}`);
  }
  if (path.extname(resolvedConf).toLowerCase() !== '.conf') {
    throw new Error(`INVALID_ZAP_CONF_PATH: ${confPath} must have .conf extension`);
  }
  return resolvedConf;
}

/**
 * Builds Docker arguments for strictly passive `zap-baseline.py` execution.
 * Aligns `-v <resolvedConfDir>:/zap/wrk:rw` with `-c /zap/wrk/<confFileName>`.
 */
export function buildZapDockerArgs({
  targetUrl,
  confPath = 'infra/security/zap-baseline.conf',
  reportJsonName = 'zap-report.json',
  reportHtmlName = 'zap-report.html',
  image = 'ghcr.io/zaproxy/zaproxy:stable',
} = {}) {
  const validatedTarget = validateZapTargetUrl(targetUrl);
  const resolvedConf = resolveSafeConfPath(confPath);
  const resolvedConfDir = path.dirname(resolvedConf);
  const confFileName = path.basename(resolvedConf);
  const safeJsonName = assertSafeReportName(reportJsonName, 'reportJsonName');
  const safeHtmlName = assertSafeReportName(reportHtmlName, 'reportHtmlName');

  return [
    'run',
    '--rm',
    '--network',
    'host',
    '-v',
    `${resolvedConfDir}:/zap/wrk:rw`,
    image,
    'zap-baseline.py',
    '-t',
    validatedTarget,
    '-c',
    `/zap/wrk/${confFileName}`,
    '-J',
    safeJsonName,
    '-r',
    safeHtmlName,
    '-I',
  ];
}

function parseZapRiskCode(rawRiskCode) {
  if (typeof rawRiskCode === 'number') {
    if (!Number.isInteger(rawRiskCode) || rawRiskCode < 0 || rawRiskCode > 3) {
      throw new Error(`INVALID_ZAP_RISKCODE: ${String(rawRiskCode)}`);
    }
    return rawRiskCode;
  }
  if (typeof rawRiskCode === 'string') {
    const trimmed = rawRiskCode.trim();
    if (!/^[0-3]$/.test(trimmed)) {
      throw new Error(`INVALID_ZAP_RISKCODE: ${JSON.stringify(rawRiskCode)}`);
    }
    return Number(trimmed);
  }
  throw new Error(`INVALID_ZAP_RISKCODE: ${String(rawRiskCode)}`);
}

/**
 * Evaluates a ZAP JSON report, validating `alert.riskcode` ("0"-"3" or 0-3).
 */
export function evaluateZapReport(
  reportJson,
  { ignoredRuleIds = new Set(), failOnRiskCodes = new Set([2, 3]) } = {},
) {
  const ignoredSet = ignoredRuleIds instanceof Set ? ignoredRuleIds : new Set(ignoredRuleIds);
  const failSet = failOnRiskCodes instanceof Set ? failOnRiskCodes : new Set(failOnRiskCodes);

  const sites = Array.isArray(reportJson?.site) ? reportJson.site : [];
  const directAlerts = Array.isArray(reportJson?.alerts) ? reportJson.alerts : [];
  const alerts = [
    ...directAlerts,
    ...sites.flatMap((site) => (Array.isArray(site?.alerts) ? site.alerts : [])),
  ];

  const summary = { high: 0, medium: 0, low: 0, info: 0, ignored: 0, total: alerts.length };
  const failures = [];

  for (const alert of alerts) {
    const ruleId = String(alert?.pluginid ?? alert?.alertRef ?? '').trim();
    const riskCode = parseZapRiskCode(alert?.riskcode);
    if (ignoredSet.has(ruleId)) {
      summary.ignored += 1;
      continue;
    }
    if (riskCode === 3) summary.high += 1;
    else if (riskCode === 2) summary.medium += 1;
    else if (riskCode === 1) summary.low += 1;
    else summary.info += 1;

    if (failSet.has(riskCode)) {
      failures.push({
        ruleId,
        name: String(alert?.name ?? alert?.alert ?? 'Unnamed ZAP alert'),
        riskCode,
        riskdesc: String(alert?.riskdesc ?? ''),
        instanceCount: Array.isArray(alert?.instances) ? alert.instances.length : Number(alert?.count ?? 0),
      });
    }
  }

  return {
    ok: failures.length === 0,
    summary,
    failures,
  };
}

/**
 * Validates target and config and optionally runs passive ZAP baseline via Docker.
 * Defaults to `dryRun = true` and fails closed if target is non-loopback or live execution lacks `execute: true`.
 */
export async function runZapBaseline({
  targetUrl = DEFAULT_ZAP_TARGETS[0],
  confPath = DEFAULT_CONF_PATH,
  dryRun = true,
  execute = false,
} = {}) {
  const validatedTarget = validateZapTargetUrl(targetUrl);
  const resolvedConf = resolveSafeConfPath(confPath);
  const confText = readFileSync(resolvedConf, 'utf8');
  const rules = parseZapBaselineConf(confText);
  const dockerArgs = buildZapDockerArgs({ targetUrl: validatedTarget, confPath: resolvedConf });

  if (dryRun) {
    return {
      ok: true,
      mode: 'dry-run',
      targetUrl: validatedTarget,
      confPath: resolvedConf,
      ruleCount: rules.length,
      dockerArgs,
    };
  }

  if (!execute) {
    return {
      ok: false,
      mode: 'blocked',
      reason: 'ZAP_EXECUTION_REQUIRES_EXECUTE_TRUE',
      targetUrl: validatedTarget,
      confPath: resolvedConf,
      ruleCount: rules.length,
      dockerArgs,
    };
  }

  const proc = spawnSync('docker', dockerArgs, { encoding: 'utf8', stdio: 'pipe' });
  const exitCode = proc.status ?? 1;
  return {
    ok: exitCode === 0 || exitCode === 2,
    mode: 'execute',
    exitCode,
    targetUrl: validatedTarget,
    confPath: resolvedConf,
    ruleCount: rules.length,
    dockerArgs,
    stdout: proc.stdout ?? '',
    stderr: proc.stderr ?? '',
  };
}

function parseCliArgs(argv) {
  const opts = {
    targetUrl: DEFAULT_ZAP_TARGETS[0],
    confPath: DEFAULT_CONF_PATH,
    dryRun: true,
    execute: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) {
      opts.targetUrl = argv[++i];
    } else if (arg === '--conf' && argv[i + 1]) {
      opts.confPath = argv[++i];
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--no-dry-run') {
      opts.dryRun = false;
    } else if (arg === '--execute') {
      opts.execute = true;
      opts.dryRun = false;
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      throw new Error(`UNKNOWN_ARG: ${arg}`);
    }
  }
  return opts;
}

if (import.meta.main) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const result = await runZapBaseline(opts);
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `${result.ok ? 'PASS' : 'FAIL'} zap-baseline (${result.mode}) target=${result.targetUrl} rules=${result.ruleCount}`,
      );
    }
    if (!result.ok) process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
