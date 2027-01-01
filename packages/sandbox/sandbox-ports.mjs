import { randomBytes, createHash } from 'node:crypto';

/**
 * Opt-in local sandbox/mock adapters mirroring packages/platform/future-ports.mjs.
 * Zero external network calls, zero real money, zero real biometrics.
 * The default createFutureDisabledPorts() remains unchanged and continues to throw ADR_012_DISABLED.
 */
function mockId(prefix) {
  return `${prefix}_mock_${randomBytes(6).toString('hex')}`;
}

export function createSandboxPorts({ onCall } = {}) {
  const record = async (portName, methodName, payload) => {
    if (typeof onCall === 'function') {
      await onCall({ portName, methodName, sandbox: true, payload });
    }
  };

  return Object.freeze({
    PaymentEscrowPort: Object.freeze({
      async authorizeHold(input = {}) {
        await record('PaymentEscrowPort', 'authorizeHold', input);
        return { sandbox: true, holdRef: mockId('esc'), status: 'HELD', amountMinor: Number(input.amountMinor || 0), currency: input.currency || 'INR' };
      },
      async releaseMilestone(input = {}) {
        await record('PaymentEscrowPort', 'releaseMilestone', input);
        return { sandbox: true, holdRef: input.holdRef || mockId('esc'), status: 'RELEASED' };
      },
      async refundEscrow(input = {}) {
        await record('PaymentEscrowPort', 'refundEscrow', input);
        return { sandbox: true, holdRef: input.holdRef || mockId('esc'), status: 'REFUNDED' };
      },
    }),
    TicketingCheckoutPort: Object.freeze({
      async createCheckoutSession(input = {}) {
        await record('TicketingCheckoutPort', 'createCheckoutSession', input);
        return { sandbox: true, sessionId: mockId('chk'), status: 'MOCK_READY' };
      },
      async issuePaidTicket(input = {}) {
        await record('TicketingCheckoutPort', 'issuePaidTicket', input);
        return { sandbox: true, ticketCode: `MF-MOCK-${randomBytes(4).toString('hex').toUpperCase()}`, status: 'ISSUED' };
      },
      async reconcileRefund(input = {}) {
        await record('TicketingCheckoutPort', 'reconcileRefund', input);
        return { sandbox: true, ticketCode: input.ticketCode || '', status: 'REFUNDED' };
      },
    }),
    ExpensePayoutPort: Object.freeze({
      async executeVendorPayout(input = {}) {
        await record('ExpensePayoutPort', 'executeVendorPayout', input);
        return { sandbox: true, payoutRef: mockId('pay'), status: 'PAID_MOCK' };
      },
      async generateGstInvoice(input = {}) {
        await record('ExpensePayoutPort', 'generateGstInvoice', input);
        const subtotal = Math.max(0, Number(input.subtotalMinor || 0));
        const gstRatePct = Math.min(28, Math.max(0, Number(input.gstRatePct ?? 18)));
        const gstMinor = Math.round((subtotal * gstRatePct) / 100);
        return { sandbox: true, invoiceNumber: `MOCK-GST-${Date.now()}-${randomBytes(2).toString('hex').toUpperCase()}`, subtotalMinor: subtotal, gstMinor, totalMinor: subtotal + gstMinor };
      },
      async extractOcrReceipt(input = {}) {
        await record('ExpensePayoutPort', 'extractOcrReceipt', input);
        return { sandbox: true, vendorName: String(input.vendorName || 'Sample Studio Supplies'), extractedTotalMinor: Number(input.amountMinor || 0), confidence: 0.99, simulated: true };
      },
    }),
    SponsorBillingPort: Object.freeze({
      async createBillboardCampaign(input = {}) {
        await record('SponsorBillingPort', 'createBillboardCampaign', input);
        return { sandbox: true, campaignRef: mockId('cmp'), status: 'ACTIVE_MOCK' };
      },
      async chargeSubscription(input = {}) {
        await record('SponsorBillingPort', 'chargeSubscription', input);
        return { sandbox: true, chargeRef: mockId('chg'), status: 'CHARGED_MOCK' };
      },
      async allocatePatronCredit(input = {}) {
        await record('SponsorBillingPort', 'allocatePatronCredit', input);
        return { sandbox: true, creditRef: mockId('crd'), credits: Number(input.credits || 0) };
      },
    }),
    InvestmentCompliancePort: Object.freeze({
      async verifyInvestorEligibility(input = {}) {
        await record('InvestmentCompliancePort', 'verifyInvestorEligibility', input);
        return { sandbox: true, status: input.acknowledgedRisks === true ? 'MOCK_ELIGIBLE' : 'MOCK_CHECKLIST_PENDING', sebiRealCheck: false };
      },
      async calculateRecoupmentWaterfall(input = {}) {
        await record('InvestmentCompliancePort', 'calculateRecoupmentWaterfall', input);
        const principal = Math.max(0, Number(input.principalMinor || 0));
        const prefPct = Math.min(100, Math.max(0, Number(input.preferredReturnPct ?? 15)));
        const revenue = Math.max(0, Number(input.projectedRevenueMinor || 0));
        const prefTarget = Math.round(principal * (1 + prefPct / 100));
        const investorRecouped = Math.min(revenue, prefTarget);
        const remainingProfit = Math.max(0, revenue - prefTarget);
        return { sandbox: true, principalMinor: principal, preferredTargetMinor: prefTarget, investorRecoupedMinor: investorRecouped, remainingProfitMinor: remainingProfit };
      },
      async recordIpRightsPackage(input = {}) {
        await record('InvestmentCompliancePort', 'recordIpRightsPackage', input);
        const digest = createHash('sha256').update(String(input.title || '')).digest('hex');
        return { sandbox: true, rightsDigestSha256: digest, status: 'RECORDED_MOCK' };
      },
    }),
    ExternalFederationPort: Object.freeze({
      async publishActivityPubObject(input = {}) {
        await record('ExternalFederationPort', 'publishActivityPubObject', input);
        return { sandbox: true, objectUri: `https://sandbox.manfund.invalid/objects/${randomBytes(6).toString('hex')}`, deliveredTo: ['local-simulator'], externalNetwork: false };
      },
      async syncFaspProvider(input = {}) {
        await record('ExternalFederationPort', 'syncFaspProvider', input);
        return { sandbox: true, provider: String(input.providerName || 'mock-fasp'), status: 'SYNCED_MOCK', externalNetwork: false };
      },
    }),
    VoiceCallPort: Object.freeze({
      async createCallSession(input = {}) {
        await record('VoiceCallPort', 'createCallSession', input);
        return { sandbox: true, sessionRef: mockId('call'), status: 'MOCK_READY' };
      },
      async issueTurnCredentials() {
        await record('VoiceCallPort', 'issueTurnCredentials', {});
        return { sandbox: true, urls: ['turn:sandbox.manfund.invalid:3478'], ttlSeconds: 300, simulated: true };
      },
    }),
  });
}
