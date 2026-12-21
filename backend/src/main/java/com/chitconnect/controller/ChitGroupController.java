package com.chitconnect.controller;

import static com.chitconnect.controller.ApiSupport.*;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.CryptoService;
import com.chitconnect.security.TenantContext;
import com.chitconnect.service.StateStoreService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class ChitGroupController {
    private final StateStoreService store;
    private final CryptoService crypto;

    public ChitGroupController(StateStoreService store, CryptoService crypto) {
        this.store = store;
        this.crypto = crypto;
    }

    @GetMapping("/chit-products")
    public ResponseEntity<?> listProducts() {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        return ok(store.getDb().chitProducts.stream().filter(p -> tid.equals(p.tenantId)).toList());
    }

    @PostMapping("/chit-products")
    public ResponseEntity<?> createProduct(@RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String name = str(body, "name");
        if (name.length() < 3) return error(400, "Invalid product name.");
        ChitProduct p = new ChitProduct();
        p.id = crypto.generateId("prod");
        p.tenantId = TenantContext.get().activeTenantId();
        p.name = name;
        p.chitValuePaise = toPaise(num(body, "chitValueRupees", 100000));
        p.memberCount = (int) num(body, "memberCount", 20);
        p.durationMonths = (int) num(body, "durationMonths", 20);
        p.monthlyInstallmentPaise = toPaise(num(body, "monthlyInstallmentRupees", 5000));
        p.commissionPct = num(body, "commissionPct", 5);
        p.lateFeePaise = toPaise(num(body, "lateFeeRupees", 150));
        p.description = str(body, "description");
        p.active = true;
        DatabaseState db = store.getDb();
        db.chitProducts.add(0, p);
        store.saveDb(db);
        return created(p);
    }

    @PatchMapping("/chit-products/{id}")
    public ResponseEntity<?> updateProduct(@PathVariable String id, @RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        DatabaseState db = store.getDb();
        ChitProduct p = db.chitProducts.stream().filter(x -> id.equals(x.id) && tid.equals(x.tenantId)).findFirst().orElse(null);
        if (p == null) return error(404, "Chit product not found.");
        if (body.containsKey("active")) p.active = boolVal(body, "active", p.active);
        if (body.containsKey("name")) p.name = str(body, "name");
        if (body.containsKey("description")) p.description = str(body, "description");
        store.saveDb(db);
        return ok(p);
    }

    @GetMapping("/chit-groups")
    public ResponseEntity<?> listGroups() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        List<Map<String, Object>> out = db.chitGroups.stream()
            .filter(g -> tid.equals(g.tenantId))
            .map(g -> {
                List<ChitMember> mems = db.chitMembers.stream().filter(m -> g.id.equals(m.groupId) && "ACTIVE".equals(m.status)).toList();
                boolean isEnrolled = mems.stream().anyMatch(m -> ctx.userId().equals(m.userId));
                long collected = db.payments.stream().filter(p -> g.id.equals(p.groupId) && "VERIFIED".equals(p.status)).mapToLong(p -> p.amountPaise).sum();
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", g.id);
                m.put("tenantId", g.tenantId);
                m.put("groupCode", g.groupCode);
                m.put("name", g.name);
                m.put("psoNumber", g.psoNumber);
                m.put("chitValuePaise", g.chitValuePaise);
                m.put("memberCount", g.memberCount);
                m.put("durationMonths", g.durationMonths);
                m.put("monthlyInstallmentPaise", g.monthlyInstallmentPaise);
                m.put("commissionPct", g.commissionPct);
                m.put("lateFeePaise", g.lateFeePaise);
                m.put("dividendEnabled", g.dividendEnabled);
                m.put("drawMethod", g.drawMethod);
                m.put("startDate", g.startDate);
                m.put("monthlyDueDay", g.monthlyDueDay);
                m.put("currentMonth", g.currentMonth);
                m.put("status", g.status);
                m.put("enrolledCount", mems.size());
                m.put("collectedPaise", collected);
                m.put("isEnrolled", isEnrolled);
                return m;
            })
            .toList();
        return ok(out);
    }

    @PostMapping("/chit-groups")
    public ResponseEntity<?> createGroup(@RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String name = str(body, "name");
        String groupCode = str(body, "groupCode").toUpperCase();
        String startDate = str(body, "startDate");
        if (name.length() < 3 || groupCode.length() < 3 || !startDate.matches("^\\d{4}-\\d{2}-\\d{2}$")) {
            return error(400, "Invalid chit group details.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();

        TenantSubscription sub = db.subscriptions.stream().filter(s -> tid.equals(s.tenantId)).findFirst().orElse(null);
        SubscriptionPlan plan = sub != null ? db.subscriptionPlans.stream().filter(p -> sub.planCode.equals(p.code)).findFirst().orElse(null) : null;
        long activeGrps = db.chitGroups.stream().filter(g -> tid.equals(g.tenantId) && !"CLOSED".equals(g.status)).count();
        if (plan != null && activeGrps >= plan.maxGroups) {
            return error(403, "Group quota reached (" + activeGrps + "/" + plan.maxGroups + ") for " + plan.name + " plan.");
        }

        ChitGroup g = new ChitGroup();
        g.id = crypto.generateId("grp");
        g.tenantId = tid;
        g.groupCode = groupCode;
        g.name = name;
        g.psoNumber = str(body, "psoNumber").isEmpty() ? "PENDING-PSO" : str(body, "psoNumber");
        g.commencementCertNo = "PENDING-CC";
        g.chitValuePaise = toPaise(num(body, "chitValueRupees", 100000));
        g.memberCount = (int) num(body, "memberCount", 20);
        g.durationMonths = (int) num(body, "durationMonths", 20);
        g.monthlyInstallmentPaise = toPaise(num(body, "monthlyInstallmentRupees", 5000));
        g.commissionPct = num(body, "commissionPct", 5);
        g.lateFeePaise = toPaise(num(body, "lateFeeRupees", 150));
        g.dividendEnabled = boolVal(body, "dividendEnabled", false);
        g.startDate = startDate;
        g.monthlyDueDay = (int) num(body, "monthlyDueDay", 5);
        g.currentMonth = 1;
        g.status = "ACTIVE";
        g.agreementTerms = str(body, "agreementTerms").isEmpty()
            ? "Fixed-sequence monthly chit group governed by Chit Funds Act, 1982."
            : str(body, "agreementTerms");
        g.createdAt = Instant.now().toString();
        db.chitGroups.add(0, g);
        store.generateGroupSchedule(db, g, List.of());
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "GROUP_CREATED", "CHIT_GROUP", g.id, "Created group " + g.groupCode);
        store.saveDb(db);
        return created(g);
    }

    @PatchMapping("/chit-groups/{id}")
    public ResponseEntity<?> updateGroup(@PathVariable String id, @RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        ChitGroup g = db.chitGroups.stream().filter(x -> id.equals(x.id) && tid.equals(x.tenantId)).findFirst().orElse(null);
        if (g == null) return error(404, "Chit group not found.");
        if (body.containsKey("name")) g.name = str(body, "name");
        if (body.containsKey("psoNumber")) g.psoNumber = str(body, "psoNumber");
        if (body.containsKey("status")) g.status = str(body, "status");
        if (body.containsKey("drawMethod")) g.drawMethod = str(body, "drawMethod");
        if (body.containsKey("dividendEnabled")) g.dividendEnabled = boolVal(body, "dividendEnabled", g.dividendEnabled);
        if (body.containsKey("lateFeeRupees")) g.lateFeePaise = toPaise(num(body, "lateFeeRupees", 0));
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "GROUP_UPDATED", "CHIT_GROUP", g.id, "Updated " + g.groupCode);
        store.saveDb(db);
        return ok(g);
    }

    @PostMapping("/chit-groups/{id}/enroll")
    public ResponseEntity<?> enrollMember(@PathVariable String id, @RequestBody(required = false) Map<String, Object> body) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        ChitGroup g = db.chitGroups.stream().filter(x -> id.equals(x.id) && tid.equals(x.tenantId)).findFirst().orElse(null);
        if (g == null) return error(404, "Chit group not found.");
        List<ChitMember> existing = db.chitMembers.stream().filter(m -> g.id.equals(m.groupId) && "ACTIVE".equals(m.status)).toList();
        if (existing.size() >= g.memberCount) return error(409, "Chit group is already at full capacity.");

        String customerId = "CUSTOMER".equals(ctx.role())
            ? db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId) && ctx.userId().equals(c.userId)).map(c -> c.id).findFirst().orElse("")
            : (body != null ? str(body, "customerId") : "");
        CustomerProfile cust = db.customerProfiles.stream().filter(c -> customerId.equals(c.id) && tid.equals(c.tenantId)).findFirst().orElse(null);
        if (cust == null) return error(404, "Customer not found in this organization.");
        if (existing.stream().anyMatch(m -> cust.id.equals(m.customerId))) {
            return error(409, "Customer is already enrolled in this chit group.");
        }
        Set<Integer> used = new HashSet<>();
        existing.forEach(m -> used.add(m.ticketNumber));
        int ticket = 1;
        while (used.contains(ticket)) ticket++;

        ChitMember mem = new ChitMember();
        mem.id = crypto.generateId("mem");
        mem.tenantId = tid;
        mem.groupId = g.id;
        mem.customerId = cust.id;
        mem.userId = cust.userId;
        mem.ticketNumber = ticket;
        mem.status = "ACTIVE";
        mem.agreementAccepted = true;
        mem.joinedAt = Instant.now().toString();
        db.chitMembers.add(mem);
        store.generateGroupSchedule(db, g, List.of(mem));
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), ctx.role(), "MEMBER_ENROLLED", "CHIT_GROUP", g.id, "Enrolled " + cust.fullName + " #" + ticket);
        store.saveDb(db);
        return created(mem);
    }

    @GetMapping("/installments")
    public ResponseEntity<?> listInstallments(
        @RequestParam(required = false) String status,
        @RequestParam(required = false) String groupId
    ) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        List<Map<String, Object>> out = db.memberInstallments.stream()
            .filter(i -> tid.equals(i.tenantId))
            .filter(i -> !"CUSTOMER".equals(ctx.role()) || ctx.userId().equals(i.userId))
            .filter(i -> status == null || status.isEmpty() || status.equals(i.status))
            .filter(i -> groupId == null || groupId.isEmpty() || groupId.equals(i.groupId))
            .sorted(Comparator.comparing(i -> i.dueDate))
            .map(i -> {
                ChitGroup grp = db.chitGroups.stream().filter(g -> i.groupId.equals(g.id)).findFirst().orElse(null);
                CustomerProfile cp = db.customerProfiles.stream().filter(c -> i.customerId.equals(c.id)).findFirst().orElse(null);
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", i.id);
                m.put("groupId", i.groupId);
                m.put("groupCode", grp != null ? grp.groupCode : "");
                m.put("groupName", grp != null ? grp.name : "");
                m.put("customerName", cp != null ? cp.fullName : "Member");
                m.put("ticketNumber", i.ticketNumber);
                m.put("monthNumber", i.monthNumber);
                m.put("dueDate", i.dueDate);
                m.put("baseAmountPaise", i.baseAmountPaise);
                m.put("dividendPaise", i.dividendPaise);
                m.put("lateFeePaise", i.lateFeePaise);
                m.put("netDuePaise", i.netDuePaise);
                m.put("paidPaise", i.paidPaise);
                m.put("status", i.status);
                return m;
            })
            .toList();
        return ok(out);
    }

    @PostMapping("/installments/assess-overdue")
    public ResponseEntity<?> assessOverdue() {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        String todayIso = LocalDate.now().toString();
        TenantSettings settings = db.tenantSettings.stream().filter(s -> tid.equals(s.tenantId)).findFirst().orElse(null);
        int graceDays = settings != null ? settings.graceDays : 3;
        int updated = 0;
        long totalFees = 0;
        for (MemberInstallment inst : db.memberInstallments) {
            if (!tid.equals(inst.tenantId) || "PAID".equals(inst.status) || "UPCOMING".equals(inst.status)) continue;
            LocalDate cutoff = LocalDate.parse(inst.dueDate).plusDays(graceDays);
            if (LocalDate.now().isAfter(cutoff) && inst.dueDate.compareTo(todayIso) < 0) {
                ChitGroup grp = db.chitGroups.stream().filter(g -> inst.groupId.equals(g.id)).findFirst().orElse(null);
                long fee = grp != null ? grp.lateFeePaise : (settings != null ? settings.defaultLateFeePaise : 0);
                boolean changed = false;
                if (!"OVERDUE".equals(inst.status)) {
                    inst.status = "OVERDUE";
                    changed = true;
                }
                if (inst.lateFeePaise == 0 && fee > 0) {
                    inst.lateFeePaise = fee;
                    inst.netDuePaise = inst.baseAmountPaise - inst.dividendPaise + inst.lateFeePaise;
                    totalFees += fee;
                    changed = true;
                }
                if (changed) updated++;
            }
        }
        if (updated > 0) {
            store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "OVERDUE_ASSESSED", "INSTALLMENT", tid, "Marked " + updated + " overdue installments");
            store.saveDb(db);
        }
        return ok(Map.of("updatedCount", updated, "totalLateFeesPaise", totalFees));
    }
}
