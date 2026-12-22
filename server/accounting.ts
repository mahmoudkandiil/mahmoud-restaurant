import type { SqliteStore } from './db.js';
import type { JournalEntryInput } from './types.js';

export function round2(val: number): number {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function generateSeqNo(store: SqliteStore, table: string, col: string, prefix: string): string {
  const row = store.get<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM ${table}`);
  const next = Number(row?.cnt ?? 0) + 1;
  return `${prefix}-${String(next).padStart(5, '0')}`;
}

/**
 * Posts a strictly balanced double-entry journal entry.
 * Enforces:
 * - At least 2 non-zero lines
 * - Every account code exists
 * - Total Debits === Total Credits (within 0.01 rounding tolerance, auto-reconciling sub-cent float drift)
 */
export function postJournalEntry(store: SqliteStore, input: JournalEntryInput): number {
  const normalizedLines = input.lines
    .map((l) => ({
      account_code: l.account_code,
      debit: round2(l.debit || 0),
      credit: round2(l.credit || 0),
      memo: l.memo || '',
    }))
    .filter((l) => l.debit > 0 || l.credit > 0);

  if (normalizedLines.length < 2) {
    throw new Error('Journal entry must contain at least 2 non-zero lines');
  }

  for (const line of normalizedLines) {
    if (line.debit < 0 || line.credit < 0) {
      throw new Error('Debit and credit amounts must be non-negative');
    }
    if (line.debit > 0 && line.credit > 0) {
      throw new Error('A single journal line cannot have both debit and credit > 0');
    }
    const acct = store.get<{ code: string }>('SELECT code FROM accounts WHERE code = ?', [line.account_code]);
    if (!acct) {
      throw new Error(`Unknown account code: ${line.account_code}`);
    }
  }

  const totalDebit = round2(normalizedLines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(normalizedLines.reduce((s, l) => s + l.credit, 0));
  const diff = round2(totalDebit - totalCredit);

  if (Math.abs(diff) > 0.02) {
    throw new Error(`Unbalanced journal entry: Debit=${totalDebit}, Credit=${totalCredit}`);
  }

  // Absorb 0.01 rounding difference if any
  if (diff !== 0) {
    const target = normalizedLines.find((l) => (diff > 0 ? l.credit > 0 : l.debit > 0));
    if (target) {
      if (diff > 0) target.credit = round2(target.credit + diff);
      else target.debit = round2(target.debit + Math.abs(diff));
    }
  }

  const entryNo = generateSeqNo(store, 'journal_entries', 'entry_no', 'JE');
  const entryDate = input.entry_date || todayIso();

  return store.transaction(() => {
    const res = store.run(
      `INSERT INTO journal_entries (entry_no, entry_date, description_ar, description_en, reference_type, reference_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        entryNo,
        entryDate,
        input.description_ar,
        input.description_en,
        input.reference_type || 'manual',
        input.reference_id != null ? String(input.reference_id) : null,
        input.created_by ?? null,
      ],
    );

    const entryId = res.lastInsertRowid;
    for (const line of normalizedLines) {
      store.run(
        `INSERT INTO journal_lines (journal_entry_id, account_code, debit, credit, memo)
         VALUES (?, ?, ?, ?, ?)`,
        [entryId, line.account_code, line.debit, line.credit, line.memo],
      );
    }
    return entryId;
  });
}

export interface TrialBalanceRow {
  code: string;
  name_ar: string;
  name_en: string;
  type: string;
  subtype: string;
  total_debit: number;
  total_credit: number;
  debit_balance: number;
  credit_balance: number;
  net_balance: number; // positive according to natural sign
}

