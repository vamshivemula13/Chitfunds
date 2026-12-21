package com.chitconnect.security;

/**
 * Server-derived TenantContext holder.
 * Populated exclusively from authenticated JWT claims verified against tenant_users membership.
 * Never populated from unverified frontend parameters.
 */
public final class TenantContext {
    private static final ThreadLocal<Long> CURRENT_TENANT = new ThreadLocal<>();

    private TenantContext() {}

    public static void setTenantId(Long tenantId) {
        CURRENT_TENANT.set(tenantId);
    }

    public static Long getTenantId() {
        return CURRENT_TENANT.get();
    }

    public static void clear() {
        CURRENT_TENANT.remove();
    }
}
