package com.chitconnect.service;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.CryptoService;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import jakarta.annotation.PostConstruct;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class StateStoreService {
    private final ObjectMapper mapper = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);
    private final CryptoService crypto;
    private final Path dbFile;
    private final String supabaseUrl;
    private final String supabaseKey;
    private final HttpClient http = HttpClient.newHttpClient();
    private final ExecutorService supabaseWriter = Executors.newSingleThreadExecutor();

    private DatabaseState cachedDb;
    private boolean testMode = false;

    public StateStoreService(
        CryptoService crypto,
        @Value("${chitconnect.data-dir:../database}") String dataDir,
        @Value("${chitconnect.supabase.url:}") String supabaseUrl,
        @Value("${chitconnect.supabase.key:}") String supabaseKey
    ) {
        this.crypto = crypto;
        this.dbFile = Paths.get(dataDir).toAbsolutePath().normalize().resolve("chitconnect-db.json");
        this.supabaseUrl = supabaseUrl != null ? supabaseUrl.trim() : "";
        this.supabaseKey = supabaseKey != null ? supabaseKey.trim() : "";
    }

    @PostConstruct
    public synchronized void init() {
        if (isSupabaseConfigured()) {
            try {
                DatabaseState remote = loadFromSupabase();
                if (remote != null) {
                    this.cachedDb = remote;
                    return;
                }
            } catch (Exception e) {
                System.err.println("[ChitConnect Java] Supabase load fallback to local JSON: " + e.getMessage());
            }
        }
        getDb();
    }

    public boolean isSupabaseConfigured() {
        return !supabaseUrl.isEmpty() && !supabaseKey.isEmpty();
    }

    public synchronized DatabaseState getDb() {
        if (cachedDb != null) return cachedDb;
        try {
            if (Files.exists(dbFile)) {
                cachedDb = mapper.readValue(dbFile.toFile(), DatabaseState.class);
                return cachedDb;
            }
        } catch (Exception ignored) {
        }
        cachedDb = buildEmptyState();
        saveDb(cachedDb);
        return cachedDb;
    }

    public synchronized void saveDb(DatabaseState db) {
        this.cachedDb = db;
        if (testMode) return;
        if (isSupabaseConfigured()) {
            try {
                String json = mapper.writeValueAsString(Map.of(
                    "id", "primary",
                    "schema_version", db.schemaVersion,
                    "state", db,
                    "updated_at", Instant.now().toString()
                ));
                supabaseWriter.submit(() -> pushToSupabase(json));
                return;
            } catch (Exception ignored) {
            }
        }
        try {
            Files.createDirectories(dbFile.getParent());
            Path tmp = dbFile.resolveSibling("chitconnect-db.json.tmp");
            mapper.writeValue(tmp.toFile(), db);
            Files.move(tmp, dbFile, StandardCopyOption.REPLACE_EXISTING);
        } catch (Exception e) {
            System.err.println("[ChitConnect Java] Local JSON save error: " + e.getMessage());
        }
    }

    public synchronized DatabaseState resetForTests() {
        this.testMode = true;
        this.cachedDb = buildEmptyState();
        return this.cachedDb;
    }

    private DatabaseState loadFromSupabase() throws Exception {
        HttpRequest req = HttpRequest.newBuilder()
            .uri(URI.create(supabaseUrl + "/rest/v1/chitconnect_state?id=eq.primary&select=state"))
            .header("apikey", supabaseKey)
            .header("Authorization", "Bearer " + supabaseKey)
            .GET()
            .build();
        HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() >= 200 && res.statusCode() < 300) {
            List<?> arr = mapper.readValue(res.body(), List.class);
            if (!arr.isEmpty() && arr.get(0) instanceof Map<?, ?> row) {
                Object stateObj = row.get("state");
                if (stateObj != null) {
                    return mapper.convertValue(stateObj, DatabaseState.class);
                }
            }
        }
        return null;
    }

    private void pushToSupabase(String body) {
        try {
            HttpRequest req = HttpRequest.newBuilder()
                .uri(URI.create(supabaseUrl + "/rest/v1/chitconnect_state?on_conflict=id"))
                .header("apikey", supabaseKey)
                .header("Authorization", "Bearer " + supabaseKey)
                .header("Content-Type", "application/json")
                .header("Prefer", "resolution=merge-duplicates")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
            http.send(req, HttpResponse.BodyHandlers.ofString());
        } catch (Exception e) {
            System.err.println("[ChitConnect Java] Supabase save error: " + e.getMessage());
        }
    }

    public DatabaseState buildEmptyState() {
        DatabaseState db = new DatabaseState();
        db.schemaVersion = 1;
        db.subscriptionPlans = defaultPlans();
        return db;
    }

    private List<SubscriptionPlan> defaultPlans() {
        SubscriptionPlan starter = new SubscriptionPlan();
        starter.id = "plan_starter";
        starter.code = "STARTER";
        starter.name = "Starter";
        starter.targetAudience = "For independent organizers launching digital chit books";
        starter.monthlyPricePaise = 149900;
        starter.annualPricePaise = 1499000;
        starter.maxGroups = 5;
        starter.maxCustomers = 150;
        starter.features = List.of("Up to 5 active chit groups", "Up to 150 enrolled customers", "Cash collection and receipt books");

        SubscriptionPlan growth = new SubscriptionPlan();
        growth.id = "plan_growth";
        growth.code = "GROWTH";
        growth.name = "Growth";
        growth.targetAudience = "For expanding Telangana chit fund firms";
        growth.monthlyPricePaise = 399900;
        growth.annualPricePaise = 3999000;
        growth.maxGroups = 25;
        growth.maxCustomers = 1000;
        growth.features = List.of("Up to 25 active chit groups", "Up to 1,000 enrolled customers", "Razorpay online payments and webhooks");

        SubscriptionPlan ent = new SubscriptionPlan();
        ent.id = "plan_enterprise";
        ent.code = "ENTERPRISE";
        ent.name = "Enterprise";
        ent.targetAudience = "For multi-branch registered foreman companies";
        ent.monthlyPricePaise = 999900;
        ent.annualPricePaise = 9999000;
        ent.maxGroups = 200;
        ent.maxCustomers = 15000;
        ent.features = List.of("Up to 200 active chit groups", "Up to 15,000 enrolled customers", "Priority audit log exports and compliance");

        return List.of(starter, growth, ent);
    }

    public void addAuditLog(
        DatabaseState db,
        String tenantId,
        String actorUserId,
        String actorName,
        String actorRole,
        String action,
        String entityType,
        String entityId,
        String details
    ) {
        AuditLog log = new AuditLog();
        log.id = crypto.generateId("aud");
        log.tenantId = tenantId;
        log.actorUserId = actorUserId;
        log.actorName = actorName;
        log.actorRole = actorRole;
        log.action = action;
        log.entityType = entityType;
        log.entityId = entityId;
        log.details = details;
        log.createdAt = Instant.now().toString();
        db.auditLogs.add(0, log);
    }

    public String nextReceiptNumber(DatabaseState db, String tenantId) {
        String prefix = db.tenantSettings.stream()
            .filter(s -> tenantId.equals(s.tenantId))
            .map(s -> s.receiptPrefix)
            .findFirst()
            .orElse("CC");
        long count = db.receipts.stream().filter(r -> tenantId.equals(r.tenantId)).count() + 1;
        return String.format("%s-2026-%05d", prefix, count);
    }

    public void generateGroupSchedule(DatabaseState db, ChitGroup group, List<ChitMember> members) {
        LocalDate start = LocalDate.parse(group.startDate);
        String todayIso = LocalDate.now().toString();
        for (int m = 1; m <= group.durationMonths; m++) {
            LocalDate dueDate = start.plusMonths(m - 1).withDayOfMonth(Math.min(group.monthlyDueDay, start.plusMonths(m - 1).lengthOfMonth()));
            String dueDateIso = dueDate.toString();
            long divPerMember = group.dividendEnabled && m > 1 ? Math.round(group.monthlyInstallmentPaise * 0.04) : 0;
            long netPayable = group.monthlyInstallmentPaise - divPerMember;

            final int monthNum = m;
            InstallmentPeriod period = db.installmentPeriods.stream()
                .filter(p -> group.id.equals(p.groupId) && p.monthNumber == monthNum)
                .findFirst()
                .orElse(null);
            if (period == null) {
                period = new InstallmentPeriod();
                period.id = crypto.generateId("per");
                period.tenantId = group.tenantId;
                period.groupId = group.id;
                period.monthNumber = m;
                period.dueDate = dueDateIso;
                period.installmentAmountPaise = group.monthlyInstallmentPaise;
                period.dividendPerMemberPaise = divPerMember;
                period.netPayablePaise = netPayable;
                db.installmentPeriods.add(period);
            }
            for (ChitMember mem : members) {
                if (!"ACTIVE".equals(mem.status)) continue;
                String pid = period.id;
                boolean exists = db.memberInstallments.stream().anyMatch(mi -> pid.equals(mi.periodId) && mem.id.equals(mi.memberId));
                if (exists) continue;
                MemberInstallment mi = new MemberInstallment();
                mi.id = crypto.generateId("inst");
                mi.tenantId = group.tenantId;
                mi.groupId = group.id;
                mi.periodId = pid;
                mi.memberId = mem.id;
                mi.customerId = mem.customerId;
                mi.userId = mem.userId;
                mi.ticketNumber = mem.ticketNumber;
                mi.monthNumber = m;
                mi.dueDate = dueDateIso;
                mi.baseAmountPaise = group.monthlyInstallmentPaise;
                mi.dividendPaise = divPerMember;
                mi.lateFeePaise = 0;
                mi.netDuePaise = netPayable;
                mi.paidPaise = 0;
                mi.status = dueDateIso.compareTo(todayIso) < 0 ? "OVERDUE" : (m == group.currentMonth ? "DUE" : "UPCOMING");
                db.memberInstallments.add(mi);
            }
        }
    }

    public List<ComplianceItem> createSeedComplianceItems(String tenantId) {
        String now = Instant.now().toString();
        ComplianceItem c1 = new ComplianceItem();
        c1.id = crypto.generateId("cmp");
        c1.tenantId = tenantId;
        c1.code = "ACT_1982_REG";
        c1.title = "Foreman / Organizer Registration Certificate";
        c1.authority = "Chit Registrar, Government of Telangana";
        c1.status = "SUBMITTED";
        c1.documentRef = "TG-REG-2026-0194";
        c1.notes = "Pending final physical verification before enabling live payment settlement.";
        c1.updatedAt = now;

        ComplianceItem c2 = new ComplianceItem();
        c2.id = crypto.generateId("cmp");
        c2.tenantId = tenantId;
        c2.code = "PRIOR_SANCTION";
        c2.title = "Prior Sanction Order (PSO) per Chit Series";
        c2.authority = "Assistant Registrar of Chits";
        c2.status = "VERIFIED";
        c2.documentRef = "PSO/HYD/2026/0042";
        c2.notes = "Verified for active groups.";
        c2.updatedAt = now;
        return List.of(c1, c2);
    }
}