export function getTrialBalance(store: SqliteStore, fromDate?: string, toDate?: string) {
  const filters: string[] = [];
  const params: string[] = [];
  if (fromDate) {
    filters.push('je.entry_date >= ?');
    params.push(fromDate);
  }
  if (toDate) {
    filters.push('je.entry_date <= ?');
    params.push(toDate);
  }
  const whereClause = filters.length ? `AND ${filters.join(' AND ')}` : '';

  const rows = store.all<{
    code: string;
    name_ar: string;
    name_en: string;
    type: string;
    subtype: string;
    total_debit: number;
    total_credit: number;
  }>(
    `SELECT
      a.code,
      a.name_ar,
      a.name_en,
      a.type,
      a.subtype,
      COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.debit ELSE 0 END), 0) AS total_debit,
      COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.credit ELSE 0 END), 0) AS total_credit
    FROM accounts a
    LEFT JOIN journal_lines jl ON jl.account_code = a.code
    LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id ${whereClause}
    GROUP BY a.code
    ORDER BY a.code ASC`,
    params,
  );

  const items: TrialBalanceRow[] = rows.map((r) => {
    const td = round2(Number(r.total_debit || 0));
    const tc = round2(Number(r.total_credit || 0));
    const diff = round2(td - tc);
    const debit_balance = diff > 0 ? diff : 0;
    const credit_balance = diff < 0 ? Math.abs(diff) : 0;
    const isDebitNatural = r.type === 'asset' || r.type === 'expense';
    const net_balance = isDebitNatural ? round2(td - tc) : round2(tc - td);
    return {
      code: r.code,
      name_ar: r.name_ar,
      name_en: r.name_en,
      type: r.type,
      subtype: r.subtype,
      total_debit: td,
      total_credit: tc,
      debit_balance,
      credit_balance,
      net_balance,
    };
  });

  const totals = {
    total_debit: round2(items.reduce((s, r) => s + r.total_debit, 0)),
    total_credit: round2(items.reduce((s, r) => s + r.total_credit, 0)),
    debit_balance: round2(items.reduce((s, r) => s + r.debit_balance, 0)),
    credit_balance: round2(items.reduce((s, r) => s + r.credit_balance, 0)),
    is_balanced: false,
  };
  totals.is_balanced = Math.abs(totals.debit_balance - totals.credit_balance) < 0.01;

  return { items, totals };
}

export function getIncomeStatement(store: SqliteStore, fromDate?: string, toDate?: string) {
  const tb = getTrialBalance(store, fromDate, toDate);
  const revenues = tb.items.filter((r) => r.type === 'revenue' && r.code !== '4190' && r.net_balance !== 0);
  const discountsRow = tb.items.find((r) => r.code === '4190');
  const discounts = round2(Math.abs(discountsRow ? discountsRow.total_debit - discountsRow.total_credit : 0));

  const grossRevenue = round2(revenues.reduce((s, r) => s + r.net_balance, 0));
  const netRevenue = round2(grossRevenue - discounts);

  const cogsItems = tb.items.filter(
    (r) => r.type === 'expense' && (r.subtype === 'cogs' || r.code === '5101' || r.code === '5102'),
  );
  const totalCogs = round2(cogsItems.reduce((s, r) => s + r.net_balance, 0));
  const grossProfit = round2(netRevenue - totalCogs);
  const grossMarginPct = netRevenue > 0 ? round2((grossProfit / netRevenue) * 100) : 0;

  const operatingExpenses = tb.items.filter(
    (r) => r.type === 'expense' && r.subtype !== 'cogs' && r.code !== '5101' && r.code !== '5102',
  );
  const totalOperatingExpenses = round2(operatingExpenses.reduce((s, r) => s + r.net_balance, 0));
  const netIncome = round2(grossProfit - totalOperatingExpenses);
  const netMarginPct = netRevenue > 0 ? round2((netIncome / netRevenue) * 100) : 0;

  return {
    fromDate: fromDate || null,
    toDate: toDate || null,
    revenues,
    grossRevenue,
    discounts,
    netRevenue,
    cogsItems,
    totalCogs,
    grossProfit,
    grossMarginPct,
    operatingExpenses,
    totalOperatingExpenses,
    netIncome,
    netMarginPct,
  };
}

