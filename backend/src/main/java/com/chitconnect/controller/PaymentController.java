package com.chitconnect.controller;

import static com.chitconnect.controller.ApiSupport.*;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.CryptoService;
import com.chitconnect.security.TenantContext;
import com.chitconnect.service.AccountingService;
import com.chitconnect.service.StateStoreService;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class PaymentController {
    private final StateStoreService store;
    private final CryptoService crypto;
    private final AccountingService accounting;
    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient http = HttpClient.newHttpClient();

    public PaymentController(StateStoreService store, CryptoService crypto, AccountingService accounting) {
        this.store = store;
        this.crypto = crypto;
        this.accounting = accounting;
    }

    @PostMapping("/collections/cash")
    public ResponseEntity<?> collectCash(@RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String instId = str(body, "installmentId");
        double amountRupees = num(body, "amountRupees", 0);
        String paymentDate = str(body, "paymentDate");
        if (instId.isEmpty() || amountRupees <= 0 || !paymentDate.matches("^\\d{4}-\\d{2}-\\d{2}$")) {
            return error(400, "Valid installmentId, amount, and date required.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        MemberInstallment inst = db.memberInstallments.stream().filter(i -> instId.equals(i.id) && tid.equals(i.tenantId)).findFirst().orElse(null);
        if (inst == null) return error(404, "Installment not found.");
        if ("PAID".equals(inst.status)) return error(409, "Installment is already fully paid.");
        long remaining = inst.netDuePaise - inst.paidPaise;
        long amountPaise = toPaise(amountRupees);
        if (amountPaise > remaining) return error(400, "Payment exceeds pending installment balance.");

        ChitGroup grp = db.chitGroups.stream().filter(g -> inst.groupId.equals(g.id)).findFirst().orElseThrow();
        CustomerProfile cust = db.customerProfiles.stream().filter(c -> inst.customerId.equals(c.id)).findFirst().orElseThrow();

        String payId = crypto.generateId("pay");
        String recId = crypto.generateId("rec");
        String refNo = str(body, "referenceNo").isEmpty() ? "CASH-" + (System.currentTimeMillis() % 1000000) : str(body, "referenceNo");
        JournalEntry je = accounting.postJournalEntry(db, tid, paymentDate,
            "Cash collection · " + grp.groupCode + " Month " + inst.monthNumber + " · " + cust.fullName,
            "PAYMENT", payId, ctx.userId(),
            List.of(
                new AccountingService.LineInput("1000", amountPaise, 0, "Cash counter receipt"),
                new AccountingService.LineInput("2000", 0, amountPaise, "Ticket #" + inst.ticketNumber)
            ));

        Payment pay = new Payment();
        pay.id = payId;
        pay.tenantId = tid;
        pay.groupId = grp.id;
        pay.installmentId = inst.id;
        pay.memberId = inst.memberId;
        pay.customerId = inst.customerId;
        pay.userId = inst.userId;
        pay.amountPaise = amountPaise;
        pay.mode = "CASH";
        pay.status = "VERIFIED";
        pay.paymentDate = paymentDate;
        pay.referenceNo = refNo;
        pay.remarks = str(body, "remarks").isEmpty() ? "Cash counter collection" : str(body, "remarks");
        pay.recordedByUserId = ctx.userId();
        pay.receiptId = recId;
        pay.journalEntryId = je.id;
        pay.createdAt = Instant.now().toString();
        db.payments.add(0, pay);

        Receipt rec = new Receipt();
        rec.id = recId;
        rec.tenantId = tid;
        rec.receiptNumber = store.nextReceiptNumber(db, tid);
        rec.paymentId = payId;
        rec.groupId = grp.id;
        rec.groupCode = grp.groupCode;
        rec.groupName = grp.name;
        rec.customerId = cust.id;
        rec.customerName = cust.fullName;
        rec.ticketNumber = inst.ticketNumber;
        rec.monthNumber = inst.monthNumber;
        rec.amountPaise = amountPaise;
        rec.mode = "CASH";
        rec.paymentDate = paymentDate;
        rec.referenceNo = refNo;
        rec.status = "ISSUED";
        rec.issuedAt = Instant.now().toString();
        db.receipts.add(0, rec);

        inst.paidPaise += amountPaise;
        inst.status = inst.paidPaise >= inst.netDuePaise ? "PAID" : "PARTIAL";
        inst.paidAt = Instant.now().toString();

        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "CASH_COLLECTION_POSTED", "PAYMENT", payId, "Receipt " + rec.receiptNumber);
        store.saveDb(db);
        return created(Map.of("payment", pay, "receipt", rec, "journalEntry", je));
    }

    @PostMapping("/payments/orders")
    public ResponseEntity<?> createOrder(@RequestBody Map<String, Object> body) {
        String instId = str(body, "installmentId");
        if (instId.isEmpty()) return error(400, "Installment ID is required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        MemberInstallment inst = db.memberInstallments.stream().filter(i -> instId.equals(i.id) && tid.equals(i.tenantId)).findFirst().orElse(null);
        if (inst == null) return error(404, "Installment not found.");
        if ("CUSTOMER".equals(ctx.role()) && !ctx.userId().equals(inst.userId)) {
            return error(403, "Forbidden: Cannot pay another customer installment.");
        }
        if ("PAID".equals(inst.status)) return error(409, "Installment is already paid.");
        long amountPaise = inst.netDuePaise - inst.paidPaise;

        if (crypto.isLiveRazorpayConfigured()) {
            try {
                String auth = Base64.getEncoder().encodeToString((crypto.getRazorpayKeyId() + ":" + crypto.getRazorpayKeySecret()).getBytes(StandardCharsets.UTF_8));
                String payload = mapper.writeValueAsString(Map.of(
                    "amount", amountPaise,
                    "currency", "INR",
                    "receipt", (inst.id + "_" + System.currentTimeMillis()).substring(0, Math.min(40, (inst.id + "_" + System.currentTimeMillis()).length())),
                    "notes", Map.of("tenantId", tid, "installmentId", inst.id, "userId", inst.userId)
                ));
                HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.razorpay.com/v1/orders"))
                    .header("Authorization", "Basic " + auth)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(payload))
                    .build();
                HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
                Map<?, ?> rzpJson = mapper.readValue(res.body(), Map.class);
                if (res.statusCode() < 200 || res.statusCode() >= 300 || rzpJson.get("id") == null) {
                    return error(502, "Failed to create Razorpay order.");
                }
                PaymentGatewayTransaction tx = new PaymentGatewayTransaction();
                tx.id = crypto.generateId("gtx");
                tx.tenantId = tid;
                tx.installmentId = inst.id;
                tx.userId = inst.userId;
                tx.provider = "RAZORPAY";
                tx.orderId = String.valueOf(rzpJson.get("id"));
                tx.amountPaise = amountPaise;
                tx.createdAt = Instant.now().toString();
                tx.updatedAt = tx.createdAt;
                db.gatewayTransactions.add(0, tx);
                store.saveDb(db);
                User usr = db.users.stream().filter(u -> ctx.userId().equals(u.id)).findFirst().orElse(null);
                return created(Map.of(
                    "mode", "RAZORPAY_LIVE",
                    "keyId", crypto.getRazorpayKeyId(),
                    "order", tx,
                    "prefill", Map.of("name", usr != null ? usr.fullName : "", "email", usr != null ? usr.email : "", "contact", usr != null ? usr.phone : "")
                ));
            } catch (Exception e) {
                return error(502, "Unable to reach Razorpay Orders API.");
            }
        }

        String orderId = "order_sbx_" + crypto.generateId("o");
        PaymentGatewayTransaction tx = new PaymentGatewayTransaction();
        tx.id = crypto.generateId("gtx");
        tx.tenantId = tid;
        tx.installmentId = inst.id;
        tx.userId = inst.userId;
        tx.provider = "RAZORPAY_SANDBOX";
        tx.orderId = orderId;
        tx.amountPaise = amountPaise;
        tx.createdAt = Instant.now().toString();
        tx.updatedAt = tx.createdAt;
        db.gatewayTransactions.add(0, tx);
        store.saveDb(db);
        String sbxPayId = "pay_sbx_" + crypto.generateId("p");
        return created(Map.of(
            "mode", "RAZORPAY_SANDBOX",
            "order", tx,
            "sandboxCheckout", Map.of(
                "provider", "RAZORPAY_SANDBOX",
                "suggestedPaymentId", sbxPayId,
                "validTestSignature", crypto.signGatewaySignature(orderId, sbxPayId),
                "note", "Sandbox adapter active — no real funds are charged."
            )
        ));
    }

    @PostMapping("/payments/verify")
    public ResponseEntity<?> verifyPayment(@RequestBody Map<String, Object> body) {
        String orderId = str(body, "orderId");
        String payId = str(body, "gatewayPaymentId");
        String sig = str(body, "signature");
        boolean simFail = boolVal(body, "simulateFailure", false);
        if (orderId.length() < 4 || payId.length() < 4 || sig.length() < 4) {
            return error(400, "Payment verification fields required.");
        }
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        PaymentGatewayTransaction tx = db.gatewayTransactions.stream().filter(t -> orderId.equals(t.orderId) && tid.equals(t.tenantId)).findFirst().orElse(null);
        if (tx == null) return error(404, "Payment order not found.");
        if ("CUSTOMER".equals(ctx.role()) && !ctx.userId().equals(tx.userId)) {
            return error(403, "Forbidden: Order belongs to another user.");
        }
        if ("PAID".equals(tx.status)) return error(409, "Order already verified and settled.");

        if (simFail) {
            tx.status = "FAILED";
            tx.updatedAt = Instant.now().toString();
            MemberInstallment inst = db.memberInstallments.stream().filter(i -> tx.installmentId.equals(i.id)).findFirst().orElse(null);
            Payment failed = new Payment();
            failed.id = crypto.generateId("pay");
            failed.tenantId = tid;
            failed.groupId = inst != null ? inst.groupId : "";
            failed.installmentId = tx.installmentId;
            failed.memberId = inst != null ? inst.memberId : "";
            failed.customerId = inst != null ? inst.customerId : "";
            failed.userId = tx.userId;
            failed.amountPaise = tx.amountPaise;
            failed.mode = "ONLINE_UPI";
            failed.status = "FAILED";
            failed.paymentDate = LocalDate.now().toString();
            failed.referenceNo = payId;
            failed.remarks = "Simulated sandbox failure — no receipt issued";
            failed.recordedByUserId = ctx.userId();
            failed.gatewayOrderId = tx.orderId;
            failed.gatewayPaymentId = payId;
            failed.createdAt = Instant.now().toString();
            db.payments.add(0, failed);
            store.saveDb(db);
            return errorData(400, "Payment failed at gateway. No receipt was issued.", Map.of("payment", failed));
        }

        if (!crypto.verifyGatewaySignature(tx.orderId, payId, sig)) {
            return error(400, "Invalid payment signature. Verification rejected.");
        }
        Map<String, Object> settled = settleOrder(db, tx, payId, ctx.userId(), ctx.fullName(), ctx.role());
        if (settled == null) return error(409, "Installment already paid.");
        store.saveDb(db);
        return ok(settled);
    }

    @PostMapping("/payments/webhook")
    public ResponseEntity<?> webhook(
        @RequestHeader(value = "x-razorpay-signature", required = false) String sig,
        @RequestHeader(value = "x-razorpay-event-id", required = false) String headerEventId,
        @RequestBody String rawBody
    ) {
        if (!crypto.verifyWebhookBody(rawBody, sig)) {
            return error(401, "Invalid webhook signature rejected.");
        }
        try {
            Map<?, ?> body = mapper.readValue(rawBody, Map.class);
            String eventId = (headerEventId != null && !headerEventId.isBlank())
                ? headerEventId
                : (body.get("eventId") != null ? String.valueOf(body.get("eventId")) : "");
            String orderId = "";
            if (body.get("payload") instanceof Map<?, ?> p && p.get("payment") instanceof Map<?, ?> pm && pm.get("entity") instanceof Map<?, ?> ent && ent.get("order_id") != null) {
                orderId = String.valueOf(ent.get("order_id"));
            } else if (body.get("orderId") != null) {
                orderId = String.valueOf(body.get("orderId"));
            }
            String eventType = body.get("event") != null ? String.valueOf(body.get("event"))
                : (body.get("eventType") != null ? String.valueOf(body.get("eventType")) : "payment.captured");
            if (eventId.isEmpty() || orderId.isEmpty()) {
                return error(400, "eventId and orderId required.");
            }
            DatabaseState db = store.getDb();
            if (db.webhookEvents.stream().anyMatch(w -> eventId.equals(w.eventId))) {
                return ResponseEntity.ok(Map.of("success", true, "idempotentDuplicate", true, "message", "Event already processed."));
            }
            final String oid = orderId;
            PaymentGatewayTransaction tx = db.gatewayTransactions.stream().filter(t -> oid.equals(t.orderId)).findFirst().orElse(null);
            if (tx != null && "CREATED".equals(tx.status) && "payment.captured".equals(eventType)) {
                String payId = "pay_wh_" + crypto.generateId("p");
                if (body.get("payload") instanceof Map<?, ?> p && p.get("payment") instanceof Map<?, ?> pm && pm.get("entity") instanceof Map<?, ?> ent && ent.get("id") != null) {
                    payId = String.valueOf(ent.get("id"));
                }
                User usr = db.users.stream().filter(u -> tx.userId.equals(u.id)).findFirst().orElse(null);
                settleOrder(db, tx, payId, tx.userId, usr != null ? usr.fullName : "Razorpay Webhook", "CUSTOMER");
            }
            PaymentWebhookEvent whe = new PaymentWebhookEvent();
            whe.id = crypto.generateId("whe");
            whe.eventId = eventId;
            whe.provider = tx != null ? tx.provider : "RAZORPAY";
            whe.eventType = eventType;
            whe.orderId = orderId;
            whe.signatureValid = true;
            whe.processedAt = Instant.now().toString();
            whe.payloadSummary = eventType + " for " + orderId;
            db.webhookEvents.add(0, whe);
            store.saveDb(db);
            return ResponseEntity.ok(Map.of("success", true, "idempotentDuplicate", false, "message", "Webhook processed and logged."));
        } catch (Exception e) {
            return error(400, "Invalid webhook payload.");
        }
    }

    private Map<String, Object> settleOrder(DatabaseState db, PaymentGatewayTransaction tx, String gatewayPaymentId, String actorId, String actorName, String actorRole) {
        String tid = tx.tenantId;
        MemberInstallment inst = db.memberInstallments.stream().filter(i -> tx.installmentId.equals(i.id) && tid.equals(i.tenantId)).findFirst().orElse(null);
        if (inst == null || "PAID".equals(inst.status)) return null;
        ChitGroup grp = db.chitGroups.stream().filter(g -> inst.groupId.equals(g.id)).findFirst().orElseThrow();
        CustomerProfile cust = db.customerProfiles.stream().filter(c -> inst.customerId.equals(c.id)).findFirst().orElseThrow();
        String payDate = LocalDate.now().toString();
        String payId = crypto.generateId("pay");
        String recId = crypto.generateId("rec");

        JournalEntry je = accounting.postJournalEntry(db, tid, payDate,
            "Online payment · " + grp.groupCode + " Month " + inst.monthNumber + " · " + cust.fullName,
            "PAYMENT", payId, actorId,
            List.of(
                new AccountingService.LineInput("1010", tx.amountPaise, 0, "Razorpay settlement"),
                new AccountingService.LineInput("2000", 0, tx.amountPaise, "Ticket #" + inst.ticketNumber)
            ));

        Payment p = new Payment();
        p.id = payId;
        p.tenantId = tid;
        p.groupId = grp.id;
        p.installmentId = inst.id;
        p.memberId = inst.memberId;
        p.customerId = inst.customerId;
        p.userId = inst.userId;
        p.amountPaise = tx.amountPaise;
        p.mode = "ONLINE_UPI";
        p.status = "VERIFIED";
        p.paymentDate = payDate;
        p.referenceNo = gatewayPaymentId;
        p.remarks = "RAZORPAY".equals(tx.provider) ? "Verified Razorpay payment" : "Verified online payment (sandbox)";
        p.recordedByUserId = actorId;
        p.receiptId = recId;
        p.gatewayOrderId = tx.orderId;
        p.gatewayPaymentId = gatewayPaymentId;
        p.journalEntryId = je.id;
        p.createdAt = Instant.now().toString();
        db.payments.add(0, p);

        Receipt rec = new Receipt();
        rec.id = recId;
        rec.tenantId = tid;
        rec.receiptNumber = store.nextReceiptNumber(db, tid);
        rec.paymentId = payId;
        rec.groupId = grp.id;
        rec.groupCode = grp.groupCode;
        rec.groupName = grp.name;
        rec.customerId = cust.id;
        rec.customerName = cust.fullName;
        rec.ticketNumber = inst.ticketNumber;
        rec.monthNumber = inst.monthNumber;
        rec.amountPaise = tx.amountPaise;
        rec.mode = "ONLINE_UPI";
        rec.paymentDate = payDate;
        rec.referenceNo = gatewayPaymentId;
        rec.status = "ISSUED";
        rec.issuedAt = Instant.now().toString();
        db.receipts.add(0, rec);

        tx.status = "PAID";
        tx.gatewayPaymentId = gatewayPaymentId;
        tx.signatureVerified = true;
        tx.paymentId = payId;
        tx.updatedAt = Instant.now().toString();

        inst.paidPaise += tx.amountPaise;
        inst.status = inst.paidPaise >= inst.netDuePaise ? "PAID" : "PARTIAL";
        inst.paidAt = Instant.now().toString();

        store.addAuditLog(db, tid, actorId, actorName, actorRole, "ONLINE_PAYMENT_VERIFIED", "PAYMENT", payId, "Verified order " + tx.orderId);
        return Map.of("payment", p, "receipt", rec, "transaction", tx);
    }

    @PostMapping("/payments/{id}/reverse")
    public ResponseEntity<?> reversePayment(@PathVariable String id, @RequestBody Map<String, Object> body) {
        if (!isAdmin()) return error(403, "Forbidden: ADMIN role required.");
        String reason = str(body, "reason");
        if (reason.length() < 5) return error(400, "A reversal reason (min 5 characters) is required.");
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        Payment orig = db.payments.stream().filter(p -> id.equals(p.id) && tid.equals(p.tenantId)).findFirst().orElse(null);
        if (orig == null) return error(404, "Payment not found.");
        if (!"VERIFIED".equals(orig.status)) return error(409, "Only verified payments can be reversed.");
        orig.status = "REVERSED";
        orig.reversalReason = reason;
        db.receipts.stream().filter(r -> orig.id.equals(r.paymentId)).forEach(r -> r.status = "REVERSED");
        MemberInstallment inst = db.memberInstallments.stream().filter(i -> orig.installmentId.equals(i.id)).findFirst().orElse(null);
        if (inst != null) {
            inst.paidPaise = Math.max(0, inst.paidPaise - orig.amountPaise);
            inst.status = inst.paidPaise == 0 ? "DUE" : "PARTIAL";
        }
        String accCode = "CASH".equals(orig.mode) ? "1000" : "1010";
        JournalEntry je = accounting.postJournalEntry(db, tid, LocalDate.now().toString(),
            "Reversal of " + orig.referenceNo + ": " + reason, "REVERSAL", orig.id, ctx.userId(),
            List.of(
                new AccountingService.LineInput("2000", orig.amountPaise, 0, "Reversal"),
                new AccountingService.LineInput(accCode, 0, orig.amountPaise, reason)
            ));
        store.addAuditLog(db, tid, ctx.userId(), ctx.fullName(), "ADMIN", "PAYMENT_REVERSED", "PAYMENT", orig.id, reason);
        store.saveDb(db);
        return ok(Map.of("payment", orig, "reversalJournal", je));
    }

    @GetMapping("/payments")
    public ResponseEntity<?> listPayments() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        List<Map<String, Object>> out = db.payments.stream()
            .filter(p -> tid.equals(p.tenantId))
            .filter(p -> !"CUSTOMER".equals(ctx.role()) || ctx.userId().equals(p.userId))
            .map(p -> {
                CustomerProfile cp = db.customerProfiles.stream().filter(c -> p.customerId.equals(c.id)).findFirst().orElse(null);
                ChitGroup grp = db.chitGroups.stream().filter(g -> p.groupId.equals(g.id)).findFirst().orElse(null);
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", p.id);
                m.put("amountPaise", p.amountPaise);
                m.put("mode", p.mode);
                m.put("status", p.status);
                m.put("paymentDate", p.paymentDate);
                m.put("referenceNo", p.referenceNo);
                m.put("customerName", cp != null ? cp.fullName : "Member");
                m.put("groupCode", grp != null ? grp.groupCode : "");
                return m;
            })
            .toList();
        return ok(out);
    }

    @GetMapping("/receipts")
    public ResponseEntity<?> listReceipts() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        Set<String> myPayIds = new HashSet<>();
        if ("CUSTOMER".equals(ctx.role())) {
            db.payments.stream().filter(p -> tid.equals(p.tenantId) && ctx.userId().equals(p.userId)).forEach(p -> myPayIds.add(p.id));
        }
        return ok(db.receipts.stream().filter(r -> tid.equals(r.tenantId)).filter(r -> !"CUSTOMER".equals(ctx.role()) || myPayIds.contains(r.paymentId)).toList());
    }

    @GetMapping("/receipts/{id}")
    public ResponseEntity<?> getReceipt(@PathVariable String id) {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        String tid = ctx.activeTenantId();
        DatabaseState db = store.getDb();
        Receipt r = db.receipts.stream().filter(x -> id.equals(x.id) && tid.equals(x.tenantId)).findFirst().orElse(null);
        if (r == null) return error(404, "Receipt not found.");
        Tenant org = db.tenants.stream().filter(t -> tid.equals(t.id)).findFirst().orElse(null);
        return ok(Map.of("receipt", r, "organization", org));
    }
}
