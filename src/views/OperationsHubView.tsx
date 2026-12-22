import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  CreditCard,
  Gift,
  Landmark,
  Plus,
  RefreshCw,
  Star,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { api, fmtMoney } from '../api';
import { CustomerFeedbackPanel } from '../components/CostAlertsAndFeedbackPanel';
import type { Lang } from '../i18n';

interface Props {
  lang: Lang;
  settings: any;
  currentUser: any;
  onToast: (msg: string, isError?: boolean) => void;
  onDataChanged: () => void;
}

type OpsTab = 'hr' | 'delivery_apps' | 'treasury' | 'wallets' | 'feedback';

export function OperationsHubView({ lang, settings, currentUser, onToast, onDataChanged }: Props) {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;

  const [tab, setTab] = useState<OpsTab>('hr');
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));

  // HR State
  const [hrData, setHrData] = useState<any>(null);
  const [clockPin, setClockPin] = useState('');
  const [adjEmpId, setAdjEmpId] = useState('');
  const [adjType, setAdjType] = useState<'advance' | 'bonus' | 'deduction'>('advance');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjNotes, setAdjNotes] = useState('');
  const [payrollAcct, setPayrollAcct] = useState('1101');

  // Delivery Apps State
  const [dpFrom, setDpFrom] = useState(() => new Date().toISOString().slice(0, 8) + '01');
  const [dpTo, setDpTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [dpSummary, setDpSummary] = useState<any>(null);
  const [platforms, setPlatforms] = useState<any[]>([]);
  const [commEdits, setCommEdits] = useState<Record<number, string>>({});
  const [settleModal, setSettleModal] = useState<any>(null);
  const [settleTreasury, setSettleTreasury] = useState('1102');

  // Treasury State
  const [treasury, setTreasury] = useState<any>(null);
  const [trFrom, setTrFrom] = useState('1101');
  const [trTo, setTrTo] = useState('1106');
  const [trAmount, setTrAmount] = useState('');
  const [trNotes, setTrNotes] = useState('');

  // Wallets & Gift Cards State
  const [customers, setCustomers] = useState<any[]>([]);
  const [giftCards, setGiftCards] = useState<any[]>([]);
  const [topupCustId, setTopupCustId] = useState('');
  const [topupAmount, setTopupAmount] = useState('');
  const [topupMethod, setTopupMethod] = useState('cash');
  const [gcAmount, setGcAmount] = useState('100');
  const [gcName, setGcName] = useState('');
  const [gcPhone, setGcPhone] = useState('');
  const [gcMethod, setGcMethod] = useState('cash');

  const loadHr = async () => {
    const res = await api(`/api/hr/summary?month=${month}`);
    setHrData(res);
    if (!adjEmpId && res?.employees?.length) setAdjEmpId(String(res.employees[0].id));
  };

  const loadDeliveryApps = async () => {
    const [sumRes, pList] = await Promise.all([
      api(`/api/delivery-platforms/summary?from=${dpFrom}&to=${dpTo}`),
      api('/api/delivery-platforms'),
    ]);
    setDpSummary(sumRes);
    setPlatforms(pList || []);
    const map: Record<number, string> = {};
    for (const p of pList || []) map[p.id] = String(p.commission_percent);
    setCommEdits(map);
  };

  const loadTreasury = async () => {
    setTreasury(await api('/api/treasury/overview'));
  };

  const loadWallets = async () => {
    const [custs, gcs] = await Promise.all([api('/api/customers'), api('/api/gift-cards')]);
    setCustomers(custs || []);
    setGiftCards(gcs || []);
    if (!topupCustId && custs?.length) setTopupCustId(String(custs[0].id));
  };

  useEffect(() => {
    if (tab === 'hr') loadHr().catch(() => {});
    else if (tab === 'delivery_apps') loadDeliveryApps().catch(() => {});
    else if (tab === 'treasury') loadTreasury().catch(() => {});
    else if (tab === 'wallets') loadWallets().catch(() => {});
  }, [tab, month, dpFrom, dpTo]);

  const handleClockByPin = async () => {
    if (!clockPin.trim()) return;
    try {
      const res = await api('/api/hr/clock', {
        method: 'POST',
        body: JSON.stringify({ pin: clockPin.trim() }),
      });
      setClockPin('');
      await loadHr();
      onToast(
        res.action === 'clock_in'
          ? isAr ? `تم تسجيل حضور ${res.employee.name_ar} بنجاح` : `${res.employee.name_en} clocked IN`
          : isAr
            ? `تم تسجيل انصراف ${res.employee.name_ar} (${res.record.worked_hours} ساعة)`
            : `${res.employee.name_en} clocked OUT (${res.record.worked_hours}h)`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleClockEmployee = async (employeeId: number) => {
    try {
      const res = await api('/api/hr/clock', {
        method: 'POST',
        body: JSON.stringify({ employee_id: employeeId }),
      });
      await loadHr();
      onToast(
        res.action === 'clock_in'
          ? isAr ? `تم تسجيل حضور ${res.employee.name_ar}` : `${res.employee.name_en} clocked IN`
          : isAr
            ? `تم تسجيل انصراف ${res.employee.name_ar} (${res.record.worked_hours} ساعة)`
            : `${res.employee.name_en} clocked OUT`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleAddAdjustment = async () => {
    if (!adjEmpId || Number(adjAmount) <= 0) {
      onToast(isAr ? 'اختر الموظف وأدخل مبلغاً صحيحاً' : 'Select employee and enter valid amount', true);
      return;
    }
    try {
      await api('/api/hr/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          employee_id: Number(adjEmpId),
          type: adjType,
          amount: Number(adjAmount),
          month_ym: month,
          payment_account_code: payrollAcct,
          notes: adjNotes.trim(),
        }),
      });
      setAdjAmount('');
      setAdjNotes('');
      await loadHr();
      onDataChanged();
      onToast(isAr ? 'تم تسجيل الحركة الوظيفية وترحيلها بنجاح' : 'HR adjustment recorded');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleRunPayroll = async () => {
    try {
      const run = await api('/api/hr/payroll-run', {
        method: 'POST',
        body: JSON.stringify({ month_ym: month, payment_account_code: payrollAcct }),
      });
      await loadHr();
      onDataChanged();
      onToast(
        isAr
          ? `تم صرف كشف الرواتب ${run.run_no} وترحيل القيد المحاسبي (الصافي: ${fmtMoney(run.net_paid, sym)})`
          : `Payroll ${run.run_no} posted to GL (Net: ${fmtMoney(run.net_paid, sym)})`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleSavePlatformComm = async (p: any) => {
    try {
      await api(`/api/delivery-platforms/${p.id}`, {
        method: 'PUT',
        body: JSON.stringify({ commission_percent: Number(commEdits[p.id] || 0) }),
      });
      await loadDeliveryApps();
      onToast(isAr ? `تم حفظ نسبة عمولة ${p.name_ar}` : `Saved ${p.name_en} commission`);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleConfirmSettlement = async () => {
    if (!settleModal) return;
    try {
      const created = await api('/api/delivery-settlements', {
        method: 'POST',
        body: JSON.stringify({
          platform_name: settleModal.platform_key,
          from_date: dpFrom,
          to_date: dpTo,
          orders_count: settleModal.orders_count,
          gross_sales: settleModal.remaining_gross,
          commission_percent: settleModal.commission_percent,
          treasury_account_code: settleTreasury,
        }),
      });
      setSettleModal(null);
      await loadDeliveryApps();
      onDataChanged();
      onToast(
        isAr
          ? `تمت تسوية ${created.platform_name} (${created.settlement_no}) — الصافي المستلم: ${fmtMoney(created.net_received, sym)}`
          : `Settled ${created.platform_name} — Net received: ${fmtMoney(created.net_received, sym)}`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleCreateTransfer = async () => {
    if (!trAmount || Number(trAmount) <= 0 || trFrom === trTo) {
      onToast(isAr ? 'اختر خزنتين مختلفتين وأدخل مبلغاً أكبر من صفر' : 'Choose two different accounts & valid amount', true);
      return;
    }
    try {
      const res = await api('/api/treasury/transfers', {
        method: 'POST',
        body: JSON.stringify({
          from_account_code: trFrom,
          to_account_code: trTo,
          amount: Number(trAmount),
          notes: trNotes.trim(),
          user_id: currentUser?.id,
        }),
      });
      setTrAmount('');
      setTrNotes('');
      await loadTreasury();
      onDataChanged();
      onToast(isAr ? `تم التحويل المالي بنجاح (${res.transfer_no})` : `Transfer ${res.transfer_no} posted`);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleTopupWallet = async () => {
    if (!topupCustId || Number(topupAmount) <= 0) {
      onToast(isAr ? 'اختر العميل وأدخل مبلغ الشحن' : 'Select customer & amount', true);
      return;
    }
    try {
      const res = await api(`/api/customers/${topupCustId}/wallet/topup`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(topupAmount), payment_method: topupMethod }),
      });
      setTopupAmount('');
      await loadWallets();
      onDataChanged();
      onToast(
        isAr
          ? `تم شحن محفظة العميل بنجاح — الرصيد الجديد: ${fmtMoney(res.wallet_balance, sym)}`
          : `Wallet topped up — New balance: ${fmtMoney(res.wallet_balance, sym)}`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleIssueGiftCard = async () => {
    if (Number(gcAmount) <= 0) {
      onToast(isAr ? 'أدخل قيمة بطاقة الهدية' : 'Enter gift card value', true);
      return;
    }
    try {
      const card = await api('/api/gift-cards', {
        method: 'POST',
        body: JSON.stringify({
          initial_amount: Number(gcAmount),
          customer_name: gcName.trim(),
          customer_phone: gcPhone.trim(),
          payment_method: gcMethod,
        }),
      });
      setGcName('');
      setGcPhone('');
      await loadWallets();
      onDataChanged();
      onToast(
        isAr
          ? `تم إصدار بطاقة الهدية بنجاح! الكود: ${card.code} بقيمة ${fmtMoney(card.initial_amount, sym)}`
          : `Gift Card ${card.code} issued for ${fmtMoney(card.initial_amount, sym)}`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  return (
    <div className="stack-md" id="operations-hub-screen">
      {/* Navigation Tabs */}
      <div className="tabs">
        <button id="ops-tab-hr" className={`tab-btn ${tab === 'hr' ? 'active' : ''}`} onClick={() => setTab('hr')}>
          <Users size={15} />
          {isAr ? 'الموظفون والحضور والرواتب (HR)' : 'HR, Attendance & Payroll'}
        </button>
        <button
          id="ops-tab-delivery-apps"
          className={`tab-btn ${tab === 'delivery_apps' ? 'active' : ''}`}
          onClick={() => setTab('delivery_apps')}
        >
          <Truck size={15} />
          {isAr ? 'عمولات وتصفية تطبيقات التوصيل' : 'Delivery Apps Settlement'}
        </button>
        <button
          id="ops-tab-treasury"
          className={`tab-btn ${tab === 'treasury' ? 'active' : ''}`}
          onClick={() => setTab('treasury')}
        >
          <Landmark size={15} />
          {isAr ? 'الخزائن والتحويلات المالية' : 'Multi-Treasury & Transfers'}
        </button>
        <button
          id="ops-tab-wallets"
          className={`tab-btn ${tab === 'wallets' ? 'active' : ''}`}
          onClick={() => setTab('wallets')}
        >
          <Gift size={15} />
          {isAr ? 'محافظ العملاء وبطاقات الهدايا' : 'Prepaid Wallets & Gift Cards'}
        </button>
        <button
          id="ops-tab-feedback"
          className={`tab-btn ${tab === 'feedback' ? 'active' : ''}`}
          onClick={() => setTab('feedback')}
        >
          <Star size={15} />
          {isAr ? 'تقييمات وشكاوى العملاء (QR)' : 'Guest QR Feedback'}
        </button>
      </div>

      {tab === 'feedback' && <CustomerFeedbackPanel lang={lang} onToast={onToast} />}

      {/* ================= TAB 1: HR, ATTENDANCE & PAYROLL ================= */}
      {tab === 'hr' && (
        <div className="stack-md">
          <div className="grid-2" style={{ gap: 14 }}>
            {/* PIN Clock-In / Clock-Out */}
            <div className="card stack-sm">
              <div className="card-header">
                <h3 className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Clock size={16} />
                  {isAr ? 'بصمة الحضور والانصراف بالـ PIN' : 'Staff PIN Clock-In / Clock-Out'}
                </h3>
              </div>
              <div className="row-gap" style={{ gap: 8 }}>
                <input
                  id="hr-clock-pin-input"
                  type="password"
                  className="input mono"
                  style={{ flex: 1 }}
                  placeholder={isAr ? 'أدخل رمز PIN للموظف...' : 'Enter employee PIN...'}
                  value={clockPin}
                  onChange={(e) => setClockPin(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleClockByPin()}
                />
                <button id="hr-clock-pin-btn" className="btn btn-emerald" onClick={handleClockByPin}>
                  <UserCheck size={15} />
                  {isAr ? 'تسجيل حضور / انصراف' : 'Clock In / Out'}
                </button>
              </div>
            </div>

            {/* Advances / Bonuses / Deductions */}
            <div className="card stack-sm">
              <div className="card-header">
                <h3 className="card-title">{isAr ? 'سلف ومكافآت وخصومات الموظفين' : 'Advances, Bonuses & Deductions'}</h3>
              </div>
              <div className="grid-3" style={{ gap: 6 }}>
                <select id="hr-adj-emp" className="select" value={adjEmpId} onChange={(e) => setAdjEmpId(e.target.value)}>
                  {(hrData?.employees || []).map((e: any) => (
                    <option key={e.id} value={e.id}>{e.name_ar}</option>
                  ))}
                </select>
                <select id="hr-adj-type" className="select" value={adjType} onChange={(e) => setAdjType(e.target.value as any)}>
                  <option value="advance">{isAr ? 'سلفة نقدية (GL 1104)' : 'Cash Advance'}</option>
                  <option value="bonus">{isAr ? 'مكافأة / إضافي' : 'Bonus'}</option>
                  <option value="deduction">{isAr ? 'خصم / جزاء' : 'Deduction'}</option>
                </select>
                <input
                  id="hr-adj-amount"
                  type="number"
                  className="input num"
                  placeholder={isAr ? 'المبلغ' : 'Amount'}
                  value={adjAmount}
                  onChange={(e) => setAdjAmount(e.target.value)}
                />
              </div>
              <div className="row-gap" style={{ gap: 6 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder={isAr ? 'ملاحظة (اختياري)' : 'Notes...'}
                  value={adjNotes}
                  onChange={(e) => setAdjNotes(e.target.value)}
                />
                <button id="hr-adj-save-btn" className="btn btn-primary btn-sm" onClick={handleAddAdjustment}>
                  <Plus size={14} /> {isAr ? 'تسجيل' : 'Record'}
                </button>
              </div>
            </div>
          </div>

          {/* Monthly Payroll Sheet */}
          <div className="card stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div className="row-gap">
                <h3 className="card-title">{isAr ? 'مسير الرواتب الشهري وحالة الدوام' : 'Monthly Payroll & Attendance'}</h3>
                <input type="month" className="input mono" value={month} onChange={(e) => setMonth(e.target.value)} />
              </div>
              <div className="row-gap" style={{ gap: 8 }}>
                <select className="select" value={payrollAcct} onChange={(e) => setPayrollAcct(e.target.value)}>
                  <option value="1101">{isAr ? 'الصرف من صندوق الكاشير (1101)' : 'Pay from Cash (1101)'}</option>
                  <option value="1106">{isAr ? 'الصرف من الخزنة الرئيسية (1106)' : 'Pay from Main Vault (1106)'}</option>
                  <option value="1102">{isAr ? 'الصرف من البنك (1102)' : 'Pay from Bank (1102)'}</option>
                </select>
                <button id="hr-run-payroll-btn" className="btn btn-emerald" onClick={handleRunPayroll}>
                  <CheckCircle2 size={15} />
                  {isAr ? 'اعتماد وصرف كشف الرواتب (قيد محاسبي)' : 'Run & Post Payroll'}
                </button>
              </div>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{isAr ? 'الموظف' : 'Employee'}</th>
                    <th>{isAr ? 'الحالة الآن' : 'Status'}</th>
                    <th>{isAr ? 'ساعات الشهر' : 'Hours'}</th>
                    <th>{isAr ? 'الراتب الأساسي' : 'Base Salary'}</th>
                    <th>{isAr ? 'المكافآت' : 'Bonuses'}</th>
                    <th>{isAr ? 'الخصومات' : 'Deductions'}</th>
                    <th>{isAr ? 'سلف قائمة' : 'Advances'}</th>
                    <th>{isAr ? 'الصافي المستحق' : 'Net Payable'}</th>
                    <th>{isAr ? 'دوام سريع' : 'Clock'}</th>
                  </tr>
                </thead>
                <tbody>
                  {(hrData?.employees || []).map((emp: any) => (
                    <tr key={emp.id}>
                      <td><strong>{emp.name_ar}</strong></td>
                      <td>
                        <span className={`badge ${emp.is_clocked_in ? 'badge-emerald' : 'badge-neutral'}`}>
                          {emp.is_clocked_in ? (isAr ? 'على رأس العمل' : 'Clocked In') : isAr ? 'غير مسجل' : 'Off'}
                        </span>
                      </td>
                      <td className="mono">{emp.worked_hours}h</td>
                      <td className="num">{fmtMoney(emp.monthly_salary, sym)}</td>
                      <td className="num text-emerald">+{fmtMoney(emp.bonuses, sym)}</td>
                      <td className="num text-crimson">-{fmtMoney(emp.deductions, sym)}</td>
                      <td className="num text-amber">-{fmtMoney(emp.unsettled_advances, sym)}</td>
                      <td className="num"><strong>{fmtMoney(emp.net_payable, sym)}</strong></td>
                      <td>
                        <button className="btn btn-sm" onClick={() => handleClockEmployee(emp.id)}>
                          {emp.is_clocked_in ? (isAr ? 'انصراف' : 'Out') : isAr ? 'حضور' : 'In'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: DELIVERY APPS COMMISSION & SETTLEMENT ================= */}
      {tab === 'delivery_apps' && (
        <div className="stack-md">
          <div className="card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <h3 className="card-title">{isAr ? 'نسب عمولات تطبيقات التوصيل' : 'Delivery Platform Commission Rates'}</h3>
              <div className="row-gap" style={{ gap: 6 }}>
                <input type="date" className="input mono" value={dpFrom} onChange={(e) => setDpFrom(e.target.value)} />
                <span>→</span>
                <input type="date" className="input mono" value={dpTo} onChange={(e) => setDpTo(e.target.value)} />
                <button className="btn btn-sm" onClick={loadDeliveryApps}><RefreshCw size={14} /></button>
              </div>
            </div>
            <div className="row-gap" style={{ flexWrap: 'wrap', gap: 8 }}>
              {platforms.map((p) => (
                <div
                  key={p.id}
                  className="row-gap"
                  style={{
                    padding: '6px 10px',
                    borderRadius: 8,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    gap: 6,
                  }}
                >
                  <strong style={{ fontSize: 12.5 }}>{p.name_ar}</strong>
                  <input
                    id={`dp-comm-${p.id}`}
                    type="number"
                    min="0"
                    max="60"
                    step="0.5"
                    className="input num"
                    style={{ width: 64, padding: '3px 6px' }}
                    value={commEdits[p.id] ?? String(p.commission_percent)}
                    onChange={(e) => setCommEdits((prev) => ({ ...prev, [p.id]: e.target.value }))}
                  />
                  <span style={{ fontSize: 12 }}>%</span>
                  <button className="btn btn-primary btn-sm" onClick={() => handleSavePlatformComm(p)}>
                    {isAr ? 'حفظ' : 'Save'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="card stack-md">
            <h3 className="card-title">{isAr ? 'كشف مطابقة وتصفية مستحقات التطبيقات' : 'Platform Reconciliation & Settlement'}</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{isAr ? 'تطبيق التوصيل' : 'Platform'}</th>
                    <th>{isAr ? 'الطلبات' : 'Orders'}</th>
                    <th>{isAr ? 'إجمالي المبيعات' : 'Gross Sales'}</th>
                    <th>{isAr ? 'نسبة العمولة' : 'Comm %'}</th>
                    <th>{isAr ? 'قيمة العمولة (5206)' : 'Commission'}</th>
                    <th>{isAr ? 'الصافي المستحق' : 'Net Due'}</th>
                    <th>{isAr ? 'المتبقي للتسوية' : 'Unsettled'}</th>
                    <th>{isAr ? 'تسوية' : 'Settle'}</th>
                  </tr>
                </thead>
                <tbody>
                  {(dpSummary?.summary || []).map((row: any) => (
                    <tr key={row.platform_key}>
                      <td><strong>{row.name_ar}</strong></td>
                      <td className="mono">{row.orders_count}</td>
                      <td className="num">{fmtMoney(row.gross_sales, sym)}</td>
                      <td className="mono">{row.commission_percent}%</td>
                      <td className="num text-crimson">-{fmtMoney(row.commission_amount, sym)}</td>
                      <td className="num text-emerald"><strong>{fmtMoney(row.net_due, sym)}</strong></td>
                      <td className="num">{fmtMoney(row.remaining_gross, sym)}</td>
                      <td>
                        <button
                          className="btn btn-emerald btn-sm"
                          disabled={row.remaining_gross <= 0}
                          onClick={() => setSettleModal(row)}
                        >
                          {isAr ? 'تسوية وتحصيل' : 'Settle'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 3: MULTI-TREASURY & TRANSFERS ================= */}
      {tab === 'treasury' && (
        <div className="stack-md">
          <div className="kpi-grid">
            {(treasury?.accounts || []).map((a: any) => (
              <div key={a.code} className="kpi-card">
                <div className="kpi-label">
                  <span className="mono">{a.code}</span> — {isAr ? a.name_ar : a.name_en}
                </div>
                <div className="kpi-value num">{fmtMoney(a.balance, sym)}</div>
              </div>
            ))}
          </div>

          <div className="card stack-md">
            <h3 className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ArrowLeftRight size={16} />
              {isAr ? 'سند تحويل بين الخزائن والحسابات البنكية' : 'Treasury / Vault Transfer Voucher'}
            </h3>
            <div className="grid-4" style={{ gap: 10 }}>
              <div className="form-group">
                <label className="form-label">{isAr ? 'من خزنة / حساب' : 'From Account'}</label>
                <select id="tr-from-select" className="select" value={trFrom} onChange={(e) => setTrFrom(e.target.value)}>
                  {(treasury?.accounts || []).map((a: any) => (
                    <option key={a.code} value={a.code}>{a.code} — {a.name_ar}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'إلى خزنة / حساب' : 'To Account'}</label>
                <select id="tr-to-select" className="select" value={trTo} onChange={(e) => setTrTo(e.target.value)}>
                  {(treasury?.accounts || []).map((a: any) => (
                    <option key={a.code} value={a.code}>{a.code} — {a.name_ar}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'المبلغ *' : 'Amount *'}</label>
                <input
                  id="tr-amount-input"
                  type="number"
                  className="input num"
                  placeholder="500"
                  value={trAmount}
                  onChange={(e) => setTrAmount(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'البيان' : 'Notes'}</label>
                <input
                  className="input"
                  placeholder={isAr ? 'إيداع إيراد الوردية بالخزنة' : 'Shift cash drop...'}
                  value={trNotes}
                  onChange={(e) => setTrNotes(e.target.value)}
                />
              </div>
            </div>
            <div>
              <button id="tr-submit-btn" className="btn btn-primary" onClick={handleCreateTransfer}>
                <ArrowLeftRight size={15} />
                {isAr ? 'تنفيذ التحويل وترحيل القيد المحاسبي' : 'Execute Treasury Transfer'}
              </button>
            </div>

            {(treasury?.transfers || []).length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{isAr ? 'رقم السند' : 'Ref'}</th>
                      <th>{isAr ? 'من' : 'From'}</th>
                      <th>{isAr ? 'إلى' : 'To'}</th>
                      <th>{isAr ? 'المبلغ' : 'Amount'}</th>
                      <th>{isAr ? 'البيان' : 'Notes'}</th>
                      <th>{isAr ? 'التاريخ' : 'Date'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {treasury.transfers.map((tr: any) => (
                      <tr key={tr.id}>
                        <td className="mono">{tr.transfer_no}</td>
                        <td>{tr.from_name_ar || tr.from_account_code}</td>
                        <td>{tr.to_name_ar || tr.to_account_code}</td>
                        <td className="num"><strong>{fmtMoney(tr.amount, sym)}</strong></td>
                        <td>{tr.notes || '—'}</td>
                        <td className="mono">{String(tr.created_at || '').slice(0, 16)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 4: PREPAID WALLETS & GIFT CARDS ================= */}
      {tab === 'wallets' && (
        <div className="grid-2" style={{ gap: 16, alignItems: 'start' }}>
          {/* Customer Prepaid Wallet Top-Up */}
          <div className="card stack-md" id="wallet-topup-card">
            <h3 className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Wallet size={16} />
              {isAr ? 'شحن محفظة العملاء المسبقة الدفع' : 'Customer Prepaid Wallet Top-Up'}
            </h3>
            <div className="form-group">
              <label className="form-label">{isAr ? 'اختر العميل' : 'Select Customer'}</label>
              <select
                id="wallet-customer-select"
                className="select"
                value={topupCustId}
                onChange={(e) => setTopupCustId(e.target.value)}
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone}) — {isAr ? 'الرصيد:' : 'Bal:'} {fmtMoney(c.wallet_balance || 0, sym)}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid-2" style={{ gap: 8 }}>
              <div className="form-group">
                <label className="form-label">{isAr ? 'مبلغ الشحن *' : 'Top-Up Amount *'}</label>
                <input
                  id="wallet-topup-amount"
                  type="number"
                  className="input num"
                  placeholder="200"
                  value={topupAmount}
                  onChange={(e) => setTopupAmount(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'طريقة التحصيل' : 'Payment Method'}</label>
                <select className="select" value={topupMethod} onChange={(e) => setTopupMethod(e.target.value)}>
                  <option value="cash">{isAr ? 'نقداً (1101)' : 'Cash'}</option>
                  <option value="card">{isAr ? 'شبكة / مدى (1102)' : 'Card / Bank'}</option>
                </select>
              </div>
            </div>
            <button id="wallet-topup-btn" className="btn btn-emerald" onClick={handleTopupWallet}>
              <Wallet size={15} />
              {isAr ? 'شحن المحفظة وترحيل القيد (2105)' : 'Top-Up Wallet (GL 2105)'}
            </button>
          </div>

          {/* Gift Cards Issuer */}
          <div className="card stack-md" id="giftcards-card">
            <h3 className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Gift size={16} />
              {isAr ? 'إصدار وإدارة بطاقات الهدايا (Gift Cards)' : 'Gift Cards Management'}
            </h3>
            <div className="grid-3" style={{ gap: 8 }}>
              <input
                id="gc-amount-input"
                type="number"
                className="input num"
                placeholder={isAr ? 'القيمة *' : 'Amount *'}
                value={gcAmount}
                onChange={(e) => setGcAmount(e.target.value)}
              />
              <input
                className="input"
                placeholder={isAr ? 'اسم المستلم' : 'Recipient Name'}
                value={gcName}
                onChange={(e) => setGcName(e.target.value)}
              />
              <select className="select" value={gcMethod} onChange={(e) => setGcMethod(e.target.value)}>
                <option value="cash">{isAr ? 'نقداً' : 'Cash'}</option>
                <option value="card">{isAr ? 'بطاقة' : 'Card'}</option>
              </select>
            </div>
            <button id="gc-issue-btn" className="btn btn-primary" onClick={handleIssueGiftCard}>
              <CreditCard size={15} />
              {isAr ? 'إصدار بطاقة هدية جديدة' : 'Issue New Gift Card'}
            </button>

            {giftCards.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{isAr ? 'الكود' : 'Code'}</th>
                      <th>{isAr ? 'المستلم' : 'Holder'}</th>
                      <th>{isAr ? 'القيمة الأصلية' : 'Initial'}</th>
                      <th>{isAr ? 'المتبقي' : 'Remaining'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {giftCards.map((gc) => (
                      <tr key={gc.id}>
                        <td><strong className="mono text-amber">{gc.code}</strong></td>
                        <td>{gc.customer_name || '—'}</td>
                        <td className="num">{fmtMoney(gc.initial_amount, sym)}</td>
                        <td className="num text-emerald"><strong>{fmtMoney(gc.remaining_amount, sym)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Settlement Confirm Modal */}
      {settleModal && (
        <div className="modal-backdrop">
          <div className="modal modal-sm">
            <div className="modal-header">
              <h3 className="modal-title">
                {isAr ? `تسوية مستحقات ${settleModal.name_ar}` : `Settle ${settleModal.name_en}`}
              </h3>
            </div>
            <div className="modal-body stack-md">
              <div className="row-between">
                <span>{isAr ? 'إجمالي المبيعات غير المسوّاة:' : 'Gross Unsettled:'}</span>
                <strong className="num">{fmtMoney(settleModal.remaining_gross, sym)}</strong>
              </div>
              <div className="row-between text-crimson">
                <span>{isAr ? `العمولة (${settleModal.commission_percent}%):` : `Commission (${settleModal.commission_percent}%):`}</span>
                <strong className="num">
                  -{fmtMoney((settleModal.remaining_gross * settleModal.commission_percent) / 100, sym)}
                </strong>
              </div>
              <div className="row-between text-emerald" style={{ fontSize: 16 }}>
                <span>{isAr ? 'الصافي المحصّل:' : 'Net Received:'}</span>
                <strong className="num">
                  {fmtMoney(settleModal.remaining_gross * (1 - settleModal.commission_percent / 100), sym)}
                </strong>
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'حساب الإيداع' : 'Deposit Account'}</label>
                <select className="select" value={settleTreasury} onChange={(e) => setSettleTreasury(e.target.value)}>
                  <option value="1102">{isAr ? 'البنك ومدى (1102)' : 'Bank (1102)'}</option>
                  <option value="1101">{isAr ? 'صندوق الكاشير (1101)' : 'Cash (1101)'}</option>
                  <option value="1106">{isAr ? 'الخزنة الرئيسية (1106)' : 'Main Vault (1106)'}</option>
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setSettleModal(null)}>{isAr ? 'إلغاء' : 'Cancel'}</button>
              <button className="btn btn-emerald" onClick={handleConfirmSettlement}>
                {isAr ? 'تأكيد التسوية والترحيل' : 'Confirm Settlement'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
