import assert from 'node:assert/strict';
import test from 'node:test';
import { createFutureDisabledPorts, DisabledPortError } from '../platform/future-ports.mjs';
import { createSandboxPorts } from './sandbox-ports.mjs';
import { SANDBOX_ROUTES } from './sandbox-http.mjs';
import { postgresSandbox } from './postgres-sandbox.mjs';

test('createSandboxPorts mirrors all 7 gated interfaces with sandbox:true without weakening default disabled ports', async () => {
  const calls = [];
  const ports = createSandboxPorts({ onCall: c => calls.push(c) });

  const hold = await ports.PaymentEscrowPort.authorizeHold({ amountMinor: 250000, currency: 'INR' });
  assert.equal(hold.sandbox, true);
  assert.equal(hold.status, 'HELD');
  assert.equal((await ports.PaymentEscrowPort.releaseMilestone({ holdRef: hold.holdRef })).status, 'RELEASED');
  assert.equal((await ports.PaymentEscrowPort.refundEscrow({ holdRef: hold.holdRef })).status, 'REFUNDED');

  const ticket = await ports.TicketingCheckoutPort.issuePaidTicket({ eventTitle: 'Indie Screening' });
  assert.equal(ticket.sandbox, true);
  assert.match(ticket.ticketCode, /^MF-MOCK-/);
  assert.equal((await ports.TicketingCheckoutPort.reconcileRefund({ ticketCode: ticket.ticketCode })).status, 'REFUNDED');

  const invoice = await ports.ExpensePayoutPort.generateGstInvoice({ subtotalMinor: 100000, gstRatePct: 18 });
  assert.equal(invoice.gstMinor, 18000);
  assert.equal(invoice.totalMinor, 118000);

  const sponsor = await ports.SponsorBillingPort.createBillboardCampaign({ sponsorName: 'Acme' });
  assert.equal(sponsor.status, 'ACTIVE_MOCK');

  const wf = await ports.InvestmentCompliancePort.calculateRecoupmentWaterfall({
    principalMinor: 100000, preferredReturnPct: 20, projectedRevenueMinor: 150000,
  });
  assert.equal(wf.preferredTargetMinor, 120000);
  assert.equal(wf.investorRecoupedMinor, 120000);
  assert.equal(wf.remainingProfitMinor, 30000);

  const fed = await ports.ExternalFederationPort.publishActivityPubObject({ summary: 'Hello local' });
  assert.equal(fed.externalNetwork, false);
  const fasp = await ports.ExternalFederationPort.syncFaspProvider({ providerName: 'local-fasp' });
  assert.equal(fasp.status, 'SYNCED_MOCK');

  const turn = await ports.VoiceCallPort.issueTurnCredentials();
  assert.equal(turn.simulated, true);
  assert.equal(calls.length, 11);

  // Default disabled ports remain strictly locked!
  const disabled = createFutureDisabledPorts();
  await assert.rejects(() => disabled.PaymentEscrowPort.authorizeHold({}), err => err instanceof DisabledPortError && err.code === 'ADR_012_DISABLED');
});

test('postgresSandbox fails closed without bearer token and exposes all 21 routes', async () => {
  assert.equal(SANDBOX_ROUTES.size, 21);
  const [status, data] = await postgresSandbox(null, { route: 'overview', method: 'GET', token: undefined });
  assert.equal(status, 401);
  assert.equal(data.error, 'AUTH_REQUIRED');
});
