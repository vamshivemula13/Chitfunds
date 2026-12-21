package com.chitconnect.accounting;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;

/**
 * Double-Entry Accounting Rule Validator.
 * Guarantees Total Debit == Total Credit using exact BigDecimal arithmetic (zero float/double).
 */
public final class JournalBalanceValidator {
    private JournalBalanceValidator() {}

    public record Line(String accountCode, BigDecimal debit, BigDecimal credit) {}

    public static void assertBalanced(List<Line> lines) {
        if (lines == null || lines.size() < 2) {
            throw new IllegalArgumentException("A journal entry requires at least two lines.");
        }
        BigDecimal totalDebit = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
        BigDecimal totalCredit = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
        for (Line line : lines) {
            BigDecimal d = line.debit().setScale(2, RoundingMode.HALF_UP);
            BigDecimal c = line.credit().setScale(2, RoundingMode.HALF_UP);
            if (d.signum() < 0 || c.signum() < 0) {
                throw new IllegalArgumentException("Negative amounts are prohibited on journal lines.");
            }
            if (d.signum() > 0 && c.signum() > 0) {
                throw new IllegalArgumentException("A single line cannot carry both debit and credit.");
            }
            totalDebit = totalDebit.add(d);
            totalCredit = totalCredit.add(c);
        }
        if (totalDebit.compareTo(totalCredit) != 0 || totalDebit.signum() <= 0) {
            throw new IllegalStateException(
                "Unbalanced journal entry: debit=" + totalDebit + ", credit=" + totalCredit
            );
        }
    }
}
