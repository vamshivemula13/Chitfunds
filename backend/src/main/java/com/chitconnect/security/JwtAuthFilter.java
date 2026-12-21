package com.chitconnect.security;

import com.chitconnect.model.DomainModels.*;
import com.chitconnect.service.StateStoreService;
import io.jsonwebtoken.Claims;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
public class JwtAuthFilter extends OncePerRequestFilter {
    private final CryptoService crypto;
    private final StateStoreService store;

    public JwtAuthFilter(CryptoService crypto, StateStoreService store) {
        this.crypto = crypto;
        this.store = store;
    }

    @Override
    protected void doFilterInternal(
        HttpServletRequest req,
        HttpServletResponse res,
        FilterChain chain
    ) throws ServletException, IOException {
        try {
            String header = req.getHeader("Authorization");
            if (header != null && header.startsWith("Bearer ")) {
                String token = header.substring(7).trim();
                Claims claims = crypto.verifyAccessToken(token);
                if (claims != null) {
                    String userId = claims.getSubject();
                    DatabaseState db = store.getDb();
                    User user = db.users.stream()
                        .filter(u -> userId.equals(u.id) && u.active)
                        .findFirst()
                        .orElse(null);
                    if (user != null) {
                        String approval = user.approvalStatus != null ? user.approvalStatus : "APPROVED";
                        if (!"APPROVED".equals(approval)) {
                            res.setStatus(403);
                            res.setContentType("application/json");
                            res.getWriter().write("{\"success\":false,\"message\":\"Your account is pending or rejected by the organizer.\"}");
                            return;
                        }
                        List<String> accessibleIds = db.tenantUsers.stream()
                            .filter(tu -> user.id.equals(tu.userId) && tu.active)
                            .map(tu -> tu.tenantId)
                            .distinct()
                            .toList();
                        String headerTenant = req.getHeader("X-Tenant-Id");
                        if (headerTenant != null && !headerTenant.isBlank()) {
                            String trimmed = headerTenant.trim();
                            if (!accessibleIds.contains(trimmed)) {
                                res.setStatus(403);
                                res.setContentType("application/json");
                                res.getWriter().write("{\"success\":false,\"message\":\"Forbidden: You do not belong to the requested organization.\"}");
                                return;
                            }
                            TenantContext.set(new TenantContext.AuthSessionContext(
                                user.id, user.email, user.fullName, user.role, trimmed, accessibleIds
                            ));
                        } else {
                            String claimTenant = claims.get("tenantId", String.class);
                            String activeTenantId = (claimTenant != null && accessibleIds.contains(claimTenant))
                                ? claimTenant
                                : (accessibleIds.isEmpty() ? "" : accessibleIds.get(0));
                            TenantContext.set(new TenantContext.AuthSessionContext(
                                user.id, user.email, user.fullName, user.role, activeTenantId, accessibleIds
                            ));
                        }
                        var auth = new UsernamePasswordAuthenticationToken(
                            user.id,
                            null,
                            List.of(new SimpleGrantedAuthority("ROLE_" + user.role))
                        );
                        SecurityContextHolder.getContext().setAuthentication(auth);
                    }
                }
            }
            chain.doFilter(req, res);
        } finally {
            TenantContext.clear();
        }
    }
}
