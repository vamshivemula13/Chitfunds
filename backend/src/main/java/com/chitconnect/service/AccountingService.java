package com.chitconnect.service;

import com.chitconnect.accounting.JournalBalanceValidator;
import com.chitconnect.model.DomainModels.*;
import com.chitconnect.security.CryptoService;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import org.springframework.stereotype.Service;

@Service
public class AccountingService {
    private final CryptoService crypto;

    public AccountingService(CryptoService crypto) {
        this.crypto = crypto;
    }

    public record LineInput(String accountCode, long debitPaise, long creditPaise, String memo) {}

    public void ensureTenantAccounts(DatabaseState db, String tenantId) {
        boolean exists = db.accounts.stream().anyMatch(a -> tenantId.equals(a.tenantId));
        if (exists) return;
        Object[][] defaults = {
            {"1000", "Cash in Hand", "ASSET"},
            {"1010", "Bank Escrow & Settlement Account", "ASSET"},
            {"2000", "Chit Pool Liability (Subscriber Funds)", "LIABILITY"},
            {"2010", "Foreman Payouts Payable", "LIABILITY"},
            {"3000", "Organizer Equity & Working Capital", "EQUITY"},
            {"4000", "Foreman Commission Income", "INCOME"},
            {"4010", "Late Fee & Penalty Income", "INCOME"},
            {"5000", "Office Rent & Utilities", "EXPENSE"},
            {"5010", "Compliance, Legal & Audit Fees", "EXPENSE"},
            {"5020", "Operating & Software Expenses", "EXPENSE"},
        };
        for (Object[] row : defaults) {
            Account a = new Account();
            a.id = crypto.generateId("acc");
            a.tenantId = tenantId;
            a.code = (String) row[0];
            a.name = (String) row[1];
            a.type = (String) row[2];
            a.systemAccount = true;
            db.accounts.add(a);
        }
    }

    public JournalEntry postJournalEntry(
        DatabaseState db,
        String tenantId,
        String entryDate,
        String description,
        String referenceType,
        String referenceId,
        String createdByUserId,
        List<LineInput> inputs
    ) {
        ensureTenantAccounts(db, tenantId);
        List<JournalBalanceValidator.Line> validatorLines = inputs.stream()
            .map(i -> new JournalBalanceValidator.Line(
                i.accountCode(),
                BigDecimal.valueOf(i.debitPaise(), 2),
                BigDecimal.valueOf(i.creditPaise(), 2)
            ))
            .toList();
        JournalBalanceValidator.assertBalanced(validatorLines);

        long totalDebit = 0;
        long totalCredit = 0;
        List<JournalLine> lines = new ArrayList<>();
        for (LineInput in : inputs) {
            Account acc = db.accounts.stream()
                .filter(a -> tenantId.equals(a.tenantId) && in.accountCode().equals(a.code))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Unknown account code: " + in.accountCode()));
            JournalLine jl = new JournalLine();
            jl.id = crypto.generateId("jl");
            jl.accountId = acc.id;
            jl.accountCode = acc.code;
            jl.accountName = acc.name;
            jl.debitPaise = in.debitPaise();
            jl.creditPaise = in.creditPaise();
            jl.memo = in.memo();
            lines.add(jl);
            totalDebit += in.debitPaise();
            totalCredit += in.creditPaise();
        }

        long count = db.journalEntries.stream().filter(j -> tenantId.equals(j.tenantId)).count() + 1;
        JournalEntry je = new JournalEntry();
        je.id = crypto.generateId("je");
        je.tenantId = tenantId;
        je.entryNumber = String.format("JE-2026-%05d", count);
        je.entryDate = entryDate;
        je.description = description;
        je.referenceType = referenceType;
        je.referenceId = referenceId;
        je.posted = true;
        je.totalDebitPaise = totalDebit;
        je.totalCreditPaise = totalCredit;
        je.lines = lines;
        je.createdByUserId = createdByUserId;
        je.createdAt = Instant.now().toString();
        db.journalEntries.add(0, je);
        return je;
    }

    public Map<String, Object> buildTrialBalance(DatabaseState db, String tenantId) {
        ensureTenantAccounts(db, tenantId);
        Map<String, long[]> totals = new HashMap<>();
        for (JournalEntry je : db.journalEntries) {
            if (!tenantId.equals(je.tenantId) || !je.posted) continue;
            for (JournalLine l : je.lines) {
                long[] pair = totals.computeIfAbsent(l.accountId, k -> new long[2]);
                pair[0] += l.debitPaise;
                pair[1] += l.creditPaise;
            }
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        long grandDebit = 0;
        long grandCredit = 0;
        for (Account acc : db.accounts) {
            if (!tenantId.equals(acc.tenantId)) continue;
            long[] pair = totals.getOrDefault(acc.id, new long[2]);
            grandDebit += pair[0];
            grandCredit += pair[1];
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("accountId", acc.id);
            r.put("code", acc.code);
            r.put("name", acc.name);
            r.put("type", acc.type);
            r.put("debitPaise", pair[0]);
            r.put("creditPaise", pair[1]);
            r.put("balancePaise", pair[0] - pair[1]);
            rows.add(r);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("rows", rows);
        out.put("totalDebitPaise", grandDebit);
        out.put("totalCreditPaise", grandCredit);
        out.put("balanced", grandDebit == grandCredit);
        return out;
    }
}
