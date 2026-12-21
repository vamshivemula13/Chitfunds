package com.chitconnect.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Date;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class CryptoService {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final HexFormat HEX = HexFormat.of();

    private final SecretKey jwtKey;
    private final String runtimeWebhookSecret;
    private final String razorpayKeyId;
    private final String razorpayKeySecret;
    private final long accessTtlSeconds;

    public CryptoService(
        @Value("${chitconnect.jwt.secret:}") String jwtSecret,
        @Value("${chitconnect.jwt.access-ttl-seconds:3600}") long accessTtlSeconds,
        @Value("${chitconnect.payments.razorpay-key-id:}") String razorpayKeyId,
        @Value("${chitconnect.payments.razorpay-key-secret:}") String razorpayKeySecret,
        @Value("${chitconnect.payments.webhook-secret:}") String webhookSecret
    ) {
        byte[] keyBytes;
        if (jwtSecret != null && jwtSecret.length() >= 32) {
            keyBytes = jwtSecret.getBytes(StandardCharsets.UTF_8);
        } else {
            keyBytes = new byte[32];
            RANDOM.nextBytes(keyBytes);
        }
        this.jwtKey = Keys.hmacShaKeyFor(keyBytes);
        this.accessTtlSeconds = accessTtlSeconds;
        this.razorpayKeyId = razorpayKeyId != null ? razorpayKeyId.trim() : "";
        this.razorpayKeySecret = razorpayKeySecret != null ? razorpayKeySecret.trim() : "";
        if (webhookSecret != null && webhookSecret.trim().length() >= 8) {
            this.runtimeWebhookSecret = webhookSecret.trim();
        } else {
            byte[] wb = new byte[24];
            RANDOM.nextBytes(wb);
            this.runtimeWebhookSecret = HEX.formatHex(wb);
        }
    }

    public String generateId(String prefix) {
        byte[] b = new byte[6];
        RANDOM.nextBytes(b);
        return prefix + "_" + HEX.formatHex(b);
    }

    public String generateOpaqueToken() {
        byte[] b = new byte[32];
        RANDOM.nextBytes(b);
        return HEX.formatHex(b);
    }

    public String hashPassword(String password) {
        try {
            byte[] salt = new byte[16];
            RANDOM.nextBytes(salt);
            PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), salt, 65536, 256);
            byte[] hash = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
            return HEX.formatHex(salt) + ":" + HEX.formatHex(hash);
        } catch (Exception e) {
            throw new IllegalStateException("Password hashing failed", e);
        }
    }

    public boolean verifyPassword(String password, String storedHash) {
        try {
            if (storedHash == null) return false;
            String[] parts = storedHash.split(":");
            if (parts.length != 2) return false;
            byte[] salt = HEX.parseHex(parts[0]);
            byte[] expected = HEX.parseHex(parts[1]);
            PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), salt, 65536, expected.length * 8);
            byte[] actual = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
            return MessageDigest.isEqual(actual, expected);
        } catch (Exception e) {
            return false;
        }
    }

    public String sha256(String value) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HEX.formatHex(md.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    public String signAccessToken(String userId, String email, String role, String tenantId) {
        Instant now = Instant.now();
        return Jwts.builder()
            .subject(userId)
            .claim("email", email)
            .claim("role", role)
            .claim("tenantId", tenantId)
            .issuedAt(Date.from(now))
            .expiration(Date.from(now.plusSeconds(accessTtlSeconds)))
            .signWith(jwtKey)
            .compact();
    }

    public Claims verifyAccessToken(String token) {
        try {
            return Jwts.parser().verifyWith(jwtKey).build().parseSignedClaims(token).getPayload();
        } catch (Exception e) {
            return null;
        }
    }

    public boolean isLiveRazorpayConfigured() {
        return !razorpayKeyId.isEmpty() && !razorpayKeySecret.isEmpty();
    }

    public String getRazorpayKeyId() {
        return razorpayKeyId;
    }

    public String getRazorpayKeySecret() {
        return razorpayKeySecret;
    }

    public String hmacSha256(String payload, String secret) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return HEX.formatHex(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    public String signGatewaySignature(String orderId, String paymentId) {
        String secret = isLiveRazorpayConfigured() ? razorpayKeySecret : runtimeWebhookSecret;
        return hmacSha256(orderId + "|" + paymentId, secret);
    }

    public boolean verifyGatewaySignature(String orderId, String paymentId, String signature) {
        if (signature == null || signature.isEmpty()) return false;
        String expected = signGatewaySignature(orderId, paymentId);
        return MessageDigest.isEqual(
            expected.getBytes(StandardCharsets.UTF_8),
            signature.getBytes(StandardCharsets.UTF_8)
        );
    }

    public String signWebhookBody(String rawBody) {
        return hmacSha256(rawBody, runtimeWebhookSecret);
    }

    public boolean verifyWebhookBody(String rawBody, String signature) {
        if (signature == null || signature.isEmpty()) return false;
        String expected = signWebhookBody(rawBody);
        return MessageDigest.isEqual(
            expected.getBytes(StandardCharsets.UTF_8),
            signature.getBytes(StandardCharsets.UTF_8)
        );
    }

    public String maskIdentifier(String value, int keepLast) {
        if (value == null) return "";
        String clean = value.replaceAll("\\s+", "");
        if (clean.length() <= keepLast) return "*".repeat(clean.length());
        int stars = Math.max(4, clean.length() - keepLast);
        return "*".repeat(stars) + clean.substring(clean.length() - keepLast);
    }

    public String normalizePhone(String phone) {
        if (phone == null) return "";
        String digits = phone.replaceAll("\\D", "");
        return digits.length() > 10 ? digits.substring(digits.length() - 10) : digits;
    }
}
