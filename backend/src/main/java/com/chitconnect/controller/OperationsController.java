package com.chitconnect.controller;

import static com.chitconnect.controller.ApiSupport.*;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.CryptoService;
import com.chitconnect.security.TenantContext;
import com.chitconnect.service.AccountingService;
import com.chitconnect.service.NotificationDeliveryService;
import com.chitconnect.service.StateStoreService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class OperationsController {
    private final StateStoreService store;
    private final CryptoService crypto;
    private final AccountingService accounting;
    private final NotificationDeliveryService notifier;

    public OperationsController(StateStoreService store, CryptoService crypto, AccountingService accounting, NotificationDeliveryService notifier) {
        this.store = store;
        this.crypto = crypto;
        this.accounting = accounting;
        this.notifier = notifier;
    }

    @GetMapping("/draws")
    public ResponseEntity<?> listDraws() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        Set<String> myGroupIds = new HashSet<>();
        if ("CUSTOMER".equals(ctx.role())) {
            db.chitMembers.stream().filter(m -> tid.equals(m.tenantId) && ctx.userId().equals(m.userId)).forEach(m -> myGroupIds.add(m.groupId));
        }
        List<Map<String, Object>> out = db.monthlyDraws.stream()
            .filter(d -> tid.equals(d.tenantId))
            .filter(d -> !"CUSTOMER".equals(ctx.role()) || myGroupIds.contains(d.groupId))
            .map(d -> {
                ChitGroup grp = db.chitGroups.stream().filter(g -> d.groupId.equals(g.id)).findFirst().orElse(null);
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", d.id);
                m.put("groupId", d.groupId);
                m.put("groupCode", grp != null ? grp.groupCode : "");
                m.put("groupName", grp != null ? grp.name : "");
                m.put("monthNumber", d.monthNumber);
                m.put("drawDate", d.drawDate);
                m.put("method", d.method);
                m.put("status", d.status);
                m.put("winnerCustomerName", d.winnerCustomerName);
                m.put("winnerTicketNumber", d.winnerTicketNumber);
                m.put("grossPotPaise", d.grossPotPaise);
                m.put("commissionPaise", d.commissionPaise);
                m.put("discountPaise", d.discountPaise);
                m.put("netPayoutPaise", d.netPayoutPaise);
                m.put("notes", d.notes);
                return m;
            })
            .toList();
        return ok(out);
    }

    @PostMapping("/draws/run")
    public ResponseEntity<?> runDraw(@RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String groupId = str(body, "groupId");
        int monthNumber = (int) num(body, "monthNumber", 1);
        String drawDate = str(body, "drawDate");
        if (groupId.isEmpty() || monthNumber < 1 || !drawDate.matches("^\\d{4}-\\d{2}-\\d{2}$")) {
            return error(400, "Invalid draw request.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        ChitGroup grp = db.chitGroups.stream().filter(g -> groupId.equals(g.id) && tid.equals(g.tenantId)).findFirst().orElse(null);
        if (grp == null) return error(404, "Chit group not found.");
        if (db.monthlyDraws.stream().anyMatch(d -> grp.id.equals(d.groupId) && d.monthNumber == monthNumber)) {
            return error(409, "Draw already recorded for Month " + monthNumber + ".");
        }
        List<ChitMember> eligible = db.chitMembers.stream()
            .filter(m -> grp.id.equals(m.groupId) && "ACTIVE".equals(m.status) && !m.hasWon)
            .sorted(Comparator.comparingInt(m -> m.ticketNumber))
            .toList();
        if (eligible.isEmpty()) return error(409, "No eligible members remaining for this draw.");
        String winnerMemberId = str(body, "winnerMemberId");
        ChitMember winner = winnerMemberId.isEmpty()
            ? eligible.get(0)
            : eligible.stream().filter(m -> winnerMemberId.equals(m.id)).findFirst().orElse(null);
        if (winner == null) return error(404, "Selected winner is not eligible.");

        CustomerProfile cust = db.customerProfiles.stream().filter(c -> winner.customerId.equals(c.id)).findFirst().orElseThrow();
        String method = str(body, "method").isEmpty() ? grp.drawMethod : str(body, "method");
        long commission = Math.round((grp.chitValuePaise * grp.commissionPct) / 100.0);
        long discount = toPaise(num(body, "discountRupees", 0));
        if (discount > Math.round(grp.chitValuePaise * 0.4)) {
            return error(400, "Auction discount cannot exceed 40% of chit value.");
        }
        long netPayout = grp.chitValuePaise - commission - discount;

        MonthlyDraw draw = new MonthlyDraw();
        draw.id = crypto.generateId("drw");
        draw.tenantId = tid;
        draw.groupId = grp.id;
        draw.monthNumber = monthNumber;
        draw.drawDate = drawDate;
        draw.method = method;
        draw.status = "APPROVED";
        draw.winnerMemberId = winner.id;
        draw.winnerCustomerId = cust.id;
        draw.winnerCustomerName = cust.fullName;
        draw.winnerTicketNumber = winner.ticketNumber;
        draw.grossPotPaise = grp.chitValuePaise;
        draw.commissionPaise = commission;
        draw.discountPaise = discount;
        draw.netPayoutPaise = netPayout;
        draw.notes = str(body, "notes").isEmpty() ? "Draw approved by organizer." : str(body, "notes");
        draw.approvedByUserId = ctx.userId();
        draw.approvedAt = Instant.now().toString();
        draw.createdAt = draw.approvedAt;
        db.monthlyDraws.add(0, draw);

        winner.hasWon = true;
        winner.wonMonth = monthNumber;
        grp.currentMonth = Math.min(grp.durationMonths, Math.max(grp.currentMonth, monthNumber + 1));

        if (grp.dividendEnabled && discount > 0 && monthNumber < grp.durationMonths) {
            int nextMonth = monthNumber + 1;
            long div = discount / grp.memberCount;
            for (InstallmentPeriod p : db.installmentPeriods) {
                if (grp.id.equals(p.groupId) && p.monthNumber == nextMonth) {
                    p.dividendPerMemberPaise = div;
                    p.netPayablePaise = Math.max(0, p.installmentAmountPaise - div);
                }
            }
            for (MemberInstallment mi : db.memberInstallments) {
                if (grp.id.equals(mi.groupId) && mi.monthNumber == nextMonth && !"PAID".equals(mi.status)) {
                    mi.dividendPaise = div;
                    mi.netDuePaise = Math.max(0, mi.baseAmountPaise - div + mi.lateFeePaise);
                }
            }
        }

        Payout payout = new Payout();
        payout.id = crypto.generateId("pyo");
        payout.tenantId = tid;
        payout.drawId = draw.id;
        payout.groupId = grp.id;
        payout.memberId = winner.id;
        payout.customerId = cust.id;
        payout.userId = winner.userId;
        payout.monthNumber = monthNumber;
        payout.grossAmountPaise = grp.chitValuePaise;
        payout.commissionDeductedPaise = commission;
        payout.netPayoutPaise = netPayout;
        payout.status = "PENDING_APPROVAL";
        payout.createdAt = Instant.now().toString();
        db.payouts.add(0, payout);

        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "DRAW_APPROVED", "DRAW", draw.id, "Month " + monthNumber + " winner: " + cust.fullName);
        store.saveDb(db);
        return created(Map.of("draw", draw, "payout", payout));
    }

    @GetMapping("/payouts")
    public ResponseEntity<?> listPayouts() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        List<Map<String, Object>> out = db.payouts.stream()
            .filter(p -> tid.equals(p.tenantId))
            .filter(p -> !"CUSTOMER".equals(ctx.role()) || ctx.userId().equals(p.userId))
            .map(p -> {
                CustomerProfile cp = db.customerProfiles.stream().filter(c -> p.customerId.equals(c.id)).findFirst().orElse(null);
                ChitGroup grp = db.chitGroups.stream().filter(g -> p.groupId.equals(g.id)).findFirst().orElse(null);
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", p.id);
                m.put("monthNumber", p.monthNumber);
                m.put("grossAmountPaise", p.grossAmountPaise);
                m.put("commissionDeductedPaise", p.commissionDeductedPaise);
                m.put("netPayoutPaise", p.netPayoutPaise);
                m.put("status", p.status);
                m.put("transferReference", p.transferReference);
                m.put("paymentChannel", p.paymentChannel);
                m.put("payoutDate", p.payoutDate);
                m.put("customerName", cp != null ? cp.fullName : "Member");
                m.put("groupCode", grp != null ? grp.groupCode : "");
                m.put("groupName", grp != null ? grp.name : "");
                return m;
            })
            .toList();
        return ok(out);
    }

    @PostMapping("/payouts/{id}/approve")
    public ResponseEntity<?> approvePayout(@PathVariable String id) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        Payout p = db.payouts.stream().filter(x -> id.equals(x.id) && tid.equals(x.tenantId)).findFirst().orElse(null);
        if (p == null) return error(404, "Payout not found.");
        if (!"PENDING_APPROVAL".equals(p.status)) return error(409, "Payout is not awaiting approval.");
        p.status = "APPROVED";
        p.approvedByUserId = ctx.userId();
        p.approvedAt = Instant.now().toString();
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "PAYOUT_APPROVED", "PAYOUT", p.id, "Approved payout");
        store.saveDb(db);
        return ok(p);
    }

    @PostMapping("/payouts/{id}/complete")
    public ResponseEntity<?> completePayout(@PathVariable String id, @RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String ref = str(body, "transferReference");
        String date = str(body, "payoutDate");
        if (ref.length() < 4 || !date.matches("^\\d{4}-\\d{2}-\\d{2}$")) {
            return error(400, "Transfer reference and valid date required.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        Payout p = db.payouts.stream().filter(x -> id.equals(x.id) && tid.equals(x.tenantId)).findFirst().orElse(null);
        if (p == null) return error(404, "Payout not found.");
        if (!"APPROVED".equals(p.status)) return error(409, "Payout must be approved before completing.");

        JournalEntry je = accounting.postJournalEntry(db, tid, date,
            "Chit payout disbursement · Month " + p.monthNumber, "PAYOUT", p.id, ctx.userId(),
            List.of(
                new AccountingService.LineInput("2000", p.grossAmountPaise, 0, "Pool liability release"),
                new AccountingService.LineInput("1010", 0, p.netPayoutPaise, ref),
                new AccountingService.LineInput("4000", 0, p.commissionDeductedPaise, "Foreman commission")
            ));
        p.status = "COMPLETED";
        p.transferReference = ref;
        p.paymentChannel = str(body, "paymentChannel").isEmpty() ? "NEFT" : str(body, "paymentChannel");
        p.payoutDate = date;
        p.completedAt = Instant.now().toString();
        p.journalEntryId = je.id;
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "PAYOUT_COMPLETED", "PAYOUT", p.id, "Disbursed via " + ref);
        store.saveDb(db);
        return ok(Map.of("payout", p, "journalEntry", je));
    }

    @GetMapping("/accounting/overview")
    public ResponseEntity<?> accountingOverview() {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        DatabaseState db = store.getDb();
        return ok(Map.of(
            "trialBalance", accounting.buildTrialBalance(db, tid),
            "journalEntries", db.journalEntries.stream().filter(j -> tid.equals(j.tenantId)).limit(50).toList(),
            "expenses", db.expenses.stream().filter(e -> tid.equals(e.tenantId)).toList()
        ));
    }

    @PostMapping("/expenses")
    public ResponseEntity<?> addExpense(@RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String desc = str(body, "description");
        double amt = num(body, "amountRupees", 0);
        String date = str(body, "expenseDate");
        if (desc.length() < 3 || amt <= 0 || !date.matches("^\\d{4}-\\d{2}-\\d{2}$")) {
            return error(400, "Valid description, amount, and date required.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        long paise = toPaise(amt);
        String cat = str(body, "category").isEmpty() ? "OTHER" : str(body, "category");
        String mode = "CASH".equals(str(body, "paymentMode")) ? "CASH" : "BANK";
        String expAcc = "OFFICE_RENT".equals(cat) || "UTILITIES".equals(cat) ? "5000"
            : ("COMPLIANCE_FEE".equals(cat) || "LEGAL".equals(cat) ? "5010" : "5020");
        String expId = crypto.generateId("exp");
        JournalEntry je = accounting.postJournalEntry(db, tid, date, desc, "EXPENSE", expId, ctx.userId(),
            List.of(
                new AccountingService.LineInput(expAcc, paise, 0, cat),
                new AccountingService.LineInput("CASH".equals(mode) ? "1000" : "1010", 0, paise, mode)
            ));
        Expense exp = new Expense();
        exp.id = expId;
        exp.tenantId = tid;
        exp.category = cat;
        exp.description = desc;
        exp.amountPaise = paise;
        exp.expenseDate = date;
        exp.paymentMode = mode;
        exp.referenceNo = "EXP-" + (System.currentTimeMillis() % 1000000);
        exp.journalEntryId = je.id;
        exp.createdByUserId = ctx.userId();
        exp.createdAt = Instant.now().toString();
        db.expenses.add(0, exp);
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "EXPENSE_RECORDED", "EXPENSE", expId, cat);
        store.saveDb(db);
        return created(Map.of("expense", exp, "journalEntry", je));
    }

    @GetMapping("/reports/export/{type}")
    public ResponseEntity<?> exportReport(@PathVariable String type) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        DatabaseState db = store.getDb();
        if ("collections".equals(type)) {
            List<List<String>> rows = db.payments.stream().filter(p -> tid.equals(p.tenantId))
                .map(p -> List.of(p.paymentDate, p.mode, String.format("%.2f", p.amountPaise / 100.0), p.status, p.referenceNo))
                .toList();
            return csvResponse("chitconnect-collections.csv", List.of("Date", "Mode", "Amount (INR)", "Status", "Reference"), rows);
        }
        if ("dues".equals(type)) {
            List<List<String>> rows = db.memberInstallments.stream().filter(i -> tid.equals(i.tenantId) && !"PAID".equals(i.status))
                .map(i -> List.of(i.dueDate, String.valueOf(i.monthNumber), String.valueOf(i.ticketNumber), String.format("%.2f", (i.netDuePaise - i.paidPaise) / 100.0), i.status))
                .toList();
            return csvResponse("chitconnect-pending-dues.csv", List.of("Due Date", "Month", "Ticket", "Balance (INR)", "Status"), rows);
        }
        if ("ledger".equals(type)) {
            List<List<String>> rows = new ArrayList<>();
            for (JournalEntry j : db.journalEntries) {
                if (!tid.equals(j.tenantId)) continue;
                for (JournalLine l : j.lines) {
                    rows.add(List.of(j.entryNumber, j.entryDate, j.referenceType, l.accountCode, l.accountName, String.format("%.2f", l.debitPaise / 100.0), String.format("%.2f", l.creditPaise / 100.0), j.description));
                }
            }
            return csvResponse("chitconnect-journal-ledger.csv", List.of("Entry No", "Date", "Ref Type", "Account Code", "Account Name", "Debit (INR)", "Credit (INR)", "Description"), rows);
        }
        if ("profit-loss".equals(type) || "balance-sheet".equals(type)) {
            Map<String, Object> tb = accounting.buildTrialBalance(db, tid);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> tbRows = (List<Map<String, Object>>) tb.get("rows");
            boolean isPl = "profit-loss".equals(type);
            List<List<String>> rows = tbRows.stream()
                .filter(r -> {
                    String t = String.valueOf(r.get("type"));
                    return isPl ? ("INCOME".equals(t) || "EXPENSE".equals(t)) : ("ASSET".equals(t) || "LIABILITY".equals(t) || "EQUITY".equals(t));
                })
                .map(r -> {
                    String t = String.valueOf(r.get("type"));
                    long d = ((Number) r.get("debitPaise")).longValue();
                    long c = ((Number) r.get("creditPaise")).longValue();
                    long net = ("INCOME".equals(t) || "LIABILITY".equals(t) || "EQUITY".equals(t)) ? (c - d) : (d - c);
                    return List.of(String.valueOf(r.get("code")), String.valueOf(r.get("name")), t, String.format("%.2f", net / 100.0));
                })
                .toList();
            return csvResponse("chitconnect-" + type + ".csv", List.of("Account Code", "Account Name", "Category", "Net Amount (INR)"), rows);
        }
        return error(404, "Unknown report export type.");
    }

    @GetMapping("/notifications")
    public ResponseEntity<?> listNotifications() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        return ok(store.getDb().notifications.stream().filter(n -> tid.equals(n.tenantId) && ctx.userId().equals(n.userId)).toList());
    }

    @PostMapping("/notifications/{id}/read")
    public ResponseEntity<?> markNotificationRead(@PathVariable String id) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        DatabaseState db = store.getDb();
        NotificationItem item = db.notifications.stream().filter(n -> id.equals(n.id) && ctx.userId().equals(n.userId)).findFirst().orElse(null);
        if (item == null) return error(404, "Notification not found.");
        item.read = true;
        store.saveDb(db);
        return ok(item);
    }

    @PostMapping("/notifications/reminders")
    public ResponseEntity<?> sendReminders() {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        Set<String> users = new HashSet<>();
        String adapter = "DEV_LOGGING_ADAPTER";
        for (MemberInstallment i : db.memberInstallments) {
            if (tid.equals(i.tenantId) && ("OVERDUE".equals(i.status) || "DUE".equals(i.status)) && users.add(i.userId)) {
                User usr = db.users.stream().filter(u -> i.userId.equals(u.id)).findFirst().orElse(null);
                String msg = "Friendly reminder: Installment #" + i.monthNumber + " due.";
                adapter = notifier.dispatchReminder(usr != null ? usr.phone : "", msg);
                NotificationItem n = new NotificationItem();
                n.id = crypto.generateId("ntf");
                n.tenantId = tid;
                n.userId = i.userId;
                n.channel = "SMS_LOG";
                n.title = "Payment Reminder";
                n.message = msg;
                n.createdAt = Instant.now().toString();
                db.notifications.add(0, n);
            }
        }
        store.saveDb(db);
        return ok(Map.of("sentCount", users.size(), "adapter", adapter));
    }

    @GetMapping("/subscriptions")
    public ResponseEntity<?> getSubscriptions() {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        DatabaseState db = store.getDb();
        TenantSubscription current = db.subscriptions.stream().filter(s -> tid.equals(s.tenantId)).findFirst().orElse(null);
        Map<String, Object> usage = Map.of(
            "activeGroups", db.chitGroups.stream().filter(g -> tid.equals(g.tenantId) && !"CLOSED".equals(g.status)).count(),
            "totalCustomers", db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId)).count()
        );
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("plans", db.subscriptionPlans);
        out.put("current", current);
        out.put("usage", usage);
        return ok(out);
    }

    @PostMapping("/subscriptions/change")
    public ResponseEntity<?> changeSubscription(@RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String planCode = str(body, "planCode");
        String cycle = str(body, "billingCycle");
        DatabaseState db = store.getDb();
        SubscriptionPlan plan = db.subscriptionPlans.stream().filter(p -> planCode.equals(p.code)).findFirst().orElse(null);
        if (plan == null) return error(404, "Plan not found.");
        String tid = TenantContext.get().activeTenantId();
        TenantSubscription sub = db.subscriptions.stream().filter(s -> tid.equals(s.tenantId)).findFirst().orElse(null);
        long amt = "ANNUAL".equals(cycle) ? plan.annualPricePaise : plan.monthlyPricePaise;
        if (sub == null) {
            sub = new TenantSubscription();
            sub.id = crypto.generateId("sub");
            sub.tenantId = tid;
            db.subscriptions.add(sub);
        }
        sub.planCode = plan.code;
        sub.billingCycle = cycle;
        sub.status = "ACTIVE";
        sub.amountPaise = amt;
        sub.currentPeriodStart = LocalDate.now().toString();
        sub.currentPeriodEnd = LocalDate.now().plusDays("ANNUAL".equals(cycle) ? 365 : 30).toString();
        sub.updatedAt = Instant.now().toString();
        store.saveDb(db);
        return ok(sub);
    }

    @GetMapping("/compliance")
    public ResponseEntity<?> listCompliance() {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        return ok(store.getDb().complianceItems.stream().filter(c -> tid.equals(c.tenantId)).toList());
    }

    @PatchMapping("/compliance/{id}")
    public ResponseEntity<?> updateCompliance(@PathVariable String id, @RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        DatabaseState db = store.getDb();
        ComplianceItem item = db.complianceItems.stream().filter(c -> id.equals(c.id) && tid.equals(c.tenantId)).findFirst().orElse(null);
        if (item == null) return error(404, "Compliance item not found.");
        if (body.containsKey("status")) item.status = str(body, "status");
        if (body.containsKey("documentRef")) item.documentRef = str(body, "documentRef");
        if (body.containsKey("notes")) item.notes = str(body, "notes");
        item.updatedAt = Instant.now().toString();
        store.saveDb(db);
        return ok(item);
    }

    @GetMapping("/audit-logs")
    public ResponseEntity<?> listAuditLogs(@RequestParam(required = false) String action) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        String filter = action != null ? action.toLowerCase() : "";
        return ok(store.getDb().auditLogs.stream()
            .filter(a -> tid.equals(a.tenantId))
            .filter(a -> filter.isEmpty() || a.action.toLowerCase().contains(filter) || a.details.toLowerCase().contains(filter))
            .limit(200)
            .toList());
    }

    @GetMapping("/fund-requests")
    public ResponseEntity<?> listFundRequests() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        List<Map<String, Object>> out = db.fundRequests.stream()
            .filter(r -> tid.equals(r.tenantId))
            .filter(r -> !"CUSTOMER".equals(ctx.role()) || ctx.userId().equals(r.userId))
            .map(r -> {
                CustomerProfile cust = db.customerProfiles.stream().filter(c -> r.customerId.equals(c.id)).findFirst().orElse(null);
                ChitGroup grp = db.chitGroups.stream().filter(g -> r.groupId.equals(g.id)).findFirst().orElse(null);
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", r.id);
                m.put("groupId", r.groupId);
                m.put("ticketNumber", r.ticketNumber);
                m.put("targetMonth", r.targetMonth);
                m.put("requestedAmountPaise", r.requestedAmountPaise);
                m.put("reason", r.reason);
                m.put("urgency", r.urgency);
                m.put("status", r.status);
                m.put("adminRemarks", r.adminRemarks);
                m.put("customerName", cust != null ? cust.fullName : "Customer");
                m.put("customerCode", cust != null ? cust.customerCode : "");
                m.put("customerPhone", cust != null ? cust.phone : "");
                m.put("groupCode", grp != null ? grp.groupCode : "");
                m.put("groupName", grp != null ? grp.name : "");
                return m;
            })
            .toList();
        return ok(out);
    }

    @PostMapping("/fund-requests")
    public ResponseEntity<?> createFundRequest(@RequestBody Map<String, Object> body) {
        if (isAdmin()) return error(403, "Forbidden: CUSTOMER role required.");
        String groupId = str(body, "groupId");
        String reason = str(body, "reason");
        if (groupId.isEmpty() || reason.length() < 3) return error(400, "Valid groupId and reason required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        ChitGroup grp = db.chitGroups.stream().filter(g -> groupId.equals(g.id) && tid.equals(g.tenantId)).findFirst().orElse(null);
        if (grp == null) return error(404, "Chit group not found.");
        ChitMember mem = db.chitMembers.stream().filter(m -> grp.id.equals(m.groupId) && tid.equals(m.tenantId) && ctx.userId().equals(m.userId) && "ACTIVE".equals(m.status)).findFirst().orElse(null);
        if (mem == null) return error(403, "You are not an active member of this chit group.");
        if (mem.hasWon) return error(409, "This ticket has already received a chit payout.");

        int targetMonth = (int) num(body, "targetMonth", Math.min(grp.durationMonths, grp.currentMonth + 1));
        if (db.fundRequests.stream().anyMatch(r -> mem.id.equals(r.memberId) && r.targetMonth == targetMonth && "PENDING".equals(r.status))) {
            return error(409, "You already have a pending fund request for Month " + targetMonth + ".");
        }
        long reqPaise = body.containsKey("requestedAmountRupees") ? toPaise(num(body, "requestedAmountRupees", 0)) : grp.chitValuePaise;
        CustomerProfile cust = db.customerProfiles.stream().filter(c -> mem.customerId.equals(c.id)).findFirst().orElseThrow();

        FundRequest fr = new FundRequest();
        fr.id = crypto.generateId("freq");
        fr.tenantId = tid;
        fr.groupId = grp.id;
        fr.memberId = mem.id;
        fr.customerId = cust.id;
        fr.userId = ctx.userId();
        fr.ticketNumber = mem.ticketNumber;
        fr.targetMonth = targetMonth;
        fr.requestedAmountPaise = reqPaise;
        fr.reason = reason;
        fr.urgency = "URGENT".equals(str(body, "urgency")) ? "URGENT" : "NORMAL";
        fr.status = "PENDING";
        fr.createdAt = Instant.now().toString();
        db.fundRequests.add(0, fr);

        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "CUSTOMER", "FUND_REQUEST_CREATED", "FUND_REQUEST", fr.id, cust.fullName + " requested funds");
        store.saveDb(db);
        return created(fr);
    }

    @PatchMapping("/fund-requests/{id}/review")
    public ResponseEntity<?> reviewFundRequest(@PathVariable String id, @RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String status = str(body, "status");
        if (!List.of("APPROVED", "REJECTED", "FULFILLED").contains(status)) {
            return error(400, "Valid review status required.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        FundRequest fr = db.fundRequests.stream().filter(r -> id.equals(r.id) && tid.equals(r.tenantId)).findFirst().orElse(null);
        if (fr == null) return error(404, "Fund request not found.");
        fr.status = status;
        if (body.containsKey("adminRemarks")) fr.adminRemarks = str(body, "adminRemarks");
        fr.reviewedByUserId = ctx.userId();
        fr.reviewedAt = Instant.now().toString();
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "FUND_REQUEST_REVIEWED", "FUND_REQUEST", fr.id, "Marked " + status);
        store.saveDb(db);
        return ok(fr);
    }
}
