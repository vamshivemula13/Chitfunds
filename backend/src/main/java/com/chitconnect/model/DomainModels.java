package com.chitconnect.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.ArrayList;
import java.util.List;

public final class DomainModels {
    private DomainModels() {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class User {
        public String id;
        public String email;
        public String fullName;
        public String phone;
        public String passwordHash;
        public String role; // ADMIN | CUSTOMER
        public String avatarUrl;
        public String photoDataUrl;
        public String approvalStatus = "APPROVED"; // PENDING | APPROVED | REJECTED
        public String rejectionReason;
        public boolean active = true;
        public boolean emailVerified = false;
        public String createdAt;
        public String updatedAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class RefreshToken {
        public String id;
        public String userId;
        public String tokenHash;
        public String expiresAt;
        public boolean revoked;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class PasswordResetToken {
        public String id;
        public String userId;
        public String tokenHash;
        public String expiresAt;
        public boolean used;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Tenant {
        public String id;
        public String code;
        public String name;
        public String legalName;
        public String city;
        public String district;
        public String state = "Telangana";
        public String pincode;
        public String foremanName;
        public String foremanRegistrationNo;
        public String gstin = "";
        public String phone;
        public String email;
        public String address;
        public String bankName = "";
        public String bankAccountMasked = "";
        public String ifscCode = "";
        public boolean sandboxMode = true;
        public boolean operationsEnabled = false;
        public String createdAt;
        public String updatedAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class TenantUser {
        public String id;
        public String tenantId;
        public String userId;
        public String role;
        public boolean active = true;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class TenantSettings {
        public String tenantId;
        public String receiptPrefix;
        public double defaultCommissionPct = 5.0;
        public long defaultLateFeePaise = 15000;
        public int graceDays = 5;
        public boolean notifySmsEnabled = true;
        public boolean notifyWhatsappEnabled = false;
        public boolean notifyEmailEnabled = true;
        public boolean complianceAcknowledged = false;
        public String updatedAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Nominee {
        public String id;
        public String customerId;
        public String name;
        public String relationship;
        public String phone;
        public int sharePct = 100;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class KycDocument {
        public String id;
        public String tenantId;
        public String customerId;
        public String docType;
        public String documentNumberMasked;
        public String fileName;
        public String mimeType;
        public long fileSizeBytes;
        public String fileDataUrl;
        public String status = "PENDING";
        public String verifiedBy;
        public String verifiedAt;
        public String remarks;
        public String uploadedAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class CustomerProfile {
        public String id;
        public String userId;
        public String tenantId;
        public String customerCode;
        public String fullName;
        public String email;
        public String phone;
        public String dateOfBirth;
        public String occupation;
        public long monthlyIncomePaise;
        public String address;
        public String city;
        public String state = "Telangana";
        public String pincode;
        public String panMasked;
        public String aadhaarMasked;
        public String kycStatus = "PENDING";
        public boolean active = true;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class ChitProduct {
        public String id;
        public String tenantId;
        public String name;
        public long chitValuePaise;
        public int memberCount;
        public int durationMonths;
        public long monthlyInstallmentPaise;
        public double commissionPct;
        public long lateFeePaise;
        public String description;
        public boolean active = true;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class ChitGroup {
        public String id;
        public String tenantId;
        public String productId;
        public String groupCode;
        public String name;
        public String psoNumber;
        public String commencementCertNo;
        public long chitValuePaise;
        public int memberCount;
        public int durationMonths;
        public long monthlyInstallmentPaise;
        public double commissionPct;
        public long lateFeePaise;
        public boolean dividendEnabled;
        public String drawMethod = "FIXED_SEQUENCE";
        public String startDate;
        public int monthlyDueDay = 5;
        public int currentMonth = 1;
        public String status = "ACTIVE";
        public String agreementTerms;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class ChitMember {
        public String id;
        public String tenantId;
        public String groupId;
        public String customerId;
        public String userId;
        public int ticketNumber;
        public String status = "ACTIVE";
        public boolean agreementAccepted = true;
        public String joinedAt;
        public boolean hasWon;
        public Integer wonMonth;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class InstallmentPeriod {
        public String id;
        public String tenantId;
        public String groupId;
        public int monthNumber;
        public String dueDate;
        public long installmentAmountPaise;
        public long dividendPerMemberPaise;
        public long netPayablePaise;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class MemberInstallment {
        public String id;
        public String tenantId;
        public String groupId;
        public String periodId;
        public String memberId;
        public String customerId;
        public String userId;
        public int ticketNumber;
        public int monthNumber;
        public String dueDate;
        public long baseAmountPaise;
        public long dividendPaise;
        public long lateFeePaise;
        public long netDuePaise;
        public long paidPaise;
        public String status = "DUE";
        public String paidAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Payment {
        public String id;
        public String tenantId;
        public String groupId;
        public String installmentId;
        public String memberId;
        public String customerId;
        public String userId;
        public long amountPaise;
        public String mode;
        public String status;
        public String paymentDate;
        public String referenceNo;
        public String remarks;
        public String recordedByUserId;
        public String receiptId;
        public String gatewayOrderId;
        public String gatewayPaymentId;
        public String reversedPaymentId;
        public String reversalReason;
        public String journalEntryId;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class PaymentGatewayTransaction {
        public String id;
        public String tenantId;
        public String paymentId;
        public String installmentId;
        public String userId;
        public String provider;
        public String orderId;
        public String gatewayPaymentId;
        public long amountPaise;
        public String currency = "INR";
        public String status = "CREATED";
        public boolean signatureVerified;
        public String createdAt;
        public String updatedAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class PaymentWebhookEvent {
        public String id;
        public String eventId;
        public String provider;
        public String eventType;
        public String orderId;
        public boolean signatureValid;
        public String processedAt;
        public String payloadSummary;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Receipt {
        public String id;
        public String tenantId;
        public String receiptNumber;
        public String paymentId;
        public String groupId;
        public String groupCode;
        public String groupName;
        public String customerId;
        public String customerName;
        public int ticketNumber;
        public int monthNumber;
        public long amountPaise;
        public String mode;
        public String paymentDate;
        public String referenceNo;
        public String status = "ISSUED";
        public String issuedAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class MonthlyDraw {
        public String id;
        public String tenantId;
        public String groupId;
        public int monthNumber;
        public String drawDate;
        public String method;
        public String status;
        public String winnerMemberId;
        public String winnerCustomerId;
        public String winnerCustomerName;
        public Integer winnerTicketNumber;
        public long grossPotPaise;
        public long commissionPaise;
        public long discountPaise;
        public long netPayoutPaise;
        public String notes;
        public String approvedByUserId;
        public String approvedAt;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Payout {
        public String id;
        public String tenantId;
        public String drawId;
        public String groupId;
        public String memberId;
        public String customerId;
        public String userId;
        public int monthNumber;
        public long grossAmountPaise;
        public long commissionDeductedPaise;
        public long otherDeductionsPaise;
        public long netPayoutPaise;
        public String status;
        public String payoutDate;
        public String transferReference;
        public String paymentChannel = "NEFT";
        public String documentName;
        public String approvedByUserId;
        public String approvedAt;
        public String completedAt;
        public String journalEntryId;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Account {
        public String id;
        public String tenantId;
        public String code;
        public String name;
        public String type;
        public boolean systemAccount;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class JournalLine {
        public String id;
        public String accountId;
        public String accountCode;
        public String accountName;
        public long debitPaise;
        public long creditPaise;
        public String memo;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class JournalEntry {
        public String id;
        public String tenantId;
        public String entryNumber;
        public String entryDate;
        public String description;
        public String referenceType;
        public String referenceId;
        public boolean posted = true;
        public long totalDebitPaise;
        public long totalCreditPaise;
        public List<JournalLine> lines = new ArrayList<>();
        public String createdByUserId;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Expense {
        public String id;
        public String tenantId;
        public String category;
        public String description;
        public long amountPaise;
        public String expenseDate;
        public String paymentMode;
        public String referenceNo;
        public String journalEntryId;
        public String createdByUserId;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class SubscriptionPlan {
        public String id;
        public String code;
        public String name;
        public String targetAudience;
        public long monthlyPricePaise;
        public long annualPricePaise;
        public int maxGroups;
        public int maxCustomers;
        public List<String> features = new ArrayList<>();
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class TenantSubscription {
        public String id;
        public String tenantId;
        public String planCode;
        public String billingCycle;
        public String status;
        public String currentPeriodStart;
        public String currentPeriodEnd;
        public long amountPaise;
        public String updatedAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class NotificationItem {
        public String id;
        public String tenantId;
        public String userId;
        public String channel;
        public String title;
        public String message;
        public boolean read;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class ComplianceItem {
        public String id;
        public String tenantId;
        public String code;
        public String title;
        public String authority;
        public String status;
        public String documentRef;
        public String notes;
        public String updatedAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class FundRequest {
        public String id;
        public String tenantId;
        public String groupId;
        public String memberId;
        public String customerId;
        public String userId;
        public int ticketNumber;
        public int targetMonth;
        public long requestedAmountPaise;
        public String reason;
        public String urgency = "NORMAL";
        public String status = "PENDING";
        public String adminRemarks;
        public String reviewedByUserId;
        public String reviewedAt;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class AuditLog {
        public String id;
        public String tenantId;
        public String actorUserId;
        public String actorName;
        public String actorRole;
        public String action;
        public String entityType;
        public String entityId;
        public String details;
        public String createdAt;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class DatabaseState {
        public int schemaVersion = 1;
        public List<User> users = new ArrayList<>();
        public List<RefreshToken> refreshTokens = new ArrayList<>();
        public List<PasswordResetToken> passwordResetTokens = new ArrayList<>();
        public List<Tenant> tenants = new ArrayList<>();
        public List<TenantUser> tenantUsers = new ArrayList<>();
        public List<TenantSettings> tenantSettings = new ArrayList<>();
        public List<CustomerProfile> customerProfiles = new ArrayList<>();
        public List<Nominee> nominees = new ArrayList<>();
        public List<KycDocument> kycDocuments = new ArrayList<>();
        public List<ChitProduct> chitProducts = new ArrayList<>();
        public List<ChitGroup> chitGroups = new ArrayList<>();
        public List<ChitMember> chitMembers = new ArrayList<>();
        public List<InstallmentPeriod> installmentPeriods = new ArrayList<>();
        public List<MemberInstallment> memberInstallments = new ArrayList<>();
        public List<Payment> payments = new ArrayList<>();
        public List<PaymentGatewayTransaction> gatewayTransactions = new ArrayList<>();
        public List<PaymentWebhookEvent> webhookEvents = new ArrayList<>();
        public List<Receipt> receipts = new ArrayList<>();
        public List<MonthlyDraw> monthlyDraws = new ArrayList<>();
        public List<Payout> payouts = new ArrayList<>();
        public List<Account> accounts = new ArrayList<>();
        public List<JournalEntry> journalEntries = new ArrayList<>();
        public List<Expense> expenses = new ArrayList<>();
        public List<SubscriptionPlan> subscriptionPlans = new ArrayList<>();
        public List<TenantSubscription> subscriptions = new ArrayList<>();
        public List<NotificationItem> notifications = new ArrayList<>();
        public List<ComplianceItem> complianceItems = new ArrayList<>();
        public List<FundRequest> fundRequests = new ArrayList<>();
        public List<AuditLog> auditLogs = new ArrayList<>();
    }
}