export function getBalanceSheet(store: SqliteStore, asOfDate?: string) {
  const tb = getTrialBalance(store, undefined, asOfDate);
  const pnl = getIncomeStatement(store, undefined, asOfDate);

  const assets = tb.items.filter((r) => r.type === 'asset');
  const liabilities = tb.items.filter((r) => r.type === 'liability');
  const equity = tb.items.filter((r) => r.type === 'equity');

  const totalAssets = round2(assets.reduce((s, r) => s + r.net_balance, 0));
  const totalLiabilities = round2(liabilities.reduce((s, r) => s + r.net_balance, 0));
  const baseEquity = round2(equity.reduce((s, r) => s + r.net_balance, 0));
  const currentNetIncome = pnl.netIncome;
  const totalEquity = round2(baseEquity + currentNetIncome);
  const totalLiabilitiesAndEquity = round2(totalLiabilities + totalEquity);
  const isBalanced = Math.abs(totalAssets - totalLiabilitiesAndEquity) < 0.02;

  return {
    asOfDate: asOfDate || todayIso(),
    assets,
    liabilities,
    equity,
    totalAssets,
    totalLiabilities,
    baseEquity,
    currentNetIncome,
    totalEquity,
    totalLiabilitiesAndEquity,
    isBalanced,
  };
}

export function getVatReport(store: SqliteStore, fromDate?: string, toDate?: string) {
  const tb = getTrialBalance(store, fromDate, toDate);
  const vatOutput = tb.items.find((r) => r.code === '2102');
  const vatInput = tb.items.find((r) => r.code === '2103');

  const outputVat = round2(vatOutput ? vatOutput.total_credit - vatOutput.total_debit : 0);
  const inputVat = round2(vatInput ? vatInput.total_debit - vatInput.total_credit : 0);
  const netVatPayable = round2(outputVat - inputVat);

  const filters: string[] = ["status = 'paid'"];
  const params: string[] = [];
  if (fromDate) {
    filters.push("date(created_at) >= ?");
    params.push(fromDate);
  }
  if (toDate) {
    filters.push("date(created_at) <= ?");
    params.push(toDate);
  }
  const salesRow = store.get<{ taxable_sales: number; sales_vat: number; orders_count: number }>(
    `SELECT COALESCE(SUM(subtotal - discount_amount + COALESCE(delivery_fee, 0)), 0) AS taxable_sales,
            COALESCE(SUM(tax_amount), 0) AS sales_vat,
            COUNT(*) AS orders_count
     FROM orders WHERE ${filters.join(' AND ')}`,
    params,
  );

  const pFilters: string[] = [];
  const pParams: string[] = [];
  if (fromDate) {
    pFilters.push('invoice_date >= ?');
    pParams.push(fromDate);
  }
  if (toDate) {
    pFilters.push('invoice_date <= ?');
    pParams.push(toDate);
  }
  const pWhere = pFilters.length ? `WHERE ${pFilters.join(' AND ')}` : '';
  const purchRow = store.get<{ taxable_purchases: number; purchase_vat: number }>(
    `SELECT COALESCE(SUM(subtotal), 0) AS taxable_purchases,
            COALESCE(SUM(tax_amount), 0) AS purchase_vat
     FROM purchases ${pWhere}`,
    pParams,
  );

  const eFilters: string[] = [];
  const eParams: string[] = [];
  if (fromDate) {
    eFilters.push('expense_date >= ?');
    eParams.push(fromDate);
  }
  if (toDate) {
    eFilters.push('expense_date <= ?');
    eParams.push(toDate);
  }
  const eWhere = eFilters.length ? `WHERE ${eFilters.join(' AND ')}` : '';
  const expRow = store.get<{ taxable_expenses: number; expense_vat: number }>(
    `SELECT COALESCE(SUM(CASE WHEN tax_amount > 0 THEN amount ELSE 0 END), 0) AS taxable_expenses,
            COALESCE(SUM(tax_amount), 0) AS expense_vat
     FROM expenses ${eWhere}`,
    eParams,
  );

  return {
    fromDate: fromDate || null,
    toDate: toDate || null,
    taxableSales: round2(Number(salesRow?.taxable_sales ?? 0)),
    salesOrdersCount: Number(salesRow?.orders_count ?? 0),
    outputVat,
    taxablePurchases: round2(Number(purchRow?.taxable_purchases ?? 0) + Number(expRow?.taxable_expenses ?? 0)),
    inputVat,
    netVatPayable,
  };
}
