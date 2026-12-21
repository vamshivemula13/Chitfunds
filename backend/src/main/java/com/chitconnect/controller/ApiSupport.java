package com.chitconnect.controller;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.TenantContext;
import java.util.*;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

public final class ApiSupport {
    private ApiSupport() {}

    public static ResponseEntity<Map<String, Object>> ok(Object data) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("data", data);
        return ResponseEntity.ok(body);
    }

    public static ResponseEntity<Map<String, Object>> created(Object data) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("data", data);
        return ResponseEntity.status(HttpStatus.CREATED).body(body);
    }

    public static ResponseEntity<Map<String, Object>> okMessage(String message) {
        return ResponseEntity.ok(Map.of("success", true, "message", message));
    }

    public static ResponseEntity<Map<String, Object>> error(int status, String message) {
        return ResponseEntity.status(status).body(Map.of("success", false, "message", message));
    }

    public static ResponseEntity<Map<String, Object>> errorData(int status, String message, Object data) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", false);
        body.put("message", message);
        body.put("data", data);
        return ResponseEntity.status(status).body(body);
    }

    public static boolean isAdmin() {
        TenantContext.AuthSessionContext ctx = TenantContext.get();
        return ctx != null && "ADMIN".equals(ctx.role());
    }

    public static List<Tenant> getAccessibleTenants(DatabaseState db, String userId) {
        Set<String> ids = new LinkedHashSet<>();
        for (TenantUser tu : db.tenantUsers) {
            if (userId.equals(tu.userId) && tu.active) ids.add(tu.tenantId);
        }
        return db.tenants.stream().filter(t -> ids.contains(t.id)).toList();
    }

    public static Map<String, Object> sanitizeUser(User u) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", u.id);
        m.put("email", u.email);
        m.put("fullName", u.fullName);
        m.put("phone", u.phone);
        m.put("role", u.role);
        m.put("avatarUrl", u.avatarUrl);
        m.put("approvalStatus", u.approvalStatus != null ? u.approvalStatus : "APPROVED");
        m.put("active", u.active);
        m.put("emailVerified", u.emailVerified);
        m.put("createdAt", u.createdAt);
        return m;
    }

    public static long toPaise(double rupees) {
        return Math.round(rupees * 100.0);
    }

    public static String str(Map<String, Object> body, String key) {
        Object v = body.get(key);
        return v == null ? "" : String.valueOf(v).trim();
    }

    public static double num(Map<String, Object> body, String key, double fallback) {
        Object v = body.get(key);
        if (v instanceof Number n) return n.doubleValue();
        if (v != null) {
            try { return Double.parseDouble(v.toString()); } catch (Exception ignored) {}
        }
        return fallback;
    }

    public static boolean boolVal(Map<String, Object> body, String key, boolean fallback) {
        Object v = body.get(key);
        if (v instanceof Boolean b) return b;
        return fallback;
    }

    public static ResponseEntity<byte[]> csvResponse(String filename, List<String> headers, List<List<String>> rows) {
        StringBuilder sb = new StringBuilder();
        sb.append(String.join(",", headers.stream().map(ApiSupport::csvEscape).toList())).append("\n");
        for (List<String> r : rows) {
            sb.append(String.join(",", r.stream().map(ApiSupport::csvEscape).toList())).append("\n");
        }
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
            .contentType(MediaType.parseMediaType("text/csv; charset=utf-8"))
            .body(sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    private static String csvEscape(String s) {
        if (s == null) return "";
        if (s.contains(",") || s.contains("\"") || s.contains("\n")) {
            return "\"" + s.replace("\"", "\"\"") + "\"";
        }
        return s;
    }
}
