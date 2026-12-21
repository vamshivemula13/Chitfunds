/**
 * ChitConnect Core Domain Types (Live Express API matching Java Spring Boot DTOs)
 *
 * FINANCIAL PRECISION RULE:
 * All monetary amounts in server storage and calculations are stored as integer
 * paise (1 INR = 100 paise) to mirror Java BigDecimal / MySQL DECIMAL(19,2) and
 * completely avoid IEEE-754 floating-point rounding errors.
 */

export type RoleName = 'ADMIN' | 'CUSTOMER';

export type PaymentMode = 'CASH' | 'ONLINE_UPI' | 'ONLINE_CARD' | 'ONLINE_NETBANKING';
export type PaymentStatus = 'PENDING' | 'VERIFIED' | 'FAILED' | 'REVERSED' | 'REFUNDED';
export type InstallmentStatus = 'UPCOMING' | 'DUE' | 'PARTIAL' | 'PAID' | 'OVERDUE';
export type DrawStatus = 'SCHEDULED' | 'COMPLETED' | 'APPROVED';
export type DrawMethod = 'FIXED_SEQUENCE' | 'AUCTION_APPROVED';
export type PayoutStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'COMPLETED' | 'CANCELLED';
export type KycStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';
export type GroupStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED' | 'CLOSED';
export type FundRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'FULFILLED';
export type EnrollmentStatus = 'PENDING' | 'ACTIVE' | 'REMOVED';
export type AccountType = 'ASSET' | 'LIABILITY' | 'INCOME' | 'EXPENSE' | 'EQUITY';
export type BillingCycle = 'MONTHLY' | 'ANNUAL';

export interface User {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  passwordHash: string;
  role: RoleName;
  avatarUrl?: string;
  active: boolean;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RefreshToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  revoked: boolean;
  createdAt: string;
}

export interface PasswordResetToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  used: boolean;
  createdAt: string;
}

export interface Tenant {
  id: string;
  code: string;
  name: string;
  legalName: string;
  city: string;
  district: string;
  state: string;
  pincode: string;
  foremanName: string;
  foremanRegistrationNo: string;
  gstin: string;
  phone: string;
  email: string;
  address: string;
  bankName: string;
  bankAccountMasked: string;
  ifscCode: string;
  sandboxMode: boolean;
  operationsEnabled: boolean; // Disabled for live funds until registrar approval
  createdAt: string;
  updatedAt: string;
}

export interface TenantUser {
  id: string;
  tenantId: string;
  userId: string;
  role: RoleName;
  active: boolean;
  createdAt: string;
}

export interface TenantSettings {
  tenantId: string;
  receiptPrefix: string;
  defaultCommissionPct: number; // e.g., 5.0
  defaultLateFeePaise: number;
  graceDays: number;
  notifySmsEnabled: boolean;
  notifyWhatsappEnabled: boolean;
  notifyEmailEnabled: boolean;
  complianceAcknowledged: boolean;
  updatedAt: string;
}

export interface Nominee {
  id: string;
  customerId: string;
  name: string;
  relationship: string;
  phone: string;
  sharePct: number;
}

export interface KycDocument {
  id: string;
  tenantId: string;
  customerId: string;
  docType: 'AADHAAR' | 'PAN' | 'ADDRESS_PROOF' | 'BANK_PASSBOOK';
  documentNumberMasked: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  fileDataUrl?: string;
  status: KycStatus;
  verifiedBy?: string;
  verifiedAt?: string;
  remarks?: string;
  uploadedAt: string;
}

export interface CustomerProfile {
  id: string;
  userId: string;
  tenantId: string; // Tenant relationship record; same userId may join multiple tenants
  customerCode: string;
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth?: string;
  occupation: string;
  monthlyIncomePaise: number;
  address: string;
  city: string;
  state: string;
  pincode: string;
  panMasked: string;
  aadhaarMasked: string;
  kycStatus: KycStatus;
  active: boolean;
  createdAt: string;
}

export interface ChitProduct {
  id: string;
  tenantId: string;
  name: string;
  chitValuePaise: number;
  memberCount: number;
  durationMonths: number;
  monthlyInstallmentPaise: number;
  commissionPct: number;
  lateFeePaise: number;
  description: string;
  active: boolean;
}

