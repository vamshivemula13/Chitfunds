package com.chitconnect.controller;

import static com.chitconnect.controller.ApiSupport.*;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.CryptoService;
import com.chitconnect.security.TenantContext;
import com.chitconnect.service.StateStoreService;
import java.time.Instant;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class OrganizationController {
    private final StateStoreService store;
    private final CryptoService crypto;

    public OrganizationController(StateStoreService store, CryptoService crypto) {
        this.store = store;
        this.crypto = crypto;
    }

    @GetMapping("/organizations")
    public ResponseEntity<?> listOrgs() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        return ok(getAccessibleTenants(store.getDb(), ctx.userId()));
    }

    @PostMapping("/organizations/switch")
    public ResponseEntity<?> switchOrg(@RequestBody Map<String, Object> body) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String targetId = str(body, "tenantId");
        if (!ctx.accessibleTenantIds().contains(targetId)) {
            return error(403, "Forbidden: No membership in target organization.");
        }
        DatabaseState db = store.getDb();
        User user = db.users.stream().filter(u -> ctx.userId().equals(u.id)).findFirst().orElseThrow();
        String accessToken = crypto.signAccessToken(user.id, user.email, user.role, targetId);
        Tenant org = db.tenants.stream().filter(t -> targetId.equals(t.id)).findFirst().orElse(null);
        return ok(Map.of("accessToken", accessToken, "activeTenantId", targetId, "organization", org));
    }

    @GetMapping("/organizations/current")
    public ResponseEntity<?> currentOrg() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        DatabaseState db = store.getDb();
        String tid = ctx.activeTenantId();
        Tenant org = db.tenants.stream().filter(t -> tid.equals(t.id)).findFirst().orElse(null);
        TenantSettings settings = db.tenantSettings.stream().filter(s -> tid.equals(s.tenantId)).findFirst().orElse(null);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("organization", org);
        data.put("settings", settings);
        return ok(data);
    }

    @PutMapping("/organizations/current")
    public ResponseEntity<?> updateCurrentOrg(@RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        DatabaseState db = store.getDb();
        String tid = ctx.activeTenantId();
        Tenant org = db.tenants.stream().filter(t -> tid.equals(t.id)).findFirst().orElse(null);
        if (org == null) return error(404, "Organization not found.");

        if (body.containsKey("name")) org.name = str(body, "name");
        if (body.containsKey("legalName")) org.legalName = str(body, "legalName");
        if (body.containsKey("foremanName")) org.foremanName = str(body, "foremanName");
        if (body.containsKey("foremanRegistrationNo")) org.foremanRegistrationNo = str(body, "foremanRegistrationNo");
        if (body.containsKey("gstin")) org.gstin = str(body, "gstin");
        if (body.containsKey("phone")) org.phone = str(body, "phone");
        if (body.containsKey("email")) org.email = str(body, "email");
        if (body.containsKey("address")) org.address = str(body, "address");
        if (body.containsKey("city")) org.city = str(body, "city");
        if (body.containsKey("district")) org.district = str(body, "district");
        if (body.containsKey("pincode")) org.pincode = str(body, "pincode");
        if (body.containsKey("bankName")) org.bankName = str(body, "bankName");
        if (body.containsKey("ifscCode")) org.ifscCode = str(body, "ifscCode");
        org.updatedAt = Instant.now().toString();

        TenantSettings settings = db.tenantSettings.stream().filter(s -> tid.equals(s.tenantId)).findFirst().orElse(null);
        if (settings != null) {
            if (body.containsKey("receiptPrefix")) settings.receiptPrefix = str(body, "receiptPrefix").toUpperCase();
            if (body.containsKey("defaultCommissionPct")) settings.defaultCommissionPct = num(body, "defaultCommissionPct", settings.defaultCommissionPct);
            settings.updatedAt = Instant.now().toString();
        }
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "ORG_UPDATED", "TENANT", tid, "Updated organization settings");
        store.saveDb(db);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("organization", org);
        data.put("settings", settings);
        return ok(data);
    }

    @GetMapping("/dashboard/admin")
    public ResponseEntity<?> adminDashboard() {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        DatabaseState db = store.getDb();
        String tid = ctx.activeTenantId();

        List<ChitGroup> groups = db.chitGroups.stream().filter(g -> tid.equals(g.tenantId)).toList();
        List<CustomerProfile> customers = db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId)).toList();
        List<MemberInstallment> insts = db.memberInstallments.stream().filter(i -> tid.equals(i.tenantId)).toList();
        List<Payment> pays = db.payments.stream().filter(p -> tid.equals(p.tenantId) && "VERIFIED".equals(p.status)).toList();
        List<Payout> payouts = db.payouts.stream().filter(p -> tid.equals(p.tenantId)).toList();

        long totalCollected = pays.stream().mapToLong(p -> p.amountPaise).sum();
        long pendingDues = insts.stream().filter(i -> !"PAID".equals(i.status)).mapToLong(i -> i.netDuePaise - i.paidPaise).sum();
        long overdueCount = insts.stream().filter(i -> "OVERDUE".equals(i.status)).count();
        long pendingKyc = db.kycDocuments.stream().filter(k -> tid.equals(k.tenantId) && "PENDING".equals(k.status)).count();
        long pendingPayouts = payouts.stream().filter(p -> !"COMPLETED".equals(p.status)).count();

        Map<String, long[]> monthAgg = new TreeMap<>();
        for (Payment p : pays) {
            String ym = p.paymentDate != null && p.paymentDate.length() >= 7 ? p.paymentDate.substring(0, 7) : "2026-12";
            long[] arr = monthAgg.computeIfAbsent(ym, k -> new long[2]);
            if ("CASH".equals(p.mode)) arr[0] += p.amountPaise / 100;
            else arr[1] += p.amountPaise / 100;
        }
        List<Map<String, Object>> monthlySeries = new ArrayList<>();
        for (var e : monthAgg.entrySet()) {
            monthlySeries.add(Map.of("month", e.getKey(), "cash", e.getValue()[0], "online", e.getValue()[1]));
        }

        List<Map<String, Object>> groupSeries = groups.stream().map(g -> {
            long col = pays.stream().filter(p -> g.id.equals(p.groupId)).mapToLong(p -> p.amountPaise).sum();
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("groupCode", g.groupCode);
            m.put("chitValueRupees", g.chitValuePaise / 100);
            m.put("collectedRupees", col / 100);
            return m;
        }).toList();

        List<Map<String, Object>> recentPayments = pays.stream().limit(6).map(p -> {
            String custName = customers.stream().filter(c -> p.customerId.equals(c.id)).map(c -> c.fullName).findFirst().orElse("Member");
            String grpCode = groups.stream().filter(g -> p.groupId.equals(g.id)).map(g -> g.groupCode).findFirst().orElse("");
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", p.id);
            m.put("amountPaise", p.amountPaise);
            m.put("mode", p.mode);
            m.put("paymentDate", p.paymentDate);
            m.put("customerName", custName);
            m.put("groupCode", grpCode);
            return m;
        }).toList();

        Map<String, Object> kpis = new LinkedHashMap<>();
        kpis.put("activeGroupsCount", groups.stream().filter(g -> "ACTIVE".equals(g.status)).count());
        kpis.put("totalCustomersCount", customers.size());
        kpis.put("totalCollectedPaise", totalCollected);
        kpis.put("pendingDuesPaise", pendingDues);
        kpis.put("overdueCount", overdueCount);
        kpis.put("pendingKycCount", pendingKyc);
        kpis.put("pendingPayoutsCount", pendingPayouts);

        return ok(Map.of(
            "kpis", kpis,
            "monthlySeries", monthlySeries,
            "groupSeries", groupSeries,
            "recentPayments", recentPayments
        ));
    }

    @GetMapping("/dashboard/customer")
    public ResponseEntity<?> customerDashboard() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        DatabaseState db = store.getDb();
        String tid = ctx.activeTenantId();
        CustomerProfile profile = db.customerProfiles.stream()
            .filter(c -> tid.equals(c.tenantId) && ctx.userId().equals(c.userId))
            .findFirst()
            .orElse(null);

        List<ChitMember> enrollments = db.chitMembers.stream()
            .filter(m -> tid.equals(m.tenantId) && ctx.userId().equals(m.userId) && "ACTIVE".equals(m.status))
            .toList();
        List<MemberInstallment> myInsts = db.memberInstallments.stream()
            .filter(i -> tid.equals(i.tenantId) && ctx.userId().equals(i.userId))
            .toList();
        List<Payment> myPays = db.payments.stream()
            .filter(p -> tid.equals(p.tenantId) && ctx.userId().equals(p.userId) && "VERIFIED".equals(p.status))
            .toList();

        long totalPaid = myPays.stream().mapToLong(p -> p.amountPaise).sum();
        long outstanding = myInsts.stream().filter(i -> !"PAID".equals(i.status)).mapToLong(i -> i.netDuePaise - i.paidPaise).sum();
        long wins = enrollments.stream().filter(m -> m.hasWon).count();
        long unread = db.notifications.stream().filter(n -> tid.equals(n.tenantId) && ctx.userId().equals(n.userId) && !n.read).count();

        Map<String, Object> kpis = new LinkedHashMap<>();
        kpis.put("enrolledGroupsCount", enrollments.size());
        kpis.put("totalPaidPaise", totalPaid);
        kpis.put("outstandingPaise", outstanding);
        kpis.put("winsCount", wins);
        kpis.put("unreadNotifications", unread);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("profile", profile);
        out.put("nominees", profile != null ? db.nominees.stream().filter(n -> profile.id.equals(n.customerId)).toList() : List.of());
        out.put("kpis", kpis);
        out.put("pendingInstallments", myInsts.stream().filter(i -> !"PAID".equals(i.status)).limit(10).toList());
        return ok(out);
    }
}
