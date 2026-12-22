import { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Plus,
  Printer,
  Receipt,
  Scale,
  X,
} from 'lucide-react';
import { api, exportRowsToCsv, fmtMoney } from '../api';
import { DICT, pickName, type Lang } from '../i18n';

interface AccountingProps {
  lang: Lang;
  settings: any;
  onToast: (msg: string, isError?: boolean) => void;
  onDataChanged: () => void;
}

export function AccountingView({ lang, settings, onToast, onDataChanged }: AccountingProps) {
  const t = DICT[lang];
  const sym = lang === 'ar' ? settings?.currency_symbol_ar : settings?.currency_symbol_en;

  const [tab, setTab] = useState<'pnl' | 'bs' | 'tb' | 'journals' | 'coa' | 'vat'>('pnl');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [accounts, setAccounts] = useState<any[]>([]);
  const [journals, setJournals] = useState<any[]>([]);
  const [tb, setTb] = useState<any>(null);
  const [pnl, setPnl] = useState<any>(null);
  const [bs, setBs] = useState<any>(null);
  const [vat, setVat] = useState<any>(null);

  // Modals
  const [showAddAcct, setShowAddAcct] = useState(false);
  const [newAcct, setNewAcct] = useState({ code: '', name_ar: '', name_en: '', type: 'expense' });

  const [showNewJe, setShowNewJe] = useState(false);
  const [jeForm, setJeForm] = useState({
    entry_date: new Date().toISOString().slice(0, 10),
    description_ar: '',
    description_en: '',
    lines: [
      { account_code: '5205', debit: '', credit: '', memo: '' },
      { account_code: '1101', debit: '', credit: '', memo: '' },
    ],
  });

  const qs = () => {
    const p = new URLSearchParams();
    if (fromDate) p.set('from', fromDate);
    if (toDate) p.set('to', toDate);
    const s = p.toString();
    return s ? `?${s}` : '';
  };

  const loadAll = async () => {
    const q = qs();
    const [a, j, tbr, pnlr, bsr, vatr] = await Promise.all([
      api('/api/accounting/accounts'),
      api(`/api/accounting/journals${q}`),
      api(`/api/accounting/trial-balance${q}`),
      api(`/api/accounting/income-statement${q}`),
      api(`/api/accounting/balance-sheet${toDate ? `?asOf=${toDate}` : ''}`),
      api(`/api/accounting/vat-report${q}`),
    ]);
    setAccounts(a || []);
    setJournals(j || []);
    setTb(tbr);
    setPnl(pnlr);
    setBs(bsr);
    setVat(vatr);
  };

  useEffect(() => {
    loadAll();
  }, [fromDate, toDate]);

  const handleAddAccount = async () => {
    try {
      await api('/api/accounting/accounts', {
        method: 'POST',
        body: JSON.stringify(newAcct),
      });
      setShowAddAcct(false);
      setNewAcct({ code: '', name_ar: '', name_en: '', type: 'expense' });
      await loadAll();
      onToast(lang === 'ar' ? 'تمت إضافة الحساب إلى شجرة الحسابات' : 'Account added to Chart of Accounts');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const jeDebitSum = jeForm.lines.reduce((s, l) => s + Number(l.debit || 0), 0);
  const jeCreditSum = jeForm.lines.reduce((s, l) => s + Number(l.credit || 0), 0);
  const jeBalanced = jeDebitSum > 0 && Math.abs(jeDebitSum - jeCreditSum) < 0.01;

  const handleCreateJournal = async () => {
    try {
      await api('/api/accounting/journals', {
        method: 'POST',
        body: JSON.stringify({
          entry_date: jeForm.entry_date,
          description_ar: jeForm.description_ar,
          description_en: jeForm.description_en || jeForm.description_ar,
          lines: jeForm.lines.map((l) => ({
            account_code: l.account_code,
            debit: Number(l.debit || 0),
            credit: Number(l.credit || 0),
            memo: l.memo,
          })),
        }),
      });
      setShowNewJe(false);
      setJeForm({
        entry_date: new Date().toISOString().slice(0, 10),
        description_ar: '',
        description_en: '',
        lines: [
          { account_code: '5205', debit: '', credit: '', memo: '' },
          { account_code: '1101', debit: '', credit: '', memo: '' },
        ],
      });
      await loadAll();
      onDataChanged();
      onToast(lang === 'ar' ? 'تم ترحيل القيد اليومي المتوازن بنجاح' : 'Balanced journal entry posted');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const exportTrialBalanceCsv = () => {
    if (!tb?.items) return;
    exportRowsToCsv(
      `trial-balance-${new Date().toISOString().slice(0, 10)}.csv`,
      [t.accountCode, t.accountName, t.accountType, t.debit, t.credit],
      tb.items.map((r: any) => [r.code, pickName(r, lang), r.type, r.debit_balance, r.credit_balance]),
    );
  };

  return (
    <div className="stack-md">
      {/* Sub-navigation */}
      <div className="tabs" style={{ marginBottom: 0 }}>
        <button id="acc-tab-pnl" className={`tab-btn ${tab === 'pnl' ? 'active' : ''}`} onClick={() => setTab('pnl')}>
          <FileSpreadsheet size={15} />
          {t.incomeStatement}
        </button>
        <button id="acc-tab-bs" className={`tab-btn ${tab === 'bs' ? 'active' : ''}`} onClick={() => setTab('bs')}>
          <Landmark size={15} />
          {t.balanceSheet}
        </button>
        <button id="acc-tab-tb" className={`tab-btn ${tab === 'tb' ? 'active' : ''}`} onClick={() => setTab('tb')}>
          <Scale size={15} />
          {t.trialBalance}
        </button>
        <button id="acc-tab-journals" className={`tab-btn ${tab === 'journals' ? 'active' : ''}`} onClick={() => setTab('journals')}>
          <FileText size={15} />
          {t.journalEntries}
        </button>
        <button id="acc-tab-coa" className={`tab-btn ${tab === 'coa' ? 'active' : ''}`} onClick={() => setTab('coa')}>
          <BookOpen size={15} />
          {t.chartOfAccounts}
        </button>
        <button id="acc-tab-vat" className={`tab-btn ${tab === 'vat' ? 'active' : ''}`} onClick={() => setTab('vat')}>
          <Receipt size={15} />
          {t.vatReturn}
        </button>
      </div>

      <div className="row-between">
        <div className="row-gap">
          <input
            type="date"
            className="input mono"
            style={{ width: 150 }}
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            title={lang === 'ar' ? 'من تاريخ' : 'From date'}
          />
          <input
            type="date"
            className="input mono"
            style={{ width: 150 }}
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            title={lang === 'ar' ? 'إلى تاريخ' : 'To date'}
          />
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setShowNewJe(true)}>
          <Plus size={14} />
          {t.newJournal}
        </button>
      </div>

      {/* INCOME STATEMENT (P&L) */}
      {tab === 'pnl' && pnl && (
        <div className="card printable-area">
          <div className="card-header">
            <div>
              <h2 className="card-title">{t.incomeStatement}</h2>
              <p className="card-subtitle">
                {lang === 'ar' ? settings?.restaurant_name_ar : settings?.restaurant_name_en}
              </p>
            </div>
            <button className="btn btn-sm no-print" onClick={() => window.print()}>
              <Printer size={14} />
              {t.print}
            </button>
          </div>

          <div className="grid-3" style={{ marginBottom: 18 }}>
            <div className="kpi-card">
              <span className="kpi-label">{lang === 'ar' ? 'صافي الإيرادات' : 'Net Revenue'}</span>
              <div className="kpi-value num">{fmtMoney(pnl.netRevenue, sym)}</div>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t.grossProfit}</span>
              <div className="kpi-value num text-emerald">{fmtMoney(pnl.grossProfit, sym)}</div>
              <span className="kpi-meta">{lang === 'ar' ? 'الهامش:' : 'Margin:'} {pnl.grossMarginPct}%</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t.netIncome}</span>
              <div className={`kpi-value num ${pnl.netIncome >= 0 ? 'text-emerald' : 'text-crimson'}`}>
                {fmtMoney(pnl.netIncome, sym)}
              </div>
              <span className="kpi-meta">{lang === 'ar' ? 'صافي الهامش:' : 'Net Margin:'} {pnl.netMarginPct}%</span>
            </div>
          </div>

          <table className="data-table">
            <thead>
              <tr>
                <th>{t.accountCode}</th>
                <th>{t.accountName}</th>
                <th style={{ textAlign: 'end' }}>{t.balance} ({sym})</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ background: 'var(--bg-subtle)' }}>
                <td colSpan={3}><strong>{t.revenuesSection}</strong></td>
              </tr>
              {pnl.revenues.map((r: any) => (
                <tr key={r.code}>
                  <td className="mono">{r.code}</td>
                  <td>{pickName(r, lang)}</td>
                  <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(r.net_balance)}</td>
                </tr>
              ))}
              {pnl.discounts > 0 && (
                <tr>
                  <td className="mono">4190</td>
                  <td>{lang === 'ar' ? 'خصومات المبيعات' : 'Sales Discounts'}</td>
                  <td className="num text-crimson" style={{ textAlign: 'end' }}>({fmtMoney(pnl.discounts)})</td>
                </tr>
              )}
              <tr style={{ fontWeight: 800 }}>
                <td colSpan={2}>{lang === 'ar' ? 'صافي الإيرادات' : 'Net Sales Revenue'}</td>
                <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(pnl.netRevenue, sym)}</td>
              </tr>

              <tr style={{ background: 'var(--bg-subtle)' }}>
                <td colSpan={3}><strong>{t.cogsSection}</strong></td>
              </tr>
              {pnl.cogsItems.map((r: any) => (
                <tr key={r.code}>
                  <td className="mono">{r.code}</td>
                  <td>{pickName(r, lang)}</td>
                  <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(r.net_balance)}</td>
                </tr>
              ))}
              <tr style={{ fontWeight: 800, background: 'var(--emerald-soft)' }}>
                <td colSpan={2}>{t.grossProfit} ({pnl.grossMarginPct}%)</td>
                <td className="num text-emerald" style={{ textAlign: 'end' }}>{fmtMoney(pnl.grossProfit, sym)}</td>
              </tr>

              <tr style={{ background: 'var(--bg-subtle)' }}>
                <td colSpan={3}><strong>{t.operatingExpSection}</strong></td>
              </tr>
              {pnl.operatingExpenses
                .filter((r: any) => Math.abs(r.net_balance) > 0.001)
                .map((r: any) => (
                  <tr key={r.code}>
                    <td className="mono">{r.code}</td>
                    <td>{pickName(r, lang)}</td>
                    <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(r.net_balance)}</td>
                  </tr>
                ))}
              <tr style={{ fontWeight: 700 }}>
                <td colSpan={2}>{lang === 'ar' ? 'إجمالي المصروفات التشغيلية' : 'Total Operating Expenses'}</td>
                <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(pnl.totalOperatingExpenses, sym)}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2} style={{ fontSize: 15 }}>{t.netIncome}</td>
                <td
                  className={`num ${pnl.netIncome >= 0 ? 'text-emerald' : 'text-crimson'}`}
                  style={{ textAlign: 'end', fontSize: 16 }}
                >
                  {fmtMoney(pnl.netIncome, sym)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* BALANCE SHEET */}
      {tab === 'bs' && bs && (
        <div className="card printable-area">
          <div className="card-header">
            <div className="row-gap">
              <h2 className="card-title">{t.balanceSheet}</h2>
              <span className={`badge ${bs.isBalanced ? 'badge-emerald' : 'badge-crimson'}`}>
                <CheckCircle2 size={14} />
                {bs.isBalanced ? t.balancedLedger : t.unbalancedLedger}
              </span>
            </div>
            <button className="btn btn-sm no-print" onClick={() => window.print()}>
              <Printer size={14} />
              {t.print}
            </button>
          </div>

          <div className="grid-2">
            <div>
              <h3 style={{ margin: '0 0 10px', fontSize: 14 }}>{t.assetsSection}</h3>
              <table className="data-table">
                <tbody>
                  {bs.assets.map((a: any) => (
                    <tr key={a.code}>
                      <td className="mono">{a.code}</td>
                      <td>{pickName(a, lang)}</td>
                      <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(a.net_balance)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>{lang === 'ar' ? 'إجمالي الأصول' : 'Total Assets'}</td>
                    <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(bs.totalAssets, sym)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="stack-md">
              <div>
                <h3 style={{ margin: '0 0 10px', fontSize: 14 }}>{t.liabilitiesSection}</h3>
                <table className="data-table">
                  <tbody>
                    {bs.liabilities.map((l: any) => (
                      <tr key={l.code}>
                        <td className="mono">{l.code}</td>
                        <td>{pickName(l, lang)}</td>
                        <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(l.net_balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={2}>{lang === 'ar' ? 'إجمالي الالتزامات' : 'Total Liabilities'}</td>
                      <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(bs.totalLiabilities, sym)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div>
                <h3 style={{ margin: '0 0 10px', fontSize: 14 }}>{t.equitySection}</h3>
                <table className="data-table">
                  <tbody>
                    {bs.equity.map((eq: any) => (
                      <tr key={eq.code}>
                        <td className="mono">{eq.code}</td>
                        <td>{pickName(eq, lang)}</td>
                        <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(eq.net_balance)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td className="mono">P&L</td>
                      <td>{lang === 'ar' ? 'صافي ربح الفترة الحالية' : 'Current Period Net Income'}</td>
                      <td className="num text-emerald" style={{ textAlign: 'end' }}>{fmtMoney(bs.currentNetIncome)}</td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={2}>{lang === 'ar' ? 'إجمالي الالتزامات وحقوق الملكية' : 'Total Liabilities & Equity'}</td>
                      <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(bs.totalLiabilitiesAndEquity, sym)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TRIAL BALANCE */}
      {tab === 'tb' && tb && (
        <div className="card">
          <div className="card-header">
            <div className="row-gap">
              <h2 className="card-title">{t.trialBalance}</h2>
              <span className={`badge ${tb.totals.is_balanced ? 'badge-emerald' : 'badge-crimson'}`}>
                <CheckCircle2 size={14} />
                {tb.totals.is_balanced ? t.balancedLedger : t.unbalancedLedger}
              </span>
            </div>
            <button className="btn btn-sm" onClick={exportTrialBalanceCsv}>
              <Download size={14} />
              {t.exportCsv}
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t.accountCode}</th>
                  <th>{t.accountName}</th>
                  <th>{t.accountType}</th>
                  <th style={{ textAlign: 'end' }}>{t.debit}</th>
                  <th style={{ textAlign: 'end' }}>{t.credit}</th>
                </tr>
              </thead>
              <tbody>
                {tb.items
                  .filter((r: any) => r.debit_balance > 0 || r.credit_balance > 0)
                  .map((r: any) => (
                    <tr key={r.code}>
                      <td className="mono" style={{ fontWeight: 700 }}>{r.code}</td>
                      <td>{pickName(r, lang)}</td>
                      <td>
                        <span className="badge badge-neutral">{t[r.type as keyof typeof t] || r.type}</span>
                      </td>
                      <td className="num" style={{ textAlign: 'end' }}>
                        {r.debit_balance > 0 ? fmtMoney(r.debit_balance) : '—'}
                      </td>
                      <td className="num" style={{ textAlign: 'end' }}>
                        {r.credit_balance > 0 ? fmtMoney(r.credit_balance) : '—'}
                      </td>
                    </tr>
                  ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>{t.total}</td>
                  <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(tb.totals.debit_balance, sym)}</td>
                  <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(tb.totals.credit_balance, sym)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* JOURNAL ENTRIES */}
      {tab === 'journals' && (
        <div className="stack-sm">
          {journals.map((je) => (
            <div className="card" key={je.id} style={{ padding: '14px 18px' }}>
              <div className="row-between" style={{ marginBottom: 8 }}>
                <div className="row-gap">
                  <strong className="mono">{je.entry_no}</strong>
                  <span className="badge badge-blue">{je.reference_type}</span>
                  <span>{lang === 'ar' ? je.description_ar : je.description_en}</span>
                </div>
                <span className="mono text-muted" style={{ fontSize: 12.5 }}>{je.entry_date}</span>
              </div>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t.accountCode}</th>
                    <th>{t.accountName}</th>
                    <th>{t.notes}</th>
                    <th style={{ textAlign: 'end' }}>{t.debit}</th>
                    <th style={{ textAlign: 'end' }}>{t.credit}</th>
                  </tr>
                </thead>
                <tbody>
                  {(je.lines || []).map((l: any) => (
                    <tr key={l.id}>
                      <td className="mono">{l.account_code}</td>
                      <td>{lang === 'ar' ? l.account_name_ar : l.account_name_en}</td>
                      <td className="text-muted" style={{ fontSize: 12.5 }}>{l.memo}</td>
                      <td className="num" style={{ textAlign: 'end' }}>{l.debit > 0 ? fmtMoney(l.debit) : ''}</td>
                      <td className="num" style={{ textAlign: 'end' }}>{l.credit > 0 ? fmtMoney(l.credit) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {/* CHART OF ACCOUNTS */}
      {tab === 'coa' && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{t.chartOfAccounts} ({accounts.length})</h2>
            <button className="btn btn-primary btn-sm" onClick={() => setShowAddAcct(true)}>
              <Plus size={14} />
              {t.addAccount}
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t.accountCode}</th>
                  <th>{t.accountName}</th>
                  <th>{t.accountType}</th>
                  <th style={{ textAlign: 'end' }}>{t.balance} ({sym})</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.code}>
                    <td className="mono" style={{ fontWeight: 700 }}>{a.code}</td>
                    <td>
                      <strong>{pickName(a, lang)}</strong>
                      <div className="text-muted" style={{ fontSize: 11.5 }}>
                        {lang === 'ar' ? a.name_en : a.name_ar}
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-neutral">{t[a.type as keyof typeof t] || a.type}</span>
                    </td>
                    <td className="num" style={{ textAlign: 'end', fontWeight: 700 }}>{fmtMoney(a.net_balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VAT RETURN REPORT */}
      {tab === 'vat' && vat && (
        <div className="card printable-area">
          <div className="card-header">
            <div>
              <h2 className="card-title">{t.vatReturn}</h2>
              <p className="card-subtitle">
                {t.vatNo}: <span className="mono">{settings?.vat_number || '—'}</span> •{' '}
                {lang === 'ar' ? settings?.tax_name_ar : settings?.tax_name_en} ({settings?.tax_rate}%)
              </p>
            </div>
            <button className="btn btn-sm no-print" onClick={() => window.print()}>
              <Printer size={14} />
              {t.print}
            </button>
          </div>

          <div className="grid-3" style={{ marginBottom: 16 }}>
            <div className="kpi-card">
              <span className="kpi-label">{t.outputVat}</span>
              <div className="kpi-value num">{fmtMoney(vat.outputVat, sym)}</div>
              <span className="kpi-meta">
                {lang === 'ar' ? 'المبيعات الخاضعة:' : 'Taxable Sales:'} {fmtMoney(vat.taxableSales, sym)}
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t.inputVat}</span>
              <div className="kpi-value num text-emerald">{fmtMoney(vat.inputVat, sym)}</div>
              <span className="kpi-meta">
                {lang === 'ar' ? 'المشتريات والمصروفات الخاضعة:' : 'Taxable Inputs:'} {fmtMoney(vat.taxablePurchases, sym)}
              </span>
            </div>
            <div className="kpi-card" style={{ background: 'var(--accent-soft)', borderColor: 'var(--accent)' }}>
              <span className="kpi-label">{t.netVatPayable}</span>
              <div className="kpi-value num" style={{ color: 'var(--accent-text)' }}>
                {fmtMoney(vat.netVatPayable, sym)}
              </div>
              <span className="kpi-meta">
                {vat.netVatPayable >= 0
                  ? lang === 'ar'
                    ? 'مستحق السداد للهيئة'
                    : 'Due to Tax Authority'
                  : lang === 'ar'
                    ? 'رصيد دائن قابل للاسترداد'
                    : 'Recoverable Credit'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ADD ACCOUNT MODAL */}
      {showAddAcct && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">{t.addAccount}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowAddAcct(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body form-grid">
              <div className="form-group">
                <label className="form-label">{t.accountCode}</label>
                <input className="input mono" placeholder="5210" value={newAcct.code} onChange={(e) => setNewAcct({ ...newAcct, code: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t.accountType}</label>
                <select className="select" value={newAcct.type} onChange={(e) => setNewAcct({ ...newAcct, type: e.target.value })}>
                  <option value="asset">{t.asset}</option>
                  <option value="liability">{t.liability}</option>
                  <option value="equity">{t.equity}</option>
                  <option value="revenue">{t.revenue}</option>
                  <option value="expense">{t.expense}</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الاسم بالعربية' : 'Arabic Name'}</label>
                <input className="input" value={newAcct.name_ar} onChange={(e) => setNewAcct({ ...newAcct, name_ar: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الاسم بالإنجليزية' : 'English Name'}</label>
                <input className="input" value={newAcct.name_en} onChange={(e) => setNewAcct({ ...newAcct, name_en: e.target.value })} />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowAddAcct(false)}>{t.cancel}</button>
              <button className="btn btn-primary" onClick={handleAddAccount}>{t.save}</button>
            </div>
          </div>
        </div>
      )}

      {/* MANUAL JOURNAL ENTRY MODAL */}
      {showNewJe && (
        <div className="modal-backdrop">
          <div className="modal modal-lg">
            <div className="modal-header">
              <h3 className="modal-title">{t.newJournal}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowNewJe(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">{t.date}</label>
                  <input type="date" className="input mono" value={jeForm.entry_date} onChange={(e) => setJeForm({ ...jeForm, entry_date: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">{lang === 'ar' ? 'البيان' : 'Description'}</label>
                  <input className="input" value={jeForm.description_ar} onChange={(e) => setJeForm({ ...jeForm, description_ar: e.target.value })} />
                </div>
              </div>

              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t.accountName}</th>
                    <th style={{ width: 130 }}>{t.debit}</th>
                    <th style={{ width: 130 }}>{t.credit}</th>
                    <th>{t.notes}</th>
                  </tr>
                </thead>
                <tbody>
                  {jeForm.lines.map((line, idx) => (
                    <tr key={idx}>
                      <td>
                        <select
                          className="select"
                          value={line.account_code}
                          onChange={(e) => {
                            const next = [...jeForm.lines];
                            next[idx] = { ...next[idx], account_code: e.target.value };
                            setJeForm({ ...jeForm, lines: next });
                          }}
                        >
                          {accounts.map((a) => (
                            <option key={a.code} value={a.code}>
                              {a.code} — {pickName(a, lang)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          type="number"
                          className="input mono"
                          value={line.debit}
                          onChange={(e) => {
                            const next = [...jeForm.lines];
                            next[idx] = { ...next[idx], debit: e.target.value, credit: e.target.value ? '' : next[idx].credit };
                            setJeForm({ ...jeForm, lines: next });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="input mono"
                          value={line.credit}
                          onChange={(e) => {
                            const next = [...jeForm.lines];
                            next[idx] = { ...next[idx], credit: e.target.value, debit: e.target.value ? '' : next[idx].debit };
                            setJeForm({ ...jeForm, lines: next });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          value={line.memo}
                          onChange={(e) => {
                            const next = [...jeForm.lines];
                            next[idx] = { ...next[idx], memo: e.target.value };
                            setJeForm({ ...jeForm, lines: next });
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          setJeForm({
                            ...jeForm,
                            lines: [...jeForm.lines, { account_code: '1101', debit: '', credit: '', memo: '' }],
                          })
                        }
                      >
                        <Plus size={13} />
                        {lang === 'ar' ? 'إضافة سطر' : 'Add Line'}
                      </button>
                    </td>
                    <td className="num">{fmtMoney(jeDebitSum)}</td>
                    <td className="num">{fmtMoney(jeCreditSum)}</td>
                    <td>
                      <span className={`badge ${jeBalanced ? 'badge-emerald' : 'badge-crimson'}`}>
                        {jeBalanced
                          ? lang === 'ar' ? 'متوازن' : 'Balanced'
                          : lang === 'ar' ? 'غير متوازن' : 'Unbalanced'}
                      </span>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowNewJe(false)}>{t.cancel}</button>
              <button className="btn btn-primary" disabled={!jeBalanced} onClick={handleCreateJournal}>
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