export interface ChitGroup {
  id: string;
  tenantId: string;
  productId?: string;
  groupCode: string;
  name: string;
  psoNumber: string; // Prior Sanction Order number (Chit Funds Act 1982)
  commencementCertNo: string;
  chitValuePaise: number;
  memberCount: number;
  durationMonths: number;
  monthlyInstallmentPaise: number;
  commissionPct: number;
  lateFeePaise: number;
  dividendEnabled: boolean;
  drawMethod: DrawMethod;
  startDate: string; // YYYY-MM-DD
  monthlyDueDay: number; // 1..28
  currentMonth: number;
  status: GroupStatus;
  agreementTerms: string;
  createdAt: string;
}

export interface ChitMember {
  id: string;
  tenantId: string;
  groupId: string;
  customerId: string;
  userId: string;
  ticketNumber: number;
  status: EnrollmentStatus;
  agreementAccepted: boolean;
  joinedAt: string;
  hasWon: boolean;
  wonMonth?: number;
}

export interface InstallmentPeriod {
  id: string;
  tenantId: string;
  groupId: string;
  monthNumber: number;
  dueDate: string; // YYYY-MM-DD
  installmentAmountPaise: number;
  dividendPerMemberPaise: number;
  netPayablePaise: number;
}

export interface MemberInstallment {
  id: string;
  tenantId: string;
  groupId: string;
  periodId: string;
  memberId: string;
  customerId: string;
  userId: string;
  ticketNumber: number;
  monthNumber: number;
  dueDate: string;
  baseAmountPaise: number;
  dividendPaise: number;
  lateFeePaise: number;
  netDuePaise: number;
  paidPaise: number;
  status: InstallmentStatus;
  paidAt?: string;
}

export interface Payment {
  id: string;
  tenantId: string;
  groupId: string;
  installmentId: string;
  memberId: string;
  customerId: string;
  userId: string;
  amountPaise: number;
  mode: PaymentMode;
  status: PaymentStatus;
  paymentDate: string; // YYYY-MM-DD
  referenceNo: string;
  remarks?: string;
  recordedByUserId: string;
  receiptId?: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  reversedPaymentId?: string;
  reversalReason?: string;
  journalEntryId?: string;
  createdAt: string;
}

