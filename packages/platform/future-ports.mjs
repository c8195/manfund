/**
 * Non-executable ADR-012 / gated future interface placeholders (Wave S5).
 * Every method unconditionally throws DisabledPortError and optionally audits the attempt.
 */
export class DisabledPortError extends Error {
  constructor(portName, methodName, reasonCode = 'ADR_012_DISABLED') {
    super(`${reasonCode}: ${portName}.${methodName} is disabled by governance policy`);
    this.name = 'DisabledPortError';
    this.code = reasonCode;
    this.portName = portName;
    this.methodName = methodName;
  }
}

function makeDisabledPort(portName, methods, reasonCode, onDenied) {
  const port = {};
  for (const method of methods) {
    port[method] = async () => {
      if (typeof onDenied === 'function') {
        await onDenied({ portName, methodName: method, code: reasonCode });
      }
      throw new DisabledPortError(portName, method, reasonCode);
    };
  }
  return Object.freeze(port);
}

export function createFutureDisabledPorts({ onDenied } = {}) {
  return Object.freeze({
    PaymentEscrowPort: makeDisabledPort('PaymentEscrowPort', ['authorizeHold', 'releaseMilestone', 'refundEscrow'], 'ADR_012_DISABLED', onDenied),
    TicketingCheckoutPort: makeDisabledPort('TicketingCheckoutPort', ['createCheckoutSession', 'issuePaidTicket', 'reconcileRefund'], 'ADR_012_DISABLED', onDenied),
    ExpensePayoutPort: makeDisabledPort('ExpensePayoutPort', ['executeVendorPayout', 'generateGstInvoice', 'extractOcrReceipt'], 'ADR_012_DISABLED', onDenied),
    SponsorBillingPort: makeDisabledPort('SponsorBillingPort', ['createBillboardCampaign', 'chargeSubscription', 'allocatePatronCredit'], 'ADR_012_DISABLED', onDenied),
    InvestmentCompliancePort: makeDisabledPort('InvestmentCompliancePort', ['verifyInvestorEligibility', 'calculateRecoupmentWaterfall', 'recordIpRightsPackage'], 'ADR_012_DISABLED', onDenied),
    ExternalFederationPort: makeDisabledPort('ExternalFederationPort', ['publishActivityPubObject', 'syncFaspProvider'], 'FEDERATION_GATE_DISABLED', onDenied),
    VoiceCallPort: makeDisabledPort('VoiceCallPort', ['createCallSession', 'issueTurnCredentials'], 'VOICE_PORT_DISABLED', onDenied),
  });
}
