import { generateId } from './crypto.ts';
import type { Account, DatabaseState, JournalEntry, JournalLine } from './types.ts';

/**
 * Double-Entry Accounting Engine
 * Mirrors the Java Spring Boot AccountingService with strict BigDecimal/integer-paise
 * invariant checking: Total Debit MUST equal Total Credit on every posted entry.
 */

export const DEFAULT_ACCOUNTS: Array<{ code: string; name: string; type: Account['type'] }> = [
  { code: '1000', name: 'Cash in Hand', type: 'ASSET' },
  { code: '1010', name: 'Bank Escrow / Collection A/c', type: 'ASSET' },
  { code: '1100', name: 'Member Dues Receivable', type: 'ASSET' },
  { code: '2000', name: 'Chit Subscriber Liability Pool', type: 'LIABILITY' },
  { code: '2100', name: 'Payouts Payable', type: 'LIABILITY' },
  { code: '3000', name: 'Organizer Capital', type: 'EQUITY' },
  { code: '4000', name: 'Foreman Commission Income', type: 'INCOME' },
  { code: '4010', name: 'Late Fee Income', type: 'INCOME' },
  { code: '5000', name: 'Office & Operating Expenses', type: 'EXPENSE' },
  { code: '5010', name: 'Regulatory & Compliance Fees', type: 'EXPENSE' },
  { code: '5020', name: 'Legal & Audit Expenses', type: 'EXPENSE' },
];

export function ensureTenantAccounts(db: DatabaseState, tenantId: string): void {
  const existing = db.accounts.filter((a) => a.tenantId === tenantId);
  if (existing.length > 0) return;
  for (const def of DEFAULT_ACCOUNTS) {
    db.accounts.push({
      id: generateId('acc'),
      tenantId,
      code: def.code,
      name: def.name,
      type: def.type,
      systemAccount: true,
    });
  }
}

export function getAccountByCode(db: DatabaseState, tenantId: string, code: string): Account {
  ensureTenantAccounts(db, tenantId);
  const acc = db.accounts.find((a) => a.tenantId === tenantId && a.code === code);
  if (!acc) {
    throw new Error(`Account code ${code} not found for tenant ${tenantId}`);
  }
  return acc;
}

export interface PostLineInput {
  accountCode: string;
  debitPaise: number;
  creditPaise: number;
  memo?: string;
}

export function postJournalEntry(
  db: DatabaseState,
  params: {
    tenantId: string;
    entryDate: string;
    description: string;
    referenceType: JournalEntry['referenceType'];
    referenceId: string;
    createdByUserId: string;
    lines: PostLineInput[];
  },
): JournalEntry {
  if (params.lines.length < 2) {
    throw new Error('Journal entry requires at least two lines.');
  }

  let totalDebitPaise = 0;
  let totalCreditPaise = 0;

  const builtLines: JournalLine[] = params.lines.map((line) => {
    if (line.debitPaise < 0 || line.creditPaise < 0) {
      throw new Error('Journal line amounts cannot be negative.');
    }
    if (!Number.isInteger(line.debitPaise) || !Number.isInteger(line.creditPaise)) {
      throw new Error('Journal line amounts must be exact integer paise.');
    }
    if (line.debitPaise > 0 && line.creditPaise > 0) {
      throw new Error('A single journal line cannot carry both debit and credit.');
    }
    const account = getAccountByCode(db, params.tenantId, line.accountCode);
    totalDebitPaise += line.debitPaise;
    totalCreditPaise += line.creditPaise;
    return {
      id: generateId('jl'),
      accountId: account.id,
      accountCode: account.code,
      accountName: account.name,
      debitPaise: line.debitPaise,
      creditPaise: line.creditPaise,
      memo: line.memo,
    };
  });

  if (totalDebitPaise !== totalCreditPaise || totalDebitPaise === 0) {
    throw new Error(
      `Unbalanced journal entry: Debit (${totalDebitPaise}) must equal Credit (${totalCreditPaise}) and be > 0.`,
    );
  }

  const count = db.journalEntries.filter((j) => j.tenantId === params.tenantId).length + 1;
  const entry: JournalEntry = {
    id: generateId('je'),
    tenantId: params.tenantId,
    entryNumber: `JE-${String(count).padStart(5, '0')}`,
    entryDate: params.entryDate,
    description: params.description,
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    posted: true,
    totalDebitPaise,
    totalCreditPaise,
    lines: builtLines,
    createdByUserId: params.createdByUserId,
    createdAt: new Date().toISOString(),
  };

  db.journalEntries.unshift(entry);
  return entry;
}

export function buildTrialBalance(db: DatabaseState, tenantId: string) {
  ensureTenantAccounts(db, tenantId);
  const accounts = db.accounts.filter((a) => a.tenantId === tenantId);
  const entries = db.journalEntries.filter((j) => j.tenantId === tenantId && j.posted);

  const totals = new Map<string, { debitPaise: number; creditPaise: number }>();
  for (const acc of accounts) {
    totals.set(acc.id, { debitPaise: 0, creditPaise: 0 });
  }
  for (const je of entries) {
    for (const line of je.lines) {
      const current = totals.get(line.accountId) || { debitPaise: 0, creditPaise: 0 };
      current.debitPaise += line.debitPaise;
      current.creditPaise += line.creditPaise;
      totals.set(line.accountId, current);
    }
  }

  const rows = accounts.map((acc) => {
    const t = totals.get(acc.id) || { debitPaise: 0, creditPaise: 0 };
    const netPaise = t.debitPaise - t.creditPaise;
    return {
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      type: acc.type,
      debitPaise: t.debitPaise,
      creditPaise: t.creditPaise,
      balancePaise:
        acc.type === 'ASSET' || acc.type === 'EXPENSE' ? netPaise : -netPaise,
    };
  });

  const totalDebitPaise = rows.reduce((s, r) => s + r.debitPaise, 0);
  const totalCreditPaise = rows.reduce((s, r) => s + r.creditPaise, 0);
  const incomePaise = rows
    .filter((r) => r.type === 'INCOME')
    .reduce((s, r) => s + r.balancePaise, 0);
  const expensePaise = rows
    .filter((r) => r.type === 'EXPENSE')
    .reduce((s, r) => s + r.balancePaise, 0);
  const assetPaise = rows
    .filter((r) => r.type === 'ASSET')
    .reduce((s, r) => s + r.balancePaise, 0);
  const liabilityPaise = rows
    .filter((r) => r.type === 'LIABILITY')
    .reduce((s, r) => s + r.balancePaise, 0);
  const equityPaise = rows
    .filter((r) => r.type === 'EQUITY')
    .reduce((s, r) => s + r.balancePaise, 0);

  return {
    rows,
    totalDebitPaise,
    totalCreditPaise,
    balanced: totalDebitPaise === totalCreditPaise,
    pnl: {
      incomePaise,
      expensePaise,
      netProfitPaise: incomePaise - expensePaise,
    },
    balanceSheet: {
      assetPaise,
      liabilityPaise,
      equityPaise,
      retainedEarningsPaise: incomePaise - expensePaise,
    },
  };
}