export interface PaymentGatewayTransaction {
  id: string;
  tenantId: string;
  paymentId?: string;
  installmentId: string;
  userId: string;
  provider: 'RAZORPAY' | 'RAZORPAY_SANDBOX';
  orderId: string;
  gatewayPaymentId?: string;
  amountPaise: number;
  currency: 'INR';
  status: 'CREATED' | 'PAID' | 'FAILED' | 'REFUNDED';
  signatureVerified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentWebhookEvent {
  id: string;
  eventId: string;
  provider: string;
  eventType: string;
  orderId: string;
  signatureValid: boolean;
  processedAt: string;
  payloadSummary: string;
}

export interface Receipt {
  id: string;
  tenantId: string;
  receiptNumber: string;
  paymentId: string;
  groupId: string;
  groupCode: string;
  groupName: string;
  customerId: string;
  customerName: string;
  ticketNumber: number;
  monthNumber: number;
  amountPaise: number;
  mode: PaymentMode;
  paymentDate: string;
  referenceNo: string;
  status: 'ISSUED' | 'REVERSED';
  issuedAt: string;
}

export interface MonthlyDraw {
  id: string;
  tenantId: string;
  groupId: string;
  monthNumber: number;
  drawDate: string;
  method: DrawMethod;
  status: DrawStatus;
  winnerMemberId?: string;
  winnerCustomerId?: string;
  winnerCustomerName?: string;
  winnerTicketNumber?: number;
  grossPotPaise: number;
  commissionPaise: number;
  discountPaise: number;
  netPayoutPaise: number;
  notes?: string;
  approvedByUserId?: string;
  approvedAt?: string;
  createdAt: string;
}

export interface Payout {
  id: string;
  tenantId: string;
  drawId: string;
  groupId: string;
  memberId: string;
  customerId: string;
  userId: string;
  monthNumber: number;
  grossAmountPaise: number;
  commissionDeductedPaise: number;
  otherDeductionsPaise: number;
  netPayoutPaise: number;
  status: PayoutStatus;
  payoutDate?: string;
  transferReference?: string;
  paymentChannel: 'NEFT' | 'RTGS' | 'IMPS' | 'CHEQUE';
  documentName?: string;
  approvedByUserId?: string;
  approvedAt?: string;
  completedAt?: string;
  journalEntryId?: string;
  createdAt: string;
}

export interface Account {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  type: AccountType;
  systemAccount: boolean;
}

export interface JournalLine {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debitPaise: number;
  creditPaise: number;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  tenantId: string;
  entryNumber: string;
  entryDate: string;
  description: string;
  referenceType: 'PAYMENT' | 'REVERSAL' | 'PAYOUT' | 'EXPENSE' | 'COMMISSION' | 'MANUAL';
  referenceId: string;
  posted: boolean;
  totalDebitPaise: number;
  totalCreditPaise: number;
  lines: JournalLine[];
  createdByUserId: string;
  createdAt: string;
}

export interface Expense {
  id: string;
  tenantId: string;
  category: 'OFFICE_RENT' | 'COMPLIANCE_FEE' | 'LEGAL' | 'SOFTWARE' | 'UTILITIES' | 'PRINTING' | 'OTHER';
  description: string;
  amountPaise: number;
  expenseDate: string;
  paymentMode: 'CASH' | 'BANK';
  referenceNo: string;
  journalEntryId?: string;
  createdByUserId: string;
  createdAt: string;
}

export interface SubscriptionPlan {
  id: string;
  code: 'STARTER' | 'GROWTH' | 'ENTERPRISE';
  name: string;
  targetAudience: string;
  monthlyPricePaise: number;
  annualPricePaise: number;
  maxGroups: number;
  maxCustomers: number;
  features: string[];
}

export interface TenantSubscription {
  id: string;
  tenantId: string;
  planCode: 'STARTER' | 'GROWTH' | 'ENTERPRISE';
  billingCycle: BillingCycle;
  status: 'ACTIVE' | 'TRIAL' | 'PAST_DUE';
  currentPeriodStart: string;
  currentPeriodEnd: string;
  amountPaise: number;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  tenantId: string;
  userId: string;
  channel: 'IN_APP' | 'SMS_LOG' | 'WHATSAPP_LOG' | 'EMAIL_LOG';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface ComplianceItem {
  id: string;
  tenantId: string;
  code: string;
  title: string;
  authority: string;
  status: 'PENDING' | 'SUBMITTED' | 'VERIFIED';
  documentRef?: string;
  notes?: string;
  updatedAt: string;
}

export interface FundRequest {
  id: string;
  tenantId: string;
  groupId: string;
  memberId: string;
  customerId: string;
  userId: string;
  ticketNumber: number;
  targetMonth: number;
  requestedAmountPaise: number;
  reason: string;
  urgency: 'NORMAL' | 'URGENT';
  status: FundRequestStatus;
  adminRemarks?: string;
  reviewedByUserId?: string;
  reviewedAt?: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  actorUserId: string;
  actorName: string;
  actorRole: RoleName;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface DatabaseState {
  schemaVersion: number;
  users: User[];
  refreshTokens: RefreshToken[];
  passwordResetTokens?: PasswordResetToken[];
  tenants: Tenant[];
  tenantUsers: TenantUser[];
  tenantSettings: TenantSettings[];
  customerProfiles: CustomerProfile[];
  nominees: Nominee[];
  kycDocuments: KycDocument[];
  chitProducts: ChitProduct[];
  chitGroups: ChitGroup[];
  chitMembers: ChitMember[];
  installmentPeriods: InstallmentPeriod[];
  memberInstallments: MemberInstallment[];
  payments: Payment[];
  gatewayTransactions: PaymentGatewayTransaction[];
  webhookEvents: PaymentWebhookEvent[];
  receipts: Receipt[];
  monthlyDraws: MonthlyDraw[];
  payouts: Payout[];
  accounts: Account[];
  journalEntries: JournalEntry[];
  expenses: Expense[];
  subscriptionPlans: SubscriptionPlan[];
  subscriptions: TenantSubscription[];
  notifications: NotificationItem[];
  complianceItems: ComplianceItem[];
  fundRequests?: FundRequest[];
  auditLogs: AuditLog[];
}

export function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

export function fromPaise(paise: number): number {
  return paise / 100;
}

export function formatINR(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}
