import assert from 'node:assert/strict';
import test from 'node:test';
import { createFutureDisabledPorts, DisabledPortError } from './future-ports.mjs';
import { extractIndexableText, renderSafeMarkdown } from './markdown-safe.mjs';
import {
  assessSpamRisk,
  buildRfc8058Headers,
  evaluateCustomFilters,
  filterNotification,
  formatPrometheusMetrics,
  signWebhookPayload,
  verifyWebhookSignature,
} from './moderation-filters.mjs';
import { buildRssFeed, inspectSafeLink } from './safelink.mjs';

test('inspectSafeLink flags punycode, raw IP, HTTP, embedded creds, and blocks local hosts', () => {
  assert.equal(inspectSafeLink('https://manfund.example/role').risk, 'SAFE');
  assert.equal(inspectSafeLink('http://manfund.example/role').interstitialRequired, true);
  assert.equal(inspectSafeLink('https://xn--pple-43d.example/').risk, 'WARN');
  assert.equal(inspectSafeLink('https://user:pass@evil.example/').risk, 'WARN');
  assert.equal(inspectSafeLink('https://127.0.0.1/admin').risk, 'WARN');
  assert.equal(inspectSafeLink('https://localhost/admin').allowed, false);
  assert.equal(inspectSafeLink('javascript:alert(1)').allowed, false);
});

test('renderSafeMarkdown escapes raw HTML and blocks javascript: links, extractIndexableText extracts PDF/text', () => {
  const html = renderSafeMarkdown('# Title\n<script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://example.com) [star](https://example.com/a*b*c) **bold**');
  assert.match(html, /<h1>Title<\/h1>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.match(html, /href="https:\/\/example\.com"/);
  assert.match(html, /href="https:\/\/example\.com\/a\*b\*c"/);
  assert.match(html, /<strong>bold<\/strong>/);

  assert.equal(extractIndexableText(Buffer.from('Hello script'), 'text/plain'), 'Hello script');
  assert.equal(extractIndexableText(Buffer.from('BT (Scene One Draft) Tj ET'), 'application/pdf'), 'Scene One Draft');
});

test('buildRssFeed escapes XML safely', () => {
  const xml = buildRssFeed({
    title: 'MAN-FUND <Feed>',
    link: 'https://manfund.example',
    description: 'Updates & roles',
    items: [{ id: '1', title: 'Casting <A&B>', link: 'https://manfund.example/1', summary: 'hi' }],
  });
  assert.match(xml, /MAN-FUND &lt;Feed&gt;/);
  assert.match(xml, /Casting &lt;A&amp;B&gt;/);
});

test('createFutureDisabledPorts unconditionally throws DisabledPortError and audits attempts', async () => {
  const denied = [];
  const ports = createFutureDisabledPorts({ onDenied: e => denied.push(e) });
  await assert.rejects(() => ports.PaymentEscrowPort.authorizeHold({}), err => err instanceof DisabledPortError && err.code === 'ADR_012_DISABLED');
  await assert.rejects(() => ports.TicketingCheckoutPort.createCheckoutSession({}), /ADR_012_DISABLED/);
  await assert.rejects(() => ports.ExpensePayoutPort.executeVendorPayout({}), /ADR_012_DISABLED/);
  await assert.rejects(() => ports.SponsorBillingPort.chargeSubscription({}), /ADR_012_DISABLED/);
  await assert.rejects(() => ports.InvestmentCompliancePort.verifyInvestorEligibility({}), /ADR_012_DISABLED/);
  await assert.rejects(() => ports.ExternalFederationPort.publishActivityPubObject({}), /FEDERATION_GATE_DISABLED/);
  await assert.rejects(() => ports.VoiceCallPort.createCallSession({}), /VOICE_PORT_DISABLED/);
  assert.equal(denied.length, 7);
});

test('moderation filters, notification policy, webhook HMAC, RFC 8058, metrics, and ADR-018 hold', () => {
  const filters = [{ phrase: 'spoiler', action: 'blur', contexts: ['feed'] }, { phrase: 'scam', action: 'hide', contexts: ['feed'] }];
  assert.equal(evaluateCustomFilters('Big spoiler scam', filters, 'feed').action, 'hide');
  assert.equal(evaluateCustomFilters('Big spoiler', filters, 'search').action, 'none');

  assert.equal(filterNotification({ filterNotFollowing: true }, { isFollowing: false }).route, 'requests');
  assert.equal(filterNotification({ filterNotFollowing: true }, { mandatory: true, isFollowing: false }).route, 'inbox');

  const body = JSON.stringify({ event: 'post.created' });
  const nowSec = 1700000000;
  const sig = signWebhookPayload('test-secret-key', nowSec, body);
  assert.equal(verifyWebhookSignature('test-secret-key', sig, body, { nowSec }), true);
  assert.equal(verifyWebhookSignature('wrong-secret', sig, body, { nowSec }), false);
  assert.equal(verifyWebhookSignature('test-secret-key', sig, body, { nowSec: nowSec + 999 }), false);

  assert.equal(buildRfc8058Headers('https://manfund.example/u/1')['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.throws(() => buildRfc8058Headers('http://manfund.example/u/1'), /HTTPS_UNSUBSCRIBE_REQUIRED/);

  const prom = formatPrometheusMetrics([{ name: 'mf_requests_total', type: 'counter', samples: [{ labels: { code: '200' }, value: 42 }] }]);
  assert.match(prom, /mf_requests_total\{code="200"\} 42/);

  const hold = assessSpamRisk({ body: 'guaranteed profit', linkCount: 5, duplicateCount: 4 });
  assert.equal(hold.action, 'TEMPORARY_HOLD');
  assert.equal(hold.reversible, true);
  assert.equal(hold.requiresHumanAppeal, true);
});
