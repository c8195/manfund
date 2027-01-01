import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createFutureDisabledPorts, DisabledPortError } from '../packages/platform/future-ports.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const EXCLUDED_ROUTE_SEGMENT_RE =
  /(crowdfund|donation|escrow|checkout|paid-ticket|ticketing|vendor-payout|gst-invoice|expense-ocr|ocr-receipt|recoupment|waterfall|investor|sebi|sponsor-billing|listing-boost|subscription-plan|ip-acquisition|rights-package|mass-audition|campus-placement|watch-party|video-relay)/i;

function walkPageRoutes(dir, baseDir = dir) {
  const routes = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      routes.push(...walkPageRoutes(full, baseDir));
    } else if (entry.isFile() && entry.name === 'page.tsx') {
      const rel = relative(baseDir, dir).replace(/\\/g, '/');
      routes.push(rel ? `/${rel}` : '/');
    }
  }
  return routes.sort();
}

test('OpenAPI live specifications contain zero excluded financial, escrow, ticketing, OCR, IP-transfer, or investor routes', () => {
  const openapiDir = resolve(REPO_ROOT, 'openapi');
  const files = readdirSync(openapiDir).filter(f => f.endsWith('.json'));
  assert.ok(files.length >= 15);

  const livePaths = [];
  for (const file of files) {
    const doc = JSON.parse(readFileSync(resolve(openapiDir, file), 'utf8'));
    const paths = Object.keys(doc.paths || {});
    if (file === 'sandbox.json') {
      for (const p of paths) {
        assert.match(p, /^\/api\/v1\/sandbox\//, `sandbox.json path must stay isolated under /api/v1/sandbox/: ${p}`);
      }
      continue;
    }
    for (const p of paths) {
      livePaths.push(`${file}:${p}`);
      assert.doesNotMatch(
        p,
        EXCLUDED_ROUTE_SEGMENT_RE,
        `Excluded feature route leaked into live OpenAPI ${file}: ${p}`,
      );
    }
  }
  assert.ok(livePaths.length >= 400);
});

test('Next.js proxy ALLOWED_PATHS and App Router pages expose zero excluded live routes', () => {
  const proxySrc = readFileSync(resolve(REPO_ROOT, 'apps/web/app/api/proxy/[...path]/route.ts'), 'utf8');
  const setMatch = /const ALLOWED_PATHS = new Set\(\[([\s\S]*?)\]\);/.exec(proxySrc);
  assert.ok(setMatch, 'ALLOWED_PATHS set must exist in proxy route');
  const entries = [...setMatch[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.ok(entries.length >= 450);

  const liveProxyPaths = entries.filter(p => !p.startsWith('sandbox/'));
  for (const p of liveProxyPaths) {
    assert.doesNotMatch(p, EXCLUDED_ROUTE_SEGMENT_RE, `Excluded feature route leaked into proxy ALLOWED_PATHS: ${p}`);
  }

  const pageRoutes = walkPageRoutes(resolve(REPO_ROOT, 'apps/web/app'));
  assert.ok(pageRoutes.length >= 50);
  for (const r of pageRoutes) {
    if (r === '/sandbox') continue;
    assert.doesNotMatch(r, EXCLUDED_ROUTE_SEGMENT_RE, `Excluded feature page leaked into Next.js App Router: ${r}`);
  }
});

test('createFutureDisabledPorts fails closed on all 7 gated interfaces and audits every denied call', async () => {
  const deniedCalls = [];
  const ports = createFutureDisabledPorts({
    onDenied: evt => deniedCalls.push(evt),
  });

  const expectedMatrix = [
    ['PaymentEscrowPort', 'authorizeHold', 'ADR_012_DISABLED'],
    ['PaymentEscrowPort', 'releaseMilestone', 'ADR_012_DISABLED'],
    ['PaymentEscrowPort', 'refundEscrow', 'ADR_012_DISABLED'],
    ['TicketingCheckoutPort', 'createCheckoutSession', 'ADR_012_DISABLED'],
    ['TicketingCheckoutPort', 'issuePaidTicket', 'ADR_012_DISABLED'],
    ['TicketingCheckoutPort', 'reconcileRefund', 'ADR_012_DISABLED'],
    ['ExpensePayoutPort', 'executeVendorPayout', 'ADR_012_DISABLED'],
    ['ExpensePayoutPort', 'generateGstInvoice', 'ADR_012_DISABLED'],
    ['ExpensePayoutPort', 'extractOcrReceipt', 'ADR_012_DISABLED'],
    ['SponsorBillingPort', 'createBillboardCampaign', 'ADR_012_DISABLED'],
    ['SponsorBillingPort', 'chargeSubscription', 'ADR_012_DISABLED'],
    ['SponsorBillingPort', 'allocatePatronCredit', 'ADR_012_DISABLED'],
    ['InvestmentCompliancePort', 'verifyInvestorEligibility', 'ADR_012_DISABLED'],
    ['InvestmentCompliancePort', 'calculateRecoupmentWaterfall', 'ADR_012_DISABLED'],
    ['InvestmentCompliancePort', 'recordIpRightsPackage', 'ADR_012_DISABLED'],
    ['ExternalFederationPort', 'publishActivityPubObject', 'FEDERATION_GATE_DISABLED'],
    ['ExternalFederationPort', 'syncFaspProvider', 'FEDERATION_GATE_DISABLED'],
    ['VoiceCallPort', 'createCallSession', 'VOICE_PORT_DISABLED'],
    ['VoiceCallPort', 'issueTurnCredentials', 'VOICE_PORT_DISABLED'],
  ];

  for (const [portName, methodName, expectedCode] of expectedMatrix) {
    await assert.rejects(
      () => ports[portName][methodName]({}),
      err => err instanceof DisabledPortError && err.code === expectedCode && err.portName === portName && err.methodName === methodName,
    );
  }
  assert.equal(deniedCalls.length, expectedMatrix.length);
});

test('SQL migrations keep gated tables, sandbox isolation, and feature flags strictly CLOSED', () => {
  const sql41 = readFileSync(resolve(REPO_ROOT, 'db/migrations/0041_l5_events_catalog.sql'), 'utf8');
  assert.match(sql41, /ticket_price_enabled boolean NOT NULL DEFAULT false CHECK \(ticket_price_enabled = false\)/);
  assert.match(sql41, /\('RELEASE_CALENDAR', false, 'LICENSE_REQUIRED', 0\)/);
  assert.match(sql41, /\('MASS_AUDITION_ENTERPRISE', false, 'DISABLED', 0\)/);

  const sql47 = readFileSync(resolve(REPO_ROOT, 'db/migrations/0047_s5_podcasts_events_future_ports.sql'), 'utf8');
  assert.match(sql47, /monetization_enabled boolean NOT NULL DEFAULT false CHECK \(monetization_enabled = false\)/);
  assert.match(sql47, /ticket_price_enabled boolean NOT NULL DEFAULT false CHECK \(ticket_price_enabled = false\)/);
  assert.match(sql47, /SKIPPED_LICENSE_DISABLED/);

  const sql53 = readFileSync(resolve(REPO_ROOT, 'db/migrations/0053_sandbox_gated_features.sql'), 'utf8');
  const sandboxMatches = sql53.match(/sandbox_only boolean NOT NULL DEFAULT true CHECK \(sandbox_only = true\)/g) || [];
  assert.equal(sandboxMatches.length, 12);
  assert.match(sql53, /VALUES \('default', false, true, 100\)/);
  assert.match(sql53, /FORCE ROW LEVEL SECURITY/);

  const sql62 = readFileSync(resolve(REPO_ROOT, 'db/migrations/0062_h4_feature_flags_and_ops.sql'), 'utf8');
  assert.match(sql62, /SELECT env, gate\.flag_key, false, 0, gate\.description/);
  assert.match(sql62, /'adr012_financial_execution'/);
  assert.match(sql62, /'federation_gate'/);
  assert.match(sql62, /'licensed_catalog_ingest'/);
  assert.match(sql62, /'b09_live_enrollment'/);
});
