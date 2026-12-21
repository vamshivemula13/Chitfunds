package com.chitconnect.controller;

import static com.chitconnect.controller.ApiSupport.*;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.CryptoService;
import com.chitconnect.security.TenantContext;
import com.chitconnect.service.AccountingService;
import com.chitconnect.service.StateStoreService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class AuthController {
    private static final Pattern IMAGE_DATA_URL = Pattern.compile("^data:(image/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$");
    private static final Pattern DOC_DATA_URL = Pattern.compile("^data:(image/(?:png|jpeg|jpg|webp)|application/pdf);base64,([A-Za-z0-9+/=]+)$");
    private static final Pattern GSTIN_RE = Pattern.compile("^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$");
    private static final Pattern PINCODE_RE = Pattern.compile("^[1-9][0-9]{5}$");
    private static final Pattern IFSC_RE = Pattern.compile("^[A-Z]{4}0[A-Z0-9]{6}$");
    private static final Pattern PAN_RE = Pattern.compile("^[A-Z]{5}[0-9]{4}[A-Z]$");

    private final StateStoreService store;
    private final CryptoService crypto;
    private final AccountingService accounting;

    public AuthController(StateStoreService store, CryptoService crypto, AccountingService accounting) {
        this.store = store;
        this.crypto = crypto;
        this.accounting = accounting;
    }

    @GetMapping("/health")
    public ResponseEntity<?> health() {
        DatabaseState db = store.getDb();
        return ResponseEntity.ok(Map.of(
            "success", true,
            "service", "ChitConnect Java API v1",
            "status", "UP",
            "tenantsCount", db.tenants.size(),
            "roles", List.of("ADMIN", "CUSTOMER"),
            "timestamp", Instant.now().toString()
        ));
    }

    @GetMapping("/public/organizations")
    public ResponseEntity<?> publicOrgs() {
        DatabaseState db = store.getDb();
        List<Map<String, Object>> list = db.tenants.stream().map(t -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", t.id);
            m.put("code", t.code);
            m.put("name", t.name);
            m.put("city", t.city);
            m.put("state", t.state);
            return m;
        }).toList();
        return ok(list);
    }

    private Map<String, Object> issueTokens(DatabaseState db, User user, String activeTenantId) {
        String accessToken = crypto.signAccessToken(user.id, user.email, user.role, activeTenantId);
        String rawRefresh = crypto.generateOpaqueToken();
        RefreshToken rt = new RefreshToken();
        rt.id = crypto.generateId("rt");
        rt.userId = user.id;
        rt.tokenHash = crypto.sha256(rawRefresh);
        rt.expiresAt = Instant.now().plusSeconds(7 * 86400L).toString();
        rt.revoked = false;
        rt.createdAt = Instant.now().toString();
        db.refreshTokens.add(rt);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("accessToken", accessToken);
        m.put("refreshToken", rawRefresh);
        return m;
    }

    @PostMapping("/auth/login")
    public ResponseEntity<?> login(@RequestBody Map<String, Object> body) {
        String identifier = str(body, "identifier");
        if (identifier.isEmpty()) identifier = str(body, "email");
        if (identifier.isEmpty()) identifier = str(body, "phone");
        String password = str(body, "password");
        if (identifier.length() < 3 || password.length() < 6) {
            return error(400, "Phone number (or email) and password are required.");
        }

        DatabaseState db = store.getDb();
        boolean isEmail = identifier.contains("@");
        String normPhone = crypto.normalizePhone(identifier);
        final String idFinal = identifier.toLowerCase();

        User user = isEmail
            ? db.users.stream().filter(u -> idFinal.equalsIgnoreCase(u.email)).findFirst().orElse(null)
            : db.users.stream().filter(u -> normPhone.length() >= 10 && normPhone.equals(crypto.normalizePhone(u.phone))).findFirst().orElse(null);

        if (user == null || !user.active || !crypto.verifyPassword(password, user.passwordHash)) {
            return error(401, "Invalid phone number/email or password.");
        }
        String approval = user.approvalStatus != null ? user.approvalStatus : "APPROVED";
        if ("PENDING".equals(approval)) {
            return error(403, "Your account is pending admin approval. You can sign in once the organizer approves your documents.");
        }
        if ("REJECTED".equals(approval)) {
            String msg = (user.rejectionReason != null && !user.rejectionReason.isBlank())
                ? "Your registration was rejected by the organizer: " + user.rejectionReason
                : "Your registration was rejected by the organizer.";
            return error(403, msg);
        }

        List<Tenant> tenants = getAccessibleTenants(db, user.id);
        String activeTenantId = tenants.isEmpty() ? null : tenants.get(0).id;
        Map<String, Object> data = issueTokens(db, user, activeTenantId);
        if (activeTenantId != null) {
            store.addAuditLog(db, activeTenantId, user.id, user.fullName, user.role, "USER_LOGIN", "USER", user.id, "Authenticated via password");
        }
        store.saveDb(db);
        data.put("user", sanitizeUser(user));
        data.put("activeTenantId", activeTenantId);
        data.put("organizations", tenants);
        return ok(data);
    }

    @PostMapping("/auth/register-admin")
    public ResponseEntity<?> registerAdmin(@RequestBody Map<String, Object> body) {
        String fullName = str(body, "fullName");
        String email = str(body, "email").toLowerCase();
        String phone = str(body, "phone");
        String password = str(body, "password");
        String orgName = str(body, "organizationName");
        String legalName = str(body, "legalName");
        String foremanRegNo = str(body, "foremanRegistrationNo");
        String gstin = str(body, "gstin").toUpperCase();
        String address = str(body, "address");
        String city = str(body, "city");
        String district = str(body, "district");
        String pincode = str(body, "pincode");
        String bankName = str(body, "bankName");
        String bankAcc = str(body, "bankAccountNumber");
        String ifsc = str(body, "ifscCode").toUpperCase();

        if (fullName.length() < 2 || !email.contains("@") || password.length() < 8 || orgName.length() < 3 || legalName.length() < 3 || foremanRegNo.length() < 4 || address.length() < 5 || city.length() < 2 || district.length() < 2 || bankName.length() < 2) {
            return error(400, "Valid organizer, statutory, address, and bank details are required.");
        }
        String normPhone = crypto.normalizePhone(phone);
        if (normPhone.length() != 10) {
            return error(400, "Please enter a valid 10-digit Indian mobile number.");
        }
        if (!PINCODE_RE.matcher(pincode).matches()) {
            return error(400, "Valid 6-digit Indian pincode is required.");
        }
        if (!gstin.isEmpty() && !GSTIN_RE.matcher(gstin).matches()) {
            return error(400, "Invalid 15-character GSTIN format.");
        }
        if (!bankAcc.matches("^\\d{9,18}$")) {
            return error(400, "Bank account number must be 9 to 18 digits.");
        }
        if (!IFSC_RE.matcher(ifsc).matches()) {
            return error(400, "Invalid 11-character IFSC code (e.g., SBIN0001234).");
        }

        DatabaseState db = store.getDb();
        if (db.users.stream().anyMatch(u -> email.equalsIgnoreCase(u.email))) {
            return error(409, "An account with this email already exists.");
        }
        if (db.users.stream().anyMatch(u -> normPhone.equals(crypto.normalizePhone(u.phone)))) {
            return error(409, "An account with this phone number already exists.");
        }

        String now = Instant.now().toString();
        String userId = crypto.generateId("usr");
        String tenantId = crypto.generateId("ten");
        String cleanOrg = orgName.replaceAll("[^A-Za-z0-9]", "").toUpperCase();
        String baseCode = cleanOrg.isEmpty() ? "CHIT" : cleanOrg.substring(0, Math.min(5, cleanOrg.length()));
        String code = db.tenants.stream().anyMatch(t -> baseCode.equals(t.code))
            ? baseCode.substring(0, Math.min(3, baseCode.length())) + String.format("%02d", db.tenants.size() + 1)
            : baseCode;

        User user = new User();
        user.id = userId;
        user.email = email;
        user.fullName = fullName;
        user.phone = phone;
        user.passwordHash = crypto.hashPassword(password);
        user.role = "ADMIN";
        user.approvalStatus = "APPROVED";
        user.active = true;
        user.createdAt = now;
        user.updatedAt = now;
        db.users.add(user);

        Tenant tenant = new Tenant();
        tenant.id = tenantId;
        tenant.code = code;
        tenant.name = orgName;
        tenant.legalName = legalName;
        tenant.city = city;
        tenant.district = district;
        tenant.state = "Telangana";
        tenant.pincode = pincode;
        tenant.foremanName = fullName;
        tenant.foremanRegistrationNo = foremanRegNo;
        tenant.gstin = gstin;
        tenant.phone = phone;
        tenant.email = email;
        tenant.address = address;
        tenant.bankName = bankName;
        tenant.bankAccountMasked = crypto.maskIdentifier(bankAcc, 4);
        tenant.ifscCode = ifsc;
        tenant.createdAt = now;
        tenant.updatedAt = now;
        db.tenants.add(tenant);

        TenantUser tu = new TenantUser();
        tu.id = crypto.generateId("tu");
        tu.tenantId = tenantId;
        tu.userId = userId;
        tu.role = "ADMIN";
        tu.active = true;
        tu.createdAt = now;
        db.tenantUsers.add(tu);

        TenantSettings ts = new TenantSettings();
        ts.tenantId = tenantId;
        ts.receiptPrefix = code.substring(0, Math.min(3, code.length()));
        ts.updatedAt = now;
        db.tenantSettings.add(ts);

        TenantSubscription sub = new TenantSubscription();
        sub.id = crypto.generateId("sub");
        sub.tenantId = tenantId;
        sub.planCode = "STARTER";
        sub.billingCycle = "MONTHLY";
        sub.status = "TRIAL";
        sub.currentPeriodStart = LocalDate.now().toString();
        sub.currentPeriodEnd = LocalDate.now().plusDays(30).toString();
        sub.amountPaise = 149900;
        sub.updatedAt = now;
        db.subscriptions.add(sub);

        db.complianceItems.addAll(store.createSeedComplianceItems(tenantId));
        accounting.ensureTenantAccounts(db, tenantId);
        store.addAuditLog(db, tenantId, userId, fullName, "ADMIN", "ORG_REGISTERED", "TENANT", tenantId, "Created organization " + orgName);

        Map<String, Object> data = issueTokens(db, user, tenantId);
        store.saveDb(db);
        data.put("user", sanitizeUser(user));
        data.put("activeTenantId", tenantId);
        data.put("organizations", List.of(tenant));
        return created(data);
    }

    @PostMapping("/auth/register-customer")
    public ResponseEntity<?> registerCustomer(@RequestBody Map<String, Object> body) {
        String fullName = str(body, "fullName");
        String phone = str(body, "phone");
        String emailInput = str(body, "email").toLowerCase();
        String password = str(body, "password");
        String tenantId = str(body, "tenantId");
        String city = str(body, "city");
        if (city.isEmpty()) city = "Hyderabad";
        String occupation = str(body, "occupation");
        if (occupation.isEmpty()) occupation = "Subscriber";
        String photoDataUrl = str(body, "photoDataUrl");
        String photoFileName = str(body, "photoFileName");
        String identityDocType = str(body, "identityDocType");
        String documentNumber = str(body, "documentNumber").replaceAll("\\s+", "").toUpperCase();

        if (fullName.length() < 2 || password.length() < 8 || tenantId.length() < 2) {
            return error(400, "Full name, password (min 8 chars), and organization are required.");
        }
        String normPhone = crypto.normalizePhone(phone);
        if (normPhone.length() != 10) {
            return error(400, "Please enter a valid 10-digit Indian mobile number.");
        }
        if (!IMAGE_DATA_URL.matcher(photoDataUrl).matches() || photoFileName.length() < 2) {
            return error(400, "A valid photograph (PNG, JPEG, or WEBP) is mandatory.");
        }
        if (!"AADHAAR".equals(identityDocType) && !"PAN".equals(identityDocType)) {
            return error(400, "Identity document type must be AADHAAR or PAN.");
        }

        String aadhaarFrontUrl = str(body, "aadhaarFrontDataUrl");
        String aadhaarBackUrl = str(body, "aadhaarBackDataUrl");
        String panUrl = str(body, "panDataUrl");
        if ("AADHAAR".equals(identityDocType)) {
            if (!documentNumber.matches("^\\d{12}$")) {
                return error(400, "Aadhaar number must be exactly 12 digits.");
            }
            if (!DOC_DATA_URL.matcher(aadhaarFrontUrl).matches() || !DOC_DATA_URL.matcher(aadhaarBackUrl).matches()) {
                return error(400, "Both front and back sides of your Aadhaar card are mandatory.");
            }
        } else {
            if (!PAN_RE.matcher(documentNumber).matches()) {
                return error(400, "PAN number must be valid (e.g., ABCDE1234F).");
            }
            if (!DOC_DATA_URL.matcher(panUrl).matches()) {
                return error(400, "A valid PAN card document upload is mandatory.");
            }
        }

        DatabaseState db = store.getDb();
        Tenant tenant = db.tenants.stream().filter(t -> tenantId.equals(t.id)).findFirst().orElse(null);
        if (tenant == null) {
            return error(404, "Selected organizer organization not found.");
        }
        if (db.users.stream().anyMatch(u -> normPhone.equals(crypto.normalizePhone(u.phone)))) {
            return error(409, "An account with this phone number already exists.");
        }
        String email = emailInput.isEmpty() ? normPhone + "@phone.chitconnect.in" : emailInput;
        if (db.users.stream().anyMatch(u -> email.equalsIgnoreCase(u.email))) {
            return error(409, "An account with this email already exists.");
        }

        String now = Instant.now().toString();
        String userId = crypto.generateId("usr");
        User user = new User();
        user.id = userId;
        user.email = email;
        user.fullName = fullName;
        user.phone = phone;
        user.passwordHash = crypto.hashPassword(password);
        user.role = "CUSTOMER";
        user.photoDataUrl = photoDataUrl;
        user.approvalStatus = "PENDING";
        user.active = true;
        user.createdAt = now;
        user.updatedAt = now;
        db.users.add(user);

        TenantUser tu = new TenantUser();
        tu.id = crypto.generateId("tu");
        tu.tenantId = tenant.id;
        tu.userId = userId;
        tu.role = "CUSTOMER";
        tu.active = true;
        tu.createdAt = now;
        db.tenantUsers.add(tu);

        long seq = db.customerProfiles.stream().filter(c -> tenant.id.equals(c.tenantId)).count() + 1;
        String profileId = crypto.generateId("cp");
        CustomerProfile cp = new CustomerProfile();
        cp.id = profileId;
        cp.userId = userId;
        cp.tenantId = tenant.id;
        cp.customerCode = String.format("%s-C%03d", tenant.code, seq);
        cp.fullName = fullName;
        cp.email = email;
        cp.phone = phone;
        cp.occupation = occupation;
        cp.address = city + ", Telangana";
        cp.city = city;
        cp.pincode = "500001";
        cp.panMasked = "PAN".equals(identityDocType) ? crypto.maskIdentifier(documentNumber, 4) : "NOT-PROVIDED";
        cp.aadhaarMasked = "AADHAAR".equals(identityDocType) ? crypto.maskIdentifier(documentNumber, 4) : "NOT-PROVIDED";
        cp.kycStatus = "PENDING";
        cp.active = false;
        cp.createdAt = now;
        db.customerProfiles.add(cp);

        addKycDoc(db, tenant.id, profileId, "PHOTOGRAPH", crypto.maskIdentifier(normPhone, 4), photoFileName, photoDataUrl, now);
        if ("AADHAAR".equals(identityDocType)) {
            addKycDoc(db, tenant.id, profileId, "AADHAAR_FRONT", crypto.maskIdentifier(documentNumber, 4), str(body, "aadhaarFrontFileName"), aadhaarFrontUrl, now);
            addKycDoc(db, tenant.id, profileId, "AADHAAR_BACK", crypto.maskIdentifier(documentNumber, 4), str(body, "aadhaarBackFileName"), aadhaarBackUrl, now);
        } else {
            addKycDoc(db, tenant.id, profileId, "PAN", crypto.maskIdentifier(documentNumber, 4), str(body, "panFileName"), panUrl, now);
        }

        for (TenantUser al : db.tenantUsers) {
            if (tenant.id.equals(al.tenantId) && "ADMIN".equals(al.role) && al.active) {
                NotificationItem n = new NotificationItem();
                n.id = crypto.generateId("ntf");
                n.tenantId = tenant.id;
                n.userId = al.userId;
                n.channel = "IN_APP";
                n.title = "New Customer Registration Pending Approval";
                n.message = fullName + " (" + phone + ") registered with " + identityDocType + " & photograph.";
                n.createdAt = now;
                db.notifications.add(0, n);
            }
        }
        store.addAuditLog(db, tenant.id, userId, fullName, "CUSTOMER", "CUSTOMER_REGISTERED_PENDING", "USER", userId, "Customer registration submitted for admin approval");
        store.saveDb(db);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("pendingApproval", true);
        out.put("message", "Registration submitted. Your account is pending admin approval.");
        out.put("user", sanitizeUser(user));
        return created(out);
    }

    private void addKycDoc(DatabaseState db, String tenantId, String customerId, String docType, String masked, String fileName, String dataUrl, String now) {
        Matcher m = DOC_DATA_URL.matcher(dataUrl);
        String mime = m.matches() ? m.group(1) : "image/jpeg";
        if ("image/jpg".equals(mime)) mime = "image/jpeg";
        long bytes = m.matches() ? (m.group(2).length() * 3L) / 4L : 100000L;
        KycDocument doc = new KycDocument();
        doc.id = crypto.generateId("kyc");
        doc.tenantId = tenantId;
        doc.customerId = customerId;
        doc.docType = docType;
        doc.documentNumberMasked = masked;
        doc.fileName = (fileName.isEmpty() ? docType.toLowerCase() + ".jpg" : fileName).replaceAll("[^A-Za-z0-9._-]", "_");
        doc.mimeType = mime;
        doc.fileSizeBytes = bytes;
        doc.fileDataUrl = dataUrl;
        doc.status = "PENDING";
        doc.uploadedAt = now;
        db.kycDocuments.add(0, doc);
    }

    @PostMapping("/auth/refresh")
    public ResponseEntity<?> refresh(@RequestBody Map<String, Object> body) {
        String rt = str(body, "refreshToken");
        if (rt.isEmpty()) return error(400, "Refresh token is required.");
        DatabaseState db = store.getDb();
        String hash = crypto.sha256(rt);
        RefreshToken rec = db.refreshTokens.stream().filter(r -> hash.equals(r.tokenHash)).findFirst().orElse(null);
        if (rec == null || rec.revoked || Instant.parse(rec.expiresAt).isBefore(Instant.now())) {
            return error(401, "Refresh token is invalid or revoked.");
        }
        User user = db.users.stream().filter(u -> rec.userId.equals(u.id) && u.active).findFirst().orElse(null);
        if (user == null || !"APPROVED".equals(user.approvalStatus != null ? user.approvalStatus : "APPROVED")) {
            return error(401, "User not found or not approved.");
        }
        rec.revoked = true;
        List<Tenant> tenants = getAccessibleTenants(db, user.id);
        String activeTenantId = tenants.isEmpty() ? null : tenants.get(0).id;
        Map<String, Object> data = issueTokens(db, user, activeTenantId);
        store.saveDb(db);
        data.put("user", sanitizeUser(user));
        data.put("activeTenantId", activeTenantId);
        data.put("organizations", tenants);
        return ok(data);
    }

    @PostMapping("/auth/logout")
    public ResponseEntity<?> logout(@RequestBody(required = false) Map<String, Object> body) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        DatabaseState db = store.getDb();
        String rt = body != null ? str(body, "refreshToken") : "";
        if (!rt.isEmpty()) {
            String hash = crypto.sha256(rt);
            db.refreshTokens.stream()
                .filter(r -> hash.equals(r.tokenHash) && ctx.userId().equals(r.userId))
                .forEach(r -> r.revoked = true);
        } else {
            db.refreshTokens.stream()
                .filter(r -> ctx.userId().equals(r.userId))
                .forEach(r -> r.revoked = true);
        }
        store.saveDb(db);
        return okMessage("Signed out and refresh token revoked.");
    }

    @PostMapping("/auth/forgot-password")
    public ResponseEntity<?> forgotPassword(@RequestBody Map<String, Object> body) {
        String email = str(body, "email").toLowerCase();
        if (email.isEmpty()) return error(400, "Email is required.");
        DatabaseState db = store.getDb();
        User user = db.users.stream().filter(u -> email.equalsIgnoreCase(u.email) && u.active).findFirst().orElse(null);
        String devToken = null;
        if (user != null) {
            String raw = crypto.generateOpaqueToken();
            PasswordResetToken prt = new PasswordResetToken();
            prt.id = crypto.generateId("rst");
            prt.userId = user.id;
            prt.tokenHash = crypto.sha256(raw);
            prt.expiresAt = Instant.now().plusSeconds(1800).toString();
            prt.used = false;
            prt.createdAt = Instant.now().toString();
            db.passwordResetTokens.add(prt);
            store.saveDb(db);
            if (!"production".equalsIgnoreCase(System.getenv("SPRING_PROFILES_ACTIVE"))) {
                devToken = raw;
            }
        }
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("success", true);
        res.put("message", "If an account exists for this email, a password reset token has been generated.");
        if (devToken != null) res.put("data", Map.of("resetToken", devToken));
        return ResponseEntity.ok(res);
    }

    @PostMapping("/auth/reset-password")
    public ResponseEntity<?> resetPassword(@RequestBody Map<String, Object> body) {
        String token = str(body, "token");
        String newPwd = str(body, "newPassword");
        if (token.length() < 10 || newPwd.length() < 8) {
            return error(400, "Valid reset token and new password (min 8 chars) are required.");
        }
        DatabaseState db = store.getDb();
        String hash = crypto.sha256(token);
        PasswordResetToken rec = db.passwordResetTokens.stream()
            .filter(r -> hash.equals(r.tokenHash) && !r.used && Instant.parse(r.expiresAt).isAfter(Instant.now()))
            .findFirst()
            .orElse(null);
        if (rec == null) return error(400, "Reset token is invalid or has expired.");
        User user = db.users.stream().filter(u -> rec.userId.equals(u.id) && u.active).findFirst().orElse(null);
        if (user == null) return error(404, "User account not found.");
        user.passwordHash = crypto.hashPassword(newPwd);
        user.updatedAt = Instant.now().toString();
        rec.used = true;
        db.refreshTokens.stream().filter(rt -> user.id.equals(rt.userId)).forEach(rt -> rt.revoked = true);
        store.saveDb(db);
        return okMessage("Password updated successfully. Please sign in.");
    }

    @PostMapping("/auth/change-password")
    public ResponseEntity<?> changePassword(@RequestBody Map<String, Object> body) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String cur = str(body, "currentPassword");
        String next = str(body, "newPassword");
        if (cur.isEmpty() || next.length() < 8) {
            return error(400, "Current password and new password (min 8 chars) are required.");
        }
        DatabaseState db = store.getDb();
        User user = db.users.stream().filter(u -> ctx.userId().equals(u.id)).findFirst().orElse(null);
        if (user == null || !crypto.verifyPassword(cur, user.passwordHash)) {
            return error(401, "Current password is incorrect.");
        }
        user.passwordHash = crypto.hashPassword(next);
        user.updatedAt = Instant.now().toString();
        store.saveDb(db);
        return okMessage("Password changed successfully.");
    }

    @GetMapping("/auth/me")
    public ResponseEntity<?> me() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        DatabaseState db = store.getDb();
        User user = db.users.stream().filter(u -> ctx.userId().equals(u.id)).findFirst().orElseThrow();
        List<Tenant> tenants = getAccessibleTenants(db, user.id);
        return ok(Map.of(
            "user", sanitizeUser(user),
            "activeTenantId", ctx.activeTenantId(),
            "organizations", tenants
        ));
    }
}
