package com.chitconnect.security;

import java.util.List;

/**
 * Server-derived TenantContext holder.
 * Populated exclusively from authenticated JWT claims verified against tenant_users membership.
 */
public final class TenantContext {
    public record AuthSessionContext(
        String userId,
        String email,
        String fullName,
        String role,
        String activeTenantId,
        List<String> accessibleTenantIds
    ) {}

    private static final ThreadLocal<AuthSessionContext> CURRENT = new ThreadLocal<>();

    private TenantContext() {}

    public static void set(AuthSessionContext ctx) {
        CURRENT.set(ctx);
    }

    public static AuthSessionContext get() {
        return CURRENT.get();
    }

    public static void clear() {
        CURRENT.remove();
    }
}
