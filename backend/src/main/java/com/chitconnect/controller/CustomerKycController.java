package com.chitconnect.controller;

import static com.chitconnect.controller.ApiSupport.*;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.CryptoService;
import com.chitconnect.security.TenantContext;
import com.chitconnect.service.StateStoreService;
import java.time.Instant;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class CustomerKycController {
    private static final Pattern DOC_DATA_URL = Pattern.compile("^data:(image/(?:png|jpeg|jpg|webp)|application/pdf);base64,([A-Za-z0-9+/=]+)$");

    private final StateStoreService store;
    private final CryptoService crypto;

    public CustomerKycController(StateStoreService store, CryptoService crypto) {
        this.store = store;
        this.crypto = crypto;
    }

    @GetMapping("/customers")
    public ResponseEntity<?> listCustomers(
        @RequestParam(required = false) String q,
        @RequestParam(required = false) String kycStatus
    ) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        DatabaseState db = store.getDb();
        String query = q != null ? q.toLowerCase() : "";
        List<Map<String, Object>> out = db.customerProfiles.stream()
            .filter(c -> tid.equals(c.tenantId))
            .filter(c -> query.isEmpty() || c.fullName.toLowerCase().contains(query) || c.email.toLowerCase().contains(query) || c.customerCode.toLowerCase().contains(query) || c.phone.contains(query))
            .filter(c -> kycStatus == null || kycStatus.isEmpty() || kycStatus.equals(c.kycStatus))
            .map(c -> {
                User usr = db.users.stream().filter(u -> c.userId.equals(u.id)).findFirst().orElse(null);
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", c.id);
                m.put("userId", c.userId);
                m.put("tenantId", c.tenantId);
                m.put("customerCode", c.customerCode);
                m.put("fullName", c.fullName);
                m.put("email", c.email);
                m.put("phone", c.phone);
                m.put("occupation", c.occupation);
                m.put("monthlyIncomePaise", c.monthlyIncomePaise);
                m.put("address", c.address);
                m.put("city", c.city);
                m.put("pincode", c.pincode);
                m.put("panMasked", c.panMasked);
                m.put("aadhaarMasked", c.aadhaarMasked);
                m.put("kycStatus", c.kycStatus);
                m.put("active", c.active);
                m.put("createdAt", c.createdAt);
                m.put("approvalStatus", usr != null && usr.approvalStatus != null ? usr.approvalStatus : "APPROVED");
                m.put("rejectionReason", usr != null ? usr.rejectionReason : null);
                m.put("enrolledGroupsCount", db.chitMembers.stream().filter(mem -> c.id.equals(mem.customerId) && "ACTIVE".equals(mem.status)).count());
                m.put("nominees", db.nominees.stream().filter(n -> c.id.equals(n.customerId)).toList());
                m.put("kycDocumentsCount", db.kycDocuments.stream().filter(k -> c.id.equals(k.customerId)).count());
                return m;
            })
            .toList();
        return ok(out);
    }

    @GetMapping("/customers/registrations")
    public ResponseEntity<?> pendingRegistrations() {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String tid = TenantContext.get().activeTenantId();
        DatabaseState db = store.getDb();
        List<Map<String, Object>> out = new ArrayList<>();
        for (CustomerProfile c : db.customerProfiles) {
            if (!tid.equals(c.tenantId)) continue;
            User usr = db.users.stream().filter(u -> c.userId.equals(u.id)).findFirst().orElse(null);
            String approval = usr != null && usr.approvalStatus != null ? usr.approvalStatus : "APPROVED";
            if (!"PENDING".equals(approval) && !"REJECTED".equals(approval)) continue;
            List<Map<String, Object>> docs = db.kycDocuments.stream()
                .filter(k -> c.id.equals(k.customerId) && tid.equals(k.tenantId))
                .map(this::summarizeKyc)
                .toList();
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", c.id);
            m.put("customerCode", c.customerCode);
            m.put("fullName", c.fullName);
            m.put("phone", c.phone);
            m.put("city", c.city);
            m.put("panMasked", c.panMasked);
            m.put("aadhaarMasked", c.aadhaarMasked);
            m.put("approvalStatus", approval);
            m.put("rejectionReason", usr != null ? usr.rejectionReason : null);
            m.put("photoDataUrl", usr != null ? usr.photoDataUrl : null);
            m.put("kycDocuments", docs);
            out.add(m);
        }
        return ok(out);
    }

    @PatchMapping("/customers/{id}/approval")
    public ResponseEntity<?> approveCustomer(@PathVariable String id, @RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String status = str(body, "status");
        if (!"APPROVED".equals(status) && !"REJECTED".equals(status)) {
            return error(400, "Valid approval status (APPROVED or REJECTED) required.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        CustomerProfile profile = db.customerProfiles.stream()
            .filter(c -> id.equals(c.id) && tid.equals(c.tenantId))
            .findFirst()
            .orElse(null);
        if (profile == null) return error(404, "Customer not found in this organization.");
        User user = db.users.stream().filter(u -> profile.userId.equals(u.id)).findFirst().orElse(null);
        if (user == null) return error(404, "User account not found.");

        String now = Instant.now().toString();
        user.approvalStatus = status;
        user.updatedAt = now;
        if ("APPROVED".equals(status)) {
            user.rejectionReason = null;
            profile.active = true;
            profile.kycStatus = "VERIFIED";
            for (KycDocument doc : db.kycDocuments) {
                if (profile.id.equals(doc.customerId) && tid.equals(doc.tenantId) && "PENDING".equals(doc.status)) {
                    doc.status = "VERIFIED";
                    doc.verifiedBy = ctx.userId();
                    doc.verifiedAt = now;
                }
            }
        } else {
            String remarks = str(body, "remarks");
            user.rejectionReason = remarks.isEmpty() ? "Documents could not be verified." : remarks;
            profile.active = false;
            profile.kycStatus = "REJECTED";
            for (KycDocument doc : db.kycDocuments) {
                if (profile.id.equals(doc.customerId) && tid.equals(doc.tenantId) && "PENDING".equals(doc.status)) {
                    doc.status = "REJECTED";
                    doc.verifiedBy = ctx.userId();
                    doc.verifiedAt = now;
                    doc.remarks = user.rejectionReason;
                }
            }
            db.refreshTokens.stream().filter(rt -> user.id.equals(rt.userId)).forEach(rt -> rt.revoked = true);
        }
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "APPROVED".equals(status) ? "CUSTOMER_APPROVED" : "CUSTOMER_REJECTED", "CUSTOMER", profile.id, profile.fullName + " registration " + status.toLowerCase());
        store.saveDb(db);
        return ok(Map.of("id", profile.id, "approvalStatus", user.approvalStatus, "active", profile.active));
    }

    @PostMapping("/customers")
    public ResponseEntity<?> createCustomer(@RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String fullName = str(body, "fullName");
        String email = str(body, "email").toLowerCase();
        String phone = str(body, "phone");
        if (fullName.length() < 2 || !email.contains("@") || phone.length() < 8) {
            return error(400, "Valid full name, email, and phone are required.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        Tenant tenant = db.tenants.stream().filter(t -> tid.equals(t.id)).findFirst().orElse(null);
        if (tenant == null) return error(404, "Organization not found.");

        TenantSubscription sub = db.subscriptions.stream().filter(s -> tid.equals(s.tenantId)).findFirst().orElse(null);
        SubscriptionPlan plan = sub != null ? db.subscriptionPlans.stream().filter(p -> sub.planCode.equals(p.code)).findFirst().orElse(null) : null;
        long custCount = db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId)).count();
        if (plan != null && custCount >= plan.maxCustomers) {
            return error(403, "Customer quota reached (" + custCount + "/" + plan.maxCustomers + ") for " + plan.name + " plan.");
        }

        String now = Instant.now().toString();
        User user = db.users.stream().filter(u -> email.equalsIgnoreCase(u.email)).findFirst().orElse(null);
        if (user == null) {
            user = new User();
            user.id = crypto.generateId("usr");
            user.email = email;
            user.fullName = fullName;
            user.phone = phone;
            user.passwordHash = crypto.hashPassword("ChitCust@2026");
            user.role = "CUSTOMER";
            user.approvalStatus = "APPROVED";
            user.active = true;
            user.createdAt = now;
            user.updatedAt = now;
            db.users.add(user);
        }
        String uid = user.id;
        if (db.tenantUsers.stream().noneMatch(tu -> tid.equals(tu.tenantId) && uid.equals(tu.userId))) {
            TenantUser tu = new TenantUser();
            tu.id = crypto.generateId("tu");
            tu.tenantId = tid;
            tu.userId = uid;
            tu.role = "CUSTOMER";
            tu.active = true;
            tu.createdAt = now;
            db.tenantUsers.add(tu);
        }
        if (db.customerProfiles.stream().anyMatch(c -> tid.equals(c.tenantId) && uid.equals(c.userId))) {
            return error(409, "Customer already exists in this organization.");
        }

        CustomerProfile cp = new CustomerProfile();
        cp.id = crypto.generateId("cp");
        cp.userId = uid;
        cp.tenantId = tid;
        cp.customerCode = String.format("%s-C%03d", tenant.code, custCount + 1);
        cp.fullName = fullName;
        cp.email = email;
        cp.phone = phone;
        cp.occupation = str(body, "occupation");
        cp.monthlyIncomePaise = toPaise(num(body, "monthlyIncomeRupees", 0));
        cp.address = str(body, "address");
        cp.city = str(body, "city").isEmpty() ? "Hyderabad" : str(body, "city");
        cp.pincode = str(body, "pincode").isEmpty() ? "500001" : str(body, "pincode");
        String pan = str(body, "panNumber");
        String aadhaar = str(body, "aadhaarNumber");
        cp.panMasked = pan.isEmpty() ? "NOT-PROVIDED" : crypto.maskIdentifier(pan, 2);
        cp.aadhaarMasked = aadhaar.isEmpty() ? "NOT-PROVIDED" : crypto.maskIdentifier(aadhaar, 4);
        cp.kycStatus = "PENDING";
        cp.active = true;
        cp.createdAt = now;
        db.customerProfiles.add(cp);

        String nomName = str(body, "nomineeName");
        if (!nomName.isEmpty()) {
            Nominee nom = new Nominee();
            nom.id = crypto.generateId("nom");
            nom.customerId = cp.id;
            nom.name = nomName;
            nom.relationship = str(body, "nomineeRelationship").isEmpty() ? "Family" : str(body, "nomineeRelationship");
            nom.phone = str(body, "nomineePhone").isEmpty() ? phone : str(body, "nomineePhone");
            db.nominees.add(nom);
        }
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "CUSTOMER_CREATED", "CUSTOMER", cp.id, "Registered " + cp.fullName);
        store.saveDb(db);
        return created(cp);
    }

    @GetMapping("/customers/{id}")
    public ResponseEntity<?> getCustomer(@PathVariable String id) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        CustomerProfile cp = db.customerProfiles.stream().filter(c -> id.equals(c.id) && tid.equals(c.tenantId)).findFirst().orElse(null);
        if (cp == null) return error(404, "Customer not found in this organization.");
        if ("CUSTOMER".equals(ctx.role()) && !ctx.userId().equals(cp.userId)) {
            return error(403, "Forbidden: Cannot access another customer profile.");
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", cp.id);
        out.put("customerCode", cp.customerCode);
        out.put("fullName", cp.fullName);
        out.put("email", cp.email);
        out.put("phone", cp.phone);
        out.put("occupation", cp.occupation);
        out.put("monthlyIncomePaise", cp.monthlyIncomePaise);
        out.put("address", cp.address);
        out.put("city", cp.city);
        out.put("pincode", cp.pincode);
        out.put("active", cp.active);
        out.put("kycStatus", cp.kycStatus);
        out.put("nominees", db.nominees.stream().filter(n -> cp.id.equals(n.customerId)).toList());
        out.put("kycDocuments", db.kycDocuments.stream().filter(k -> cp.id.equals(k.customerId) && tid.equals(k.tenantId)).map(this::summarizeKyc).toList());
        out.put("installments", db.memberInstallments.stream().filter(i -> cp.id.equals(i.customerId) && tid.equals(i.tenantId)).toList());
        out.put("payments", db.payments.stream().filter(p -> cp.id.equals(p.customerId) && tid.equals(p.tenantId)).toList());
        return ok(out);
    }

    @PutMapping("/customers/{id}")
    public ResponseEntity<?> updateCustomer(@PathVariable String id, @RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        CustomerProfile cp = db.customerProfiles.stream().filter(c -> id.equals(c.id) && tid.equals(c.tenantId)).findFirst().orElse(null);
        if (cp == null) return error(404, "Customer not found in this organization.");
        if (body.containsKey("fullName")) cp.fullName = str(body, "fullName");
        if (body.containsKey("phone")) cp.phone = str(body, "phone");
        if (body.containsKey("occupation")) cp.occupation = str(body, "occupation");
        if (body.containsKey("monthlyIncomeRupees")) cp.monthlyIncomePaise = toPaise(num(body, "monthlyIncomeRupees", 0));
        if (body.containsKey("address")) cp.address = str(body, "address");
        if (body.containsKey("city")) cp.city = str(body, "city");
        if (body.containsKey("pincode")) cp.pincode = str(body, "pincode");
        if (body.containsKey("active")) cp.active = boolVal(body, "active", cp.active);

        String nomName = str(body, "nomineeName");
        if (!nomName.isEmpty()) {
            Nominee existing = db.nominees.stream().filter(n -> cp.id.equals(n.customerId)).findFirst().orElse(null);
            if (existing != null) {
                existing.name = nomName;
                if (body.containsKey("nomineeRelationship")) existing.relationship = str(body, "nomineeRelationship");
            } else {
                Nominee nom = new Nominee();
                nom.id = crypto.generateId("nom");
                nom.customerId = cp.id;
                nom.name = nomName;
                nom.relationship = str(body, "nomineeRelationship").isEmpty() ? "Family" : str(body, "nomineeRelationship");
                nom.phone = cp.phone;
                db.nominees.add(nom);
            }
        }
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "CUSTOMER_UPDATED", "CUSTOMER", cp.id, "Updated " + cp.fullName);
        store.saveDb(db);
        return ok(cp);
    }

    @GetMapping("/profile")
    public ResponseEntity<?> getProfile() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        DatabaseState db = store.getDb();
        String tid = ctx.activeTenantId();
        User user = db.users.stream().filter(u -> ctx.userId().equals(u.id)).findFirst().orElseThrow();
        CustomerProfile cp = db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId) && ctx.userId().equals(c.userId)).findFirst().orElse(null);
        List<Nominee> noms = cp != null ? db.nominees.stream().filter(n -> cp.id.equals(n.customerId)).toList() : List.of();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user", sanitizeUser(user));
        out.put("profile", cp);
        out.put("nominees", noms);
        return ok(out);
    }

    @PutMapping("/profile")
    public ResponseEntity<?> updateProfile(@RequestBody Map<String, Object> body) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        DatabaseState db = store.getDb();
        String tid = ctx.activeTenantId();
        User user = db.users.stream().filter(u -> ctx.userId().equals(u.id)).findFirst().orElse(null);
        if (user == null) return error(404, "User not found.");
        if (body.containsKey("fullName")) user.fullName = str(body, "fullName");
        if (body.containsKey("phone")) user.phone = str(body, "phone");
        user.updatedAt = Instant.now().toString();
        CustomerProfile cp = db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId) && user.id.equals(c.userId)).findFirst().orElse(null);
        if (cp != null) {
            if (body.containsKey("fullName")) cp.fullName = user.fullName;
            if (body.containsKey("phone")) cp.phone = user.phone;
            if (body.containsKey("occupation")) cp.occupation = str(body, "occupation");
            if (body.containsKey("address")) cp.address = str(body, "address");
            if (body.containsKey("city")) cp.city = str(body, "city");
            if (body.containsKey("pincode")) cp.pincode = str(body, "pincode");
            String nomName = str(body, "nomineeName");
            if (!nomName.isEmpty()) {
                Nominee existing = db.nominees.stream().filter(n -> cp.id.equals(n.customerId)).findFirst().orElse(null);
                if (existing != null) {
                    existing.name = nomName;
                    if (body.containsKey("nomineeRelationship")) existing.relationship = str(body, "nomineeRelationship");
                } else {
                    Nominee nom = new Nominee();
                    nom.id = crypto.generateId("nom");
                    nom.customerId = cp.id;
                    nom.name = nomName;
                    nom.relationship = str(body, "nomineeRelationship").isEmpty() ? "Family" : str(body, "nomineeRelationship");
                    nom.phone = cp.phone;
                    db.nominees.add(nom);
                }
            }
        }
        store.saveDb(db);
        return ok(Map.of("user", sanitizeUser(user), "profile", cp != null ? cp : Map.of()));
    }

    @GetMapping("/kyc")
    public ResponseEntity<?> listKyc() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        CustomerProfile myProfile = "CUSTOMER".equals(ctx.role())
            ? db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId) && ctx.userId().equals(c.userId)).findFirst().orElse(null)
            : null;

        List<Map<String, Object>> out = db.kycDocuments.stream()
            .filter(k -> tid.equals(k.tenantId))
            .filter(k -> !"CUSTOMER".equals(ctx.role()) || (myProfile != null && myProfile.id.equals(k.customerId)))
            .map(k -> {
                Map<String, Object> m = summarizeKyc(k);
                CustomerProfile cp = db.customerProfiles.stream().filter(c -> k.customerId.equals(c.id)).findFirst().orElse(null);
                m.put("customerName", cp != null ? cp.fullName : "Customer");
                m.put("customerCode", cp != null ? cp.customerCode : "");
                return m;
            })
            .toList();
        return ok(out);
    }

    @PostMapping("/kyc")
    public ResponseEntity<?> uploadKyc(@RequestBody Map<String, Object> body) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        String docType = str(body, "docType");
        String docNum = str(body, "documentNumber");
        String fileName = str(body, "fileName");
        String fileDataUrl = str(body, "fileDataUrl");
        if (docNum.length() < 4 || fileName.length() < 2) {
            return error(400, "Invalid KYC document payload.");
        }
        CustomerProfile cust = "CUSTOMER".equals(ctx.role())
            ? db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId) && ctx.userId().equals(c.userId)).findFirst().orElse(null)
            : db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId) && str(body, "customerId").equals(c.id)).findFirst().orElse(null);
        if (cust == null) return error(404, "Customer profile not found.");

        String mimeType = fileName.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg";
        long fileSize = 128000;
        if (!fileDataUrl.isEmpty()) {
            Matcher m = DOC_DATA_URL.matcher(fileDataUrl);
            if (!m.matches()) return error(400, "Unsupported KYC file format. Upload PNG, JPEG, WEBP, or PDF.");
            mimeType = "image/jpg".equals(m.group(1)) ? "image/jpeg" : m.group(1);
            fileSize = (m.group(2).length() * 3L) / 4L;
        }
        KycDocument doc = new KycDocument();
        doc.id = crypto.generateId("kyc");
        doc.tenantId = tid;
        doc.customerId = cust.id;
        doc.docType = docType;
        doc.documentNumberMasked = crypto.maskIdentifier(docNum, 4);
        doc.fileName = fileName.replaceAll("[^A-Za-z0-9._-]", "_");
        doc.mimeType = mimeType;
        doc.fileSizeBytes = fileSize;
        doc.fileDataUrl = fileDataUrl.isEmpty() ? null : fileDataUrl;
        doc.status = "PENDING";
        doc.uploadedAt = Instant.now().toString();
        db.kycDocuments.add(0, doc);
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), ctx.role(), "KYC_UPLOADED", "KYC", doc.id, docType + " uploaded");
        store.saveDb(db);
        return created(summarizeKyc(doc));
    }

    @GetMapping("/kyc/{id}/file")
    public ResponseEntity<?> getKycFile(@PathVariable String id) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        KycDocument doc = db.kycDocuments.stream().filter(k -> id.equals(k.id) && tid.equals(k.tenantId)).findFirst().orElse(null);
        if (doc == null) return error(404, "KYC document not found.");
        if ("CUSTOMER".equals(ctx.role())) {
            CustomerProfile my = db.customerProfiles.stream().filter(c -> tid.equals(c.tenantId) && ctx.userId().equals(c.userId)).findFirst().orElse(null);
            if (my == null || !my.id.equals(doc.customerId)) {
                return error(403, "Forbidden: Cannot access another customer KYC file.");
            }
        }
        if (doc.fileDataUrl == null || doc.fileDataUrl.isEmpty()) {
            return error(404, "No uploaded binary file stored for this record.");
        }
        return ok(Map.of(
            "id", doc.id,
            "fileName", doc.fileName,
            "mimeType", doc.mimeType,
            "fileSizeBytes", doc.fileSizeBytes,
            "fileDataUrl", doc.fileDataUrl
        ));
    }

    @PatchMapping("/kyc/{id}/review")
    public ResponseEntity<?> reviewKyc(@PathVariable String id, @RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String status = str(body, "status");
        if (!"VERIFIED".equals(status) && !"REJECTED".equals(status)) {
            return error(400, "Valid KYC decision required.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        KycDocument doc = db.kycDocuments.stream().filter(k -> id.equals(k.id) && tid.equals(k.tenantId)).findFirst().orElse(null);
        if (doc == null) return error(404, "KYC document not found.");
        doc.status = status;
        doc.verifiedBy = ctx.userId();
        doc.verifiedAt = Instant.now().toString();
        doc.remarks = str(body, "remarks");
        CustomerProfile cp = db.customerProfiles.stream().filter(c -> doc.customerId.equals(c.id) && tid.equals(c.tenantId)).findFirst().orElse(null);
        if (cp != null) {
            List<KycDocument> custDocs = db.kycDocuments.stream().filter(k -> cp.id.equals(k.customerId)).toList();
            if (custDocs.stream().anyMatch(k -> "VERIFIED".equals(k.status))) cp.kycStatus = "VERIFIED";
            else if (custDocs.stream().allMatch(k -> "REJECTED".equals(k.status))) cp.kycStatus = "REJECTED";
        }
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "KYC_REVIEWED", "KYC", doc.id, "KYC marked " + status);
        store.saveDb(db);
        return ok(summarizeKyc(doc));
    }

    private Map<String, Object> summarizeKyc(KycDocument d) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", d.id);
        m.put("tenantId", d.tenantId);
        m.put("customerId", d.customerId);
        m.put("docType", d.docType);
        m.put("documentNumberMasked", d.documentNumberMasked);
        m.put("fileName", d.fileName);
        m.put("mimeType", d.mimeType);
        m.put("fileSizeBytes", d.fileSizeBytes);
        m.put("hasFile", d.fileDataUrl != null && !d.fileDataUrl.isEmpty());
        m.put("status", d.status);
        m.put("uploadedAt", d.uploadedAt);
        return m;
    }
}
