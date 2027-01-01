export class DisabledPortError extends Error {
  code: string;
  portName: string;
  methodName: string;
  constructor(portName: string, methodName: string, reasonCode?: string);
}

export interface PaymentEscrowPort {
  authorizeHold(input: Record<string, unknown>): Promise<never>;
  releaseMilestone(input: Record<string, unknown>): Promise<never>;
  refundEscrow(input: Record<string, unknown>): Promise<never>;
}

export interface TicketingCheckoutPort {
  createCheckoutSession(input: Record<string, unknown>): Promise<never>;
  issuePaidTicket(input: Record<string, unknown>): Promise<never>;
  reconcileRefund(input: Record<string, unknown>): Promise<never>;
}

export interface ExpensePayoutPort {
  executeVendorPayout(input: Record<string, unknown>): Promise<never>;
  generateGstInvoice(input: Record<string, unknown>): Promise<never>;
  extractOcrReceipt(input: Record<string, unknown>): Promise<never>;
}

export interface SponsorBillingPort {
  createBillboardCampaign(input: Record<string, unknown>): Promise<never>;
  chargeSubscription(input: Record<string, unknown>): Promise<never>;
  allocatePatronCredit(input: Record<string, unknown>): Promise<never>;
}

export interface InvestmentCompliancePort {
  verifyInvestorEligibility(input: Record<string, unknown>): Promise<never>;
  calculateRecoupmentWaterfall(input: Record<string, unknown>): Promise<never>;
  recordIpRightsPackage(input: Record<string, unknown>): Promise<never>;
}

export interface ExternalFederationPort {
  publishActivityPubObject(input: Record<string, unknown>): Promise<never>;
  syncFaspProvider(input: Record<string, unknown>): Promise<never>;
}

export interface VoiceCallPort {
  createCallSession(input: Record<string, unknown>): Promise<never>;
  issueTurnCredentials(input: Record<string, unknown>): Promise<never>;
}

export function createFutureDisabledPorts(options?: {
  onDenied?: (event: { portName: string; methodName: string; code: string }) => void | Promise<void>;
}): Readonly<{
  PaymentEscrowPort: PaymentEscrowPort;
  TicketingCheckoutPort: TicketingCheckoutPort;
  ExpensePayoutPort: ExpensePayoutPort;
  SponsorBillingPort: SponsorBillingPort;
  InvestmentCompliancePort: InvestmentCompliancePort;
  ExternalFederationPort: ExternalFederationPort;
  VoiceCallPort: VoiceCallPort;
}>;
