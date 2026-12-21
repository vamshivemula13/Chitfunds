package com.chitconnect;

import static org.hamcrest.Matchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.chitconnect.security.CryptoService;
import com.chitconnect.service.StateStoreService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@SpringBootTest
@AutoConfigureMockMvc
class ChitConnectApiTests {
    @Autowired
    private MockMvc mvc;

    @Autowired
    private StateStoreService store;

    @Autowired
    private CryptoService crypto;

    private final ObjectMapper mapper = new ObjectMapper();
    private static final String SAMPLE_IMG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

    @BeforeEach
    void setup() {
        store.resetForTests();
    }

    private JsonNode postJson(String url, Object body, String token, String tenantId, int expectedStatus) throws Exception {
        var req = post(url)
            .contentType(MediaType.APPLICATION_JSON)
            .content(mapper.writeValueAsString(body));
        if (token != null) req.header("Authorization", "Bearer " + token);
        if (tenantId != null) req.header("X-Tenant-Id", tenantId);
        MvcResult res = mvc.perform(req).andExpect(status().is(expectedStatus)).andReturn();
        return mapper.readTree(res.getResponse().getContentAsString());
    }

    private Map<String, Object> adminPayload(String email, String phone, String orgName) {
        return Map.ofEntries(
            Map.entry("fullName", "Organizer " + orgName),
            Map.entry("email", email),
            Map.entry("phone", phone),
            Map.entry("password", "AdminPass@2026"),
            Map.entry("organizationName", orgName),
            Map.entry("legalName", orgName + " Pvt Ltd"),
            Map.entry("foremanRegistrationNo", "TG-REG-2026-001"),
            Map.entry("gstin", "36AABCD1234E1Z5"),
            Map.entry("address", "Ameerpet Main Road"),
            Map.entry("city", "Hyderabad"),
            Map.entry("district", "Hyderabad"),
            Map.entry("pincode", "500038"),
            Map.entry("bankName", "SBI"),
            Map.entry("bankAccountNumber", "123456789012"),
            Map.entry("ifscCode", "SBIN0001234")
        );
    }

    @Test
    void fullMultiTenantApprovalChitAndPaymentFlow() throws Exception {
        // 1. Health check
        mvc.perform(get("/api/v1/health"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status", is("UP")));

        // 2. Register Admin A & Admin B with full statutory/bank details
        JsonNode regA = postJson("/api/v1/auth/register-admin", adminPayload("admina@chits.in", "9848000001", "Lakshmi Chits"), null, null, 201);
        String tokenA = regA.get("data").get("accessToken").asText();
        String tenantA = regA.get("data").get("activeTenantId").asText();

        JsonNode regB = postJson("/api/v1/auth/register-admin", adminPayload("adminb@chits.in", "9848000002", "Kakatiya Chits"), null, null, 201);
        String tokenB = regB.get("data").get("accessToken").asText();
        String tenantB = regB.get("data").get("activeTenantId").asText();

        // 3. Cross-tenant header spoofing must fail with 403
        mvc.perform(get("/api/v1/customers")
                .header("Authorization", "Bearer " + tokenA)
                .header("X-Tenant-Id", tenantB))
            .andExpect(status().isForbidden());

        // 4. Customer registration requires photo + both Aadhaar sides, and blocks login until approved
        postJson("/api/v1/auth/register-customer", Map.ofEntries(
            Map.entry("fullName", "Priya Reddy"),
            Map.entry("phone", "9848011223"),
            Map.entry("password", "CustPass@2026"),
            Map.entry("tenantId", tenantA),
            Map.entry("photoDataUrl", SAMPLE_IMG),
            Map.entry("photoFileName", "photo.png"),
            Map.entry("identityDocType", "AADHAAR"),
            Map.entry("documentNumber", "123456789012"),
            Map.entry("aadhaarFrontDataUrl", SAMPLE_IMG),
            Map.entry("aadhaarFrontFileName", "front.png"),
            Map.entry("aadhaarBackDataUrl", SAMPLE_IMG),
            Map.entry("aadhaarBackFileName", "back.png")
        ), null, null, 201);

        // Pending login blocked
        postJson("/api/v1/auth/login", Map.of("identifier", "9848011223", "password", "CustPass@2026"), null, null, 403);

        // Admin A inspects pending registration and approves
        MvcResult regsRes = mvc.perform(get("/api/v1/customers/registrations").header("Authorization", "Bearer " + tokenA))
            .andExpect(status().isOk())
            .andReturn();
        String custId = mapper.readTree(regsRes.getResponse().getContentAsString()).get("data").get(0).get("id").asText();

        mvc.perform(patch("/api/v1/customers/" + custId + "/approval")
                .header("Authorization", "Bearer " + tokenA)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"APPROVED\"}"))
            .andExpect(status().isOk());

        // Now approved customer can sign in with phone number
        JsonNode custLogin = postJson("/api/v1/auth/login", Map.of("identifier", "9848011223", "password", "CustPass@2026"), null, null, 200);
        String tokenCust = custLogin.get("data").get("accessToken").asText();

        // 5. Create Chit Group, enroll customer, pay installment via Razorpay sandbox + webhook, request next-month funds
        JsonNode grp = postJson("/api/v1/chit-groups", Map.of(
            "name", "Hyderabad 1L Series",
            "groupCode", "HYD-1L",
            "chitValueRupees", 100000,
            "memberCount", 20,
            "durationMonths", 20,
            "monthlyInstallmentRupees", 5000,
            "startDate", "2026-12-01",
            "dividendEnabled", true
        ), tokenA, null, 201);
        String groupId = grp.get("data").get("id").asText();

        postJson("/api/v1/chit-groups/" + groupId + "/enroll", Map.of("customerId", custId), tokenA, null, 201);

        // Customer requests next-month funds
        postJson("/api/v1/fund-requests", Map.of(
            "groupId", groupId,
            "targetMonth", 2,
            "requestedAmountRupees", 100000,
            "urgency", "URGENT",
            "reason", "Medical requirement next month"
        ), tokenCust, null, 201);

        // Admin A sees fund request; Admin B cannot
        mvc.perform(get("/api/v1/fund-requests").header("Authorization", "Bearer " + tokenA))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.data", hasSize(1)))
            .andExpect(jsonPath("$.data[0].customerName", is("Priya Reddy")));
        mvc.perform(get("/api/v1/fund-requests").header("Authorization", "Bearer " + tokenB))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.data", hasSize(0)));

        // Customer creates payment order & verifies HMAC signature
        MvcResult instRes = mvc.perform(get("/api/v1/installments").header("Authorization", "Bearer " + tokenCust))
            .andExpect(status().isOk())
            .andReturn();
        String instId = mapper.readTree(instRes.getResponse().getContentAsString()).get("data").get(0).get("id").asText();

        JsonNode ord = postJson("/api/v1/payments/orders", Map.of("installmentId", instId), tokenCust, null, 201);
        String orderId = ord.get("data").get("order").get("orderId").asText();
        String payId = "pay_java_001";
        String sig = crypto.signGatewaySignature(orderId, payId);
        postJson("/api/v1/payments/verify", Map.of("orderId", orderId, "gatewayPaymentId", payId, "signature", sig), tokenCust, null, 200);

        // Accounting trial balance stays balanced
        mvc.perform(get("/api/v1/accounting/overview").header("Authorization", "Bearer " + tokenA))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.data.trialBalance.balanced", is(true)));
    }
}
