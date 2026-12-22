import { useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  Calendar,
  CalendarDays,
  CalendarRange,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  ShieldAlert,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { api, exportRowsToCsv, fmtMoney, fmtPct, resolveAuthDownloadUrl } from '../api';
import { InvoiceModal } from '../components/InvoiceModal';
import { LossPreventionPanel } from '../components/LossPreventionPanel';
import { MenuEngineeringPanel } from '../components/MenuEngineeringPanel';
import { DICT, pickName, type Lang } from '../i18n';

interface ReportsProps {
  lang: Lang;
  settings: any;
  onToast?: (msg: string, isError?: boolean) => void;
}

export function ReportsView({ lang, settings, onToast }: ReportsProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;
  const today = new Date().toISOString().slice(0, 10);

  const [section, setSection] = useState<'profits' | 'delivery' | 'menu_eng' | 'loss_prev' | 'audit'>('profits');
  const [period, setPeriod] = useState<'daily' | 'monthly' | 'yearly' | 'custom'>('monthly');
  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedMonth, setSelectedMonth] = useState(today.slice(0, 7));
  const [selectedYear, setSelectedYear] = useState(today.slice(0, 4));
  const [customFrom, setCustomFrom] = useState(`${today.slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(today);

  // Profit report state
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Delivery & Drivers report state
  const [drivers, setDrivers] = useState<any[]>([]);
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [deliveryData, setDeliveryData] = useState<any>(null);
  const [loadingDelivery, setLoadingDelivery] = useState(false);

  // Audit Log state
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Add Driver Modal state
  const [showAddDriver, setShowAddDriver] = useState(false);
  const [driverForm, setDriverForm] = useState({
    name_ar: '',
    name_en: '',
    phone: '',
    vehicle_info: '',
  });
  const [savingDriver, setSavingDriver] = useState(false);

  // Invoice Reprint / PDF Modal state
  const [invoiceOrder, setInvoiceOrder] = useState<any>(null);

  const buildPeriodParams = () => {
    const params = new URLSearchParams({ period });
    if (period === 'daily') params.set('date', selectedDate);
    else if (period === 'monthly') params.set('month', selectedMonth);
    else if (period === 'yearly') params.set('year', selectedYear);
    else {
      params.set('from', customFrom);
      params.set('to', customTo);
    }
    return params;
  };

  const loadProfitReport = async () => {
    setLoading(true);
    try {
      const params = buildPeriodParams();
      const res = await api(`/api/reports/profits?${params.toString()}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  const loadDeliveryReport = async () => {
    setLoadingDelivery(true);
    try {
      const params = buildPeriodParams();
      if (selectedDriverId) params.set('driver_id', selectedDriverId);
      const [repRes, drvRes] = await Promise.all([
        api(`/api/reports/delivery?${params.toString()}`),
        api('/api/drivers'),
      ]);
      setDeliveryData(repRes);
      setDrivers(drvRes || []);
    } finally {
      setLoadingDelivery(false);
    }
  };

  const loadAuditLogs = async () => {
    setLoadingAudit(true);
    try {
      const res = await api('/api/audit-logs?limit=200');
      setAuditLogs(res || []);
    } finally {
      setLoadingAudit(false);
    }
  };

  useEffect(() => {
    if (section === 'profits') {
      loadProfitReport();
    } else if (section === 'delivery') {
      loadDeliveryReport();
    } else {
      loadAuditLogs();
    }
  }, [section, period, selectedDate, selectedMonth, selectedYear, customFrom, customTo, selectedDriverId]);

  const handleExportExcel = async () => {
    try {
      const from = section === 'profits' ? (data?.fromDate || today) : (deliveryData?.fromDate || today);
      const to = section === 'profits' ? (data?.toDate || today) : (deliveryData?.toDate || today);
      const url = resolveAuthDownloadUrl(`/api/reports/export-excel?type=${section}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      const res = await fetch(url);
      if (!res.ok) throw new Error('Excel export failed');
      const blob = await res.blob();
      const dl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dl;
      a.download = `mahmoud-restaurant-${section}-${from}-to-${to}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dl), 1000);
      onToast?.(isAr ? 'تم تصدير التقرير بصيغة Excel بنجاح' : 'Excel report exported successfully');
    } catch (e: any) {
      onToast?.(e.message, true);
    }
  };

  const handleOpenInvoice = async (orderId: number) => {
    try {
      const ord = await api(`/api/orders/${orderId}`);
      setInvoiceOrder(ord);
    } catch (e: any) {
      onToast?.(e.message, true);
    }
  };

  const handleAddDriver = async () => {
    if (!driverForm.name_ar.trim()) {
      onToast?.(isAr ? 'يرجى إدخال اسم السائق' : 'Enter driver name', true);
      return;
    }
    setSavingDriver(true);
    try {
      await api('/api/drivers', {
        method: 'POST',
        body: JSON.stringify({
          name_ar: driverForm.name_ar.trim(),
          name_en: driverForm.name_en.trim() || driverForm.name_ar.trim(),
          phone: driverForm.phone.trim(),
          vehicle_info: driverForm.vehicle_info.trim(),
        }),
      });
      setShowAddDriver(false);
      setDriverForm({ name_ar: '', name_en: '', phone: '', vehicle_info: '' });
      await loadDeliveryReport();
      onToast?.(isAr ? 'تمت إضافة السائق بنجاح' : 'Driver added successfully');
    } catch (e: any) {
      onToast?.(e.message, true);
    } finally {
      setSavingDriver(false);
    }
  };

  const handleToggleDriverActive = async (drv: any) => {
    try {
      await api(`/api/drivers/${drv.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: drv.is_active ? 0 : 1 }),
      });
      await loadDeliveryReport();
      onToast?.(
        drv.is_active
          ? isAr ? 'تم إيقاف السائق مؤقتاً' : 'Driver deactivated'
          : isAr ? 'تم تفعيل السائق' : 'Driver activated',
      );
    } catch (e: any) {
      onToast?.(e.message, true);
    }
  };

  const handleExportCsv = () => {
    if (section === 'delivery') {
      if (!deliveryData) return;
      exportRowsToCsv(
        `mahmoud-restaurant-delivery-report-${period}-${deliveryData.fromDate}-to-${deliveryData.toDate}.csv`,
        [
          t.invoiceNo,
          t.date,
          isAr ? 'السائق' : 'Driver',
          isAr ? 'العميل' : 'Customer',
          isAr ? 'هاتف العميل' : 'Phone',
          isAr ? 'العنوان' : 'Address',
          isAr ? 'جهة التوصيل' : 'Provider',
          t.total,
          t.status,
        ],
        (deliveryData.orders || []).map((o: any) => [
          o.order_no,
          String(o.created_at).slice(0, 19).replace('T', ' '),
          o.driver_ref_name_ar || o.driver_name || '',
          o.customer_name || '',
          o.customer_phone || '',
          o.customer_address || '',
          o.delivery_provider || '',
          o.total_amount,
          o.status,
        ]),
      );
      return;
    }

    if (!data) return;
    exportRowsToCsv(
      `mahmoud-restaurant-profit-report-${period}-${data.fromDate}-to-${data.toDate}.csv`,
      [
        isAr ? 'الفترة' : 'Period',
        isAr ? 'الفواتير' : 'Orders',
        isAr ? 'المبيعات' : 'Sales',
        isAr ? 'الخصومات' : 'Discounts',
        isAr ? 'صافي الإيراد' : 'Net Revenue',
        'COGS',
        isAr ? 'المصروفات' : 'Expenses',
        isAr ? 'مجمل الربح' : 'Gross Profit',
        isAr ? 'صافي الربح' : 'Net Profit',
      ],
      (data.buckets || []).map((b: any) => [
        b.label,
        b.ordersCount,
        b.sales,
        b.discounts,
        b.netRevenue,
        b.cogs,
        b.expenses,
        b.grossProfit,
        b.netProfit,
      ]),
    );
  };

  const maxBucket = Math.max(
    1,
    ...(data?.buckets || []).map((b: any) => Math.max(Math.abs(Number(b.sales || 0)), Math.abs(Number(b.netProfit || 0)))),
  );

  const summary = data?.summary;
  const delSummary = deliveryData?.summary;

  return (
    <div className="stack-md">
      {/* Top Report Type Switcher: Profits vs Delivery & Drivers */}
      <div className="row-between no-print" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
          <button
            id="reports-tab-profits"
            className={`tab-btn ${section === 'profits' ? 'active' : ''}`}
            onClick={() => setSection('profits')}
          >
            <BarChart3 size={16} />
            {isAr ? 'تقارير المبيعات والأرباح' : 'Sales & Profit Reports'}
          </button>
          <button
            id="reports-tab-delivery"
            className={`tab-btn ${section === 'delivery' ? 'active' : ''}`}
            onClick={() => setSection('delivery')}
          >
            <Truck size={16} />
            {isAr ? 'تقارير التوصيل والسائقين' : 'Delivery & Drivers Report'}
          </button>
          <button
            id="reports-tab-menu-eng"
            className={`tab-btn ${section === 'menu_eng' ? 'active' : ''}`}
            onClick={() => setSection('menu_eng')}
          >
            <Award size={16} />
            {isAr ? 'هندسة القائمة (Menu Engineering)' : 'Menu Engineering'}
          </button>
          <button
            id="reports-tab-loss-prev"
            className={`tab-btn ${section === 'loss_prev' ? 'active' : ''}`}
            onClick={() => setSection('loss_prev')}
          >
            <ShieldAlert size={16} />
            {isAr ? 'الرقابة وكشف التلاعب' : 'Loss Prevention'}
          </button>
          <button
            id="reports-tab-audit"
            className={`tab-btn ${section === 'audit' ? 'active' : ''}`}
            onClick={() => setSection('audit')}
          >
            <ShieldAlert size={16} />
            {isAr ? 'سجل العمليات (Audit Log)' : 'Audit Log'}
          </button>
        </div>

        {section === 'delivery' && (
          <button
            id="delivery-add-driver-btn"
            className="btn btn-primary btn-sm"
            onClick={() => setShowAddDriver(true)}
          >
            <Plus size={14} />
            {isAr ? 'إضافة سائق جديد' : 'Add Delivery Driver'}
          </button>
        )}
      </div>

      {section === 'menu_eng' && <MenuEngineeringPanel lang={lang} settings={settings} />}
      {section === 'loss_prev' && <LossPreventionPanel lang={lang} settings={settings} />}

      {/* Period Selector & Date Pickers (Shared across Profits & Delivery) */}
      <div className="card no-print" style={{ display: section === 'menu_eng' || section === 'loss_prev' ? 'none' : undefined }}>
        <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
            <button
              id="rep-period-daily"
              className={`tab-btn ${period === 'daily' ? 'active' : ''}`}
              onClick={() => setPeriod('daily')}
            >
              <Calendar size={15} />
              {isAr ? 'تقرير يومي' : 'Daily'}
            </button>
            <button
              id="rep-period-monthly"
              className={`tab-btn ${period === 'monthly' ? 'active' : ''}`}
              onClick={() => setPeriod('monthly')}
            >
              <CalendarDays size={15} />
              {isAr ? 'تقرير شهري' : 'Monthly'}
            </button>
            <button
              id="rep-period-yearly"
              className={`tab-btn ${period === 'yearly' ? 'active' : ''}`}
              onClick={() => setPeriod('yearly')}
            >
              <BarChart3 size={15} />
              {isAr ? 'تقرير سنوي' : 'Yearly'}
            </button>
            <button
              id="rep-period-custom"
              className={`tab-btn ${period === 'custom' ? 'active' : ''}`}
              onClick={() => setPeriod('custom')}
            >
              <CalendarRange size={15} />
              {isAr ? 'فترة محددة' : 'Custom'}
            </button>
          </div>

          <div className="row-gap" style={{ flexWrap: 'wrap' }}>
            {section === 'delivery' && (
              <select
                id="delivery-driver-filter"
                className="select"
                style={{ width: 170 }}
                value={selectedDriverId}
                onChange={(e) => setSelectedDriverId(e.target.value)}
              >
                <option value="">{isAr ? 'جميع السائقين' : 'All Drivers'}</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {isAr ? d.name_ar : d.name_en}
                  </option>
                ))}
              </select>
            )}

            {period === 'daily' && (
              <input
                id="rep-date-input"
                type="date"
                className="input mono"
                style={{ width: 150 }}
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
              />
            )}
            {period === 'monthly' && (
              <input
                id="rep-month-input"
                type="month"
                className="input mono"
                style={{ width: 155 }}
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
              />
            )}
            {period === 'yearly' && (
              <input
                id="rep-year-input"
                type="number"
                min={2020}
                max={2035}
                className="input mono"
                style={{ width: 100 }}
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
              />
            )}
            {period === 'custom' && (
              <>
                <input
                  id="rep-custom-from"
                  type="date"
                  className="input mono"
                  style={{ width: 140 }}
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                />
                <span className="text-muted">→</span>
                <input
                  id="rep-custom-to"
                  type="date"
                  className="input mono"
                  style={{ width: 140 }}
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                />
              </>
            )}

            <button
              id="reports-export-excel-btn"
              className="btn btn-emerald btn-sm"
              onClick={handleExportExcel}
            >
              <FileSpreadsheet size={14} />
              {isAr ? 'تصدير إكسل (.xlsx)' : 'Export Excel'}
            </button>
            <button
              className="btn btn-sm"
              onClick={handleExportCsv}
              disabled={section === 'profits' ? !data : section === 'delivery' ? !deliveryData : true}
            >
              <Download size={14} />
              {t.exportCsv}
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => window.print()}>
              <Printer size={14} />
              {t.print}
            </button>
          </div>
        </div>
      </div>

      {/* SECTION 1: SALES & PROFIT REPORTS */}
      {section === 'profits' && (
        loading || !data ? (
          <div className="card" style={{ textAlign: 'center', padding: 44 }}>
            {isAr ? 'جاري تجهيز التقرير والأرباح...' : 'Calculating periodic report & profits...'}
          </div>
        ) : (
          <div className="stack-md printable-area">
            <div className="row-between">
              <div>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
                  {isAr ? 'تقرير المبيعات والأرباح التفصيلي' : 'Detailed Sales & Profit Report'} —{' '}
                  {isAr ? settings?.restaurant_name_ar : settings?.restaurant_name_en}
                </h2>
                <div className="text-muted" style={{ fontSize: 12.5 }}>
                  {isAr ? 'الفترة من' : 'Period:'}{' '}
                  <strong className="mono">{data.fromDate}</strong> {isAr ? 'إلى' : 'to'}{' '}
                  <strong className="mono">{data.toDate}</strong> ({summary.ordersCount}{' '}
                  {isAr ? 'فاتورة' : 'invoices'})
                </div>
              </div>
            </div>

            <div className="grid-4">
              <div className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">{isAr ? 'إجمالي المبيعات' : 'Gross Sales'}</span>
                  <span className="kpi-icon"><Wallet size={17} /></span>
                </div>
                <div className="kpi-value num">{fmtMoney(summary.grossSalesIncTax, sym)}</div>
                <div className="kpi-meta">
                  {isAr ? 'صافي الإيراد:' : 'Net Rev:'} <strong className="num">{fmtMoney(summary.netRevenue, sym)}</strong>
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">{isAr ? 'تكلفة البضاعة والهالك (COGS)' : 'Food Cost & Waste (COGS)'}</span>
                  <span className="kpi-icon amber"><TrendingDown size={17} /></span>
                </div>
                <div className="kpi-value num">{fmtMoney(summary.totalCogs, sym)}</div>
                <div className="kpi-meta">
                  {isAr ? 'نسبة التكلفة:' : 'Food Cost:'} <strong className="num">{fmtPct(summary.foodCostPct)}</strong>
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">{t.grossProfit}</span>
                  <span className="kpi-icon emerald"><TrendingUp size={17} /></span>
                </div>
                <div className="kpi-value num text-emerald">{fmtMoney(summary.grossProfit, sym)}</div>
                <div className="kpi-meta">
                  {isAr ? 'هامش مجمل الربح:' : 'Gross Margin:'} <strong className="num">{fmtPct(summary.grossMarginPct)}</strong>
                </div>
              </div>

              <div
                className="kpi-card"
                style={{
                  background: summary.netProfit >= 0 ? 'var(--emerald-soft)' : 'var(--crimson-soft)',
                  borderColor: summary.netProfit >= 0 ? 'hsl(152, 48%, 74%)' : 'hsl(0, 62%, 82%)',
                }}
              >
                <div className="kpi-top">
                  <span className="kpi-label">{isAr ? 'صافي الربح النهائي' : 'Net Profit'}</span>
                  <span className={`kpi-icon ${summary.netProfit >= 0 ? 'emerald' : 'crimson'}`}>
                    {summary.netProfit >= 0 ? <TrendingUp size={17} /> : <TrendingDown size={17} />}
                  </span>
                </div>
                <div className={`kpi-value num ${summary.netProfit >= 0 ? 'text-emerald' : 'text-crimson'}`}>
                  {fmtMoney(summary.netProfit, sym)}
                </div>
                <div className="kpi-meta">
                  {isAr ? 'المصروفات:' : 'OpEx:'} <strong className="num">{fmtMoney(summary.operatingExpenses)}</strong> •{' '}
                  <strong className="num">{fmtPct(summary.netMarginPct)}</strong>
                </div>
              </div>
            </div>

            <div className="grid-asymmetric">
              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">
                    {isAr ? 'المبيعات مقابل صافي الربح خلال الفترة' : 'Sales vs. Net Profit Trend'}
                  </h3>
                  <div className="row-gap" style={{ fontSize: 12 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--accent)' }} />
                      {isAr ? 'المبيعات' : 'Sales'}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--emerald)' }} />
                      {isAr ? 'مجمل الربح' : 'Gross Profit'}
                    </span>
                  </div>
                </div>
                {!data.buckets?.length ? (
                  <div className="text-muted" style={{ textAlign: 'center', padding: 48 }}>
                    {isAr ? 'لا توجد مبيعات أو حركات مسجلة في هذه الفترة' : 'No sales or transactions in this period'}
                  </div>
                ) : (
                  <div className="bar-chart" style={{ overflowX: 'auto' }}>
                    {data.buckets.map((b: any) => {
                      const salesH = Math.max(4, Math.round((Math.abs(Number(b.sales)) / maxBucket) * 140));
                      const gpH = Math.max(4, Math.round((Math.max(0, Number(b.grossProfit)) / maxBucket) * 140));
                      return (
                        <div className="bar-col" key={b.label} style={{ minWidth: 38 }}>
                          <div className="bar-pair" title={`${b.label}: Sales ${b.sales} | GP ${b.grossProfit}`}>
                            <div className="bar-fill sales" style={{ height: salesH }} />
                            <div className="bar-fill" style={{ height: gpH, background: 'var(--emerald)' }} />
                          </div>
                          <span className="bar-label">{String(b.label).length > 7 ? String(b.label).slice(5) : b.label}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="card stack-md">
                <h3 className="card-title" style={{ margin: 0 }}>
                  {isAr ? 'ملخص التحصيل والضرائب' : 'Collection & Tax Summary'}
                </h3>
                <div className="stack-sm">
                  <div className="row-between"><span>{t.cash}:</span><strong className="num">{fmtMoney(data.byPayment.cash, sym)}</strong></div>
                  <div className="row-between"><span>{t.card}:</span><strong className="num">{fmtMoney(data.byPayment.card, sym)}</strong></div>
                  <div className="row-between"><span>{t.delivery}:</span><strong className="num">{fmtMoney(data.byPayment.delivery, sym)}</strong></div>
                  <hr style={{ border: 'none', borderTop: '1px solid var(--border-color)', width: '100%' }} />
                  <div className="row-between"><span>{t.discount}:</span><strong className="num text-crimson">-{fmtMoney(summary.discounts, sym)}</strong></div>
                  <div className="row-between"><span>{isAr ? 'ضريبة القيمة المضافة:' : 'VAT Collected:'}</span><strong className="num">{fmtMoney(summary.vatCollected, sym)}</strong></div>
                  <div className="row-between"><span>{isAr ? 'متوسط الفاتورة:' : 'Avg Invoice:'}</span><strong className="num">{fmtMoney(summary.avgOrderValue, sym)}</strong></div>
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h3 className="card-title">
                  {period === 'daily'
                    ? isAr ? 'التفصيل بالساعة' : 'Hourly Breakdown'
                    : period === 'yearly'
                      ? isAr ? 'التفصيل الشهري للسنة' : 'Month-by-Month Breakdown'
                      : isAr ? 'التفصيل اليومي للفترة' : 'Day-by-Day Breakdown'}
                </h3>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{isAr ? 'الفترة' : 'Period'}</th>
                      <th>{isAr ? 'الفواتير' : 'Orders'}</th>
                      <th style={{ textAlign: 'end' }}>{isAr ? 'المبيعات' : 'Sales'}</th>
                      <th style={{ textAlign: 'end' }}>{t.discount}</th>
                      <th style={{ textAlign: 'end' }}>COGS</th>
                      <th style={{ textAlign: 'end' }}>{isAr ? 'المصروفات' : 'Expenses'}</th>
                      <th style={{ textAlign: 'end' }}>{t.grossProfit}</th>
                      <th style={{ textAlign: 'end' }}>{isAr ? 'صافي الربح' : 'Net Profit'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!data.buckets?.length ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: 'center', padding: 24 }} className="text-muted">
                          {isAr ? 'لا توجد بيانات لهذه الفترة' : 'No records for this period'}
                        </td>
                      </tr>
                    ) : (
                      data.buckets.map((b: any) => (
                        <tr key={b.label}>
                          <td className="mono" style={{ fontWeight: 700 }}>{b.label}</td>
                          <td className="num">{b.ordersCount}</td>
                          <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(b.sales)}</td>
                          <td className="num text-crimson" style={{ textAlign: 'end' }}>{b.discounts > 0 ? fmtMoney(b.discounts) : '—'}</td>
                          <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(b.cogs)}</td>
                          <td className="num" style={{ textAlign: 'end' }}>{b.expenses > 0 ? fmtMoney(b.expenses) : '—'}</td>
                          <td className="num text-emerald" style={{ textAlign: 'end', fontWeight: 700 }}>{fmtMoney(b.grossProfit)}</td>
                          <td
                            className={`num ${b.netProfit >= 0 ? 'text-emerald' : 'text-crimson'}`}
                            style={{ textAlign: 'end', fontWeight: 800 }}
                          >
                            {fmtMoney(b.netProfit, sym)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>{t.total}</td>
                      <td className="num">{summary.ordersCount}</td>
                      <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(summary.grossSalesIncTax, sym)}</td>
                      <td className="num text-crimson" style={{ textAlign: 'end' }}>{fmtMoney(summary.discounts)}</td>
                      <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(summary.totalCogs)}</td>
                      <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(summary.operatingExpenses)}</td>
                      <td className="num text-emerald" style={{ textAlign: 'end' }}>{fmtMoney(summary.grossProfit, sym)}</td>
                      <td
                        className={`num ${summary.netProfit >= 0 ? 'text-emerald' : 'text-crimson'}`}
                        style={{ textAlign: 'end' }}
                      >
                        {fmtMoney(summary.netProfit, sym)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <div className="grid-2">
              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">{isAr ? 'ربحية الأصناف في الفترة' : 'Product Profitability'}</h3>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{isAr ? 'المنتج' : 'Product'}</th>
                        <th>{t.quantity}</th>
                        <th style={{ textAlign: 'end' }}>{isAr ? 'الإيراد' : 'Rev'}</th>
                        <th style={{ textAlign: 'end' }}>{isAr ? 'الربح' : 'Profit'}</th>
                        <th>{t.margin}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {!data.topProducts?.length ? (
                        <tr><td colSpan={5} style={{ textAlign: 'center' }} className="text-muted">—</td></tr>
                      ) : (
                        data.topProducts.map((p: any) => (
                          <tr key={p.menu_item_id}>
                            <td><strong>{isAr ? p.item_name_ar : p.item_name_en}</strong></td>
                            <td className="num">{p.qty_sold}</td>
                            <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(p.revenue)}</td>
                            <td className="num text-emerald" style={{ textAlign: 'end', fontWeight: 700 }}>{fmtMoney(p.profit)}</td>
                            <td><span className="badge badge-emerald">{fmtPct(p.marginPct)}</span></td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">{isAr ? 'تفصيل المصروفات التشغيلية' : 'Operating Expenses Breakdown'}</h3>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t.accountCode}</th>
                        <th>{t.accountName}</th>
                        <th style={{ textAlign: 'end' }}>{t.total} ({sym})</th>
                      </tr>
                    </thead>
                    <tbody>
                      {!data.expenseBreakdown?.length ? (
                        <tr><td colSpan={3} style={{ textAlign: 'center' }} className="text-muted">—</td></tr>
                      ) : (
                        data.expenseBreakdown.map((e: any) => (
                          <tr key={e.code}>
                            <td className="mono">{e.code}</td>
                            <td>{pickName(e, lang)}</td>
                            <td className="num" style={{ textAlign: 'end', fontWeight: 700 }}>{fmtMoney(e.net_balance)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={2}>{t.total}</td>
                        <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(summary.operatingExpenses, sym)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )
      )}

      {/* SECTION 2: DEDICATED DELIVERY & DRIVERS REPORT */}
      {section === 'delivery' && (
        loadingDelivery || !deliveryData ? (
          <div className="card" style={{ textAlign: 'center', padding: 44 }}>
            {isAr ? 'جاري تحميل تقارير التوصيل والسائقين...' : 'Loading delivery & driver reports...'}
          </div>
        ) : (
          <div className="stack-md printable-area" id="delivery-report-panel">
            <div>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
                {isAr ? 'تقرير التوصيل وأداء السائقين المنفصل' : 'Dedicated Delivery & Drivers Report'} —{' '}
                {isAr ? settings?.restaurant_name_ar : settings?.restaurant_name_en}
              </h2>
              <div className="text-muted" style={{ fontSize: 12.5 }}>
                {isAr ? 'الفترة من' : 'Period:'}{' '}
                <strong className="mono">{deliveryData.fromDate}</strong> {isAr ? 'إلى' : 'to'}{' '}
                <strong className="mono">{deliveryData.toDate}</strong>
              </div>
            </div>

            {/* 4 Delivery KPIs */}
            <div className="grid-4">
              <div className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">{isAr ? 'إجمالي مبيعات التوصيل' : 'Delivery Sales'}</span>
                  <span className="kpi-icon"><Truck size={17} /></span>
                </div>
                <div className="kpi-value num">{fmtMoney(delSummary.totalSales, sym)}</div>
                <div className="kpi-meta">
                  {isAr ? 'الخصومات:' : 'Discounts:'} <strong className="num">{fmtMoney(delSummary.totalDiscounts, sym)}</strong>
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">{isAr ? 'عدد طلبات التوصيل' : 'Delivery Orders'}</span>
                  <span className="kpi-icon blue"><ShoppingBag size={17} /></span>
                </div>
                <div className="kpi-value num">{delSummary.ordersCount}</div>
                <div className="kpi-meta">{isAr ? 'طلبات مدفوعة ومنفذة' : 'Completed & paid deliveries'}</div>
              </div>

              <div className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">{isAr ? 'متوسط طلب التوصيل' : 'Avg Delivery Order'}</span>
                  <span className="kpi-icon emerald"><Wallet size={17} /></span>
                </div>
                <div className="kpi-value num text-emerald">{fmtMoney(delSummary.avgOrder, sym)}</div>
                <div className="kpi-meta">{isAr ? 'لكل فاتورة توصيل' : 'Per delivery invoice'}</div>
              </div>

              <div className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">{isAr ? 'السائقون النشطون' : 'Active Drivers'}</span>
                  <span className="kpi-icon amber"><Users size={17} /></span>
                </div>
                <div className="kpi-value num">{delSummary.activeDriversCount}</div>
                <div className="kpi-meta">{isAr ? 'مسجلون في النظام' : 'Registered in fleet'}</div>
              </div>
            </div>

            {/* Driver Performance Breakdown & Registered Drivers + Providers */}
            <div className="grid-2">
              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">
                    <UserCheck size={16} style={{ marginInlineEnd: 6, color: 'var(--accent)' }} />
                    {isAr ? 'ملخص الطلبات والمبيعات حسب السائق' : 'Orders & Sales by Driver'}
                  </h3>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{isAr ? 'السائق' : 'Driver'}</th>
                        <th>{isAr ? 'عدد التوصيلات' : 'Orders'}</th>
                        <th style={{ textAlign: 'end' }}>{isAr ? 'الخصم' : 'Discount'}</th>
                        <th style={{ textAlign: 'end' }}>{isAr ? 'إجمالي التحصيل' : 'Total Sales'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {!deliveryData.byDriver?.length ? (
                        <tr>
                          <td colSpan={4} style={{ textAlign: 'center', padding: 20 }} className="text-muted">
                            {isAr ? 'لا توجد طلبات توصيل في هذه الفترة' : 'No delivery orders in this period'}
                          </td>
                        </tr>
                      ) : (
                        deliveryData.byDriver.map((drv: any, idx: number) => (
                          <tr
                            key={idx}
                            style={{ cursor: drv.driver_id ? 'pointer' : 'default' }}
                            onClick={() => drv.driver_id && setSelectedDriverId(String(drv.driver_id))}
                          >
                            <td>
                              <strong>{drv.driver_name}</strong>
                              {drv.driver_phone && (
                                <div className="mono text-muted" style={{ fontSize: 11.5 }}>{drv.driver_phone}</div>
                              )}
                            </td>
                            <td className="num">
                              <span className="badge badge-blue">{drv.orders_count}</span>
                            </td>
                            <td className="num text-crimson" style={{ textAlign: 'end' }}>
                              {drv.discounts > 0 ? fmtMoney(drv.discounts) : '—'}
                            </td>
                            <td className="num text-emerald" style={{ textAlign: 'end', fontWeight: 800 }}>
                              {fmtMoney(drv.total_sales, sym)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card stack-md">
                <div className="card-header" style={{ marginBottom: 0 }}>
                  <h3 className="card-title">
                    <Truck size={16} style={{ marginInlineEnd: 6, color: 'var(--slate-blue)' }} />
                    {isAr ? 'إدارة السائقين وشركات التوصيل' : 'Drivers Fleet & Providers'}
                  </h3>
                </div>

                {deliveryData.byProvider?.length > 0 && (
                  <div className="stack-sm" style={{ gap: 6 }}>
                    <div style={{ fontSize: 12, fontWeight: 700 }} className="text-muted">
                      {isAr ? 'التوزيع حسب جهة التوصيل:' : 'By Delivery Provider:'}
                    </div>
                    {deliveryData.byProvider.map((p: any) => (
                      <div key={p.provider} className="row-between" style={{ padding: '6px 10px', background: 'var(--bg-subtle)', borderRadius: 8 }}>
                        <strong>
                          {p.provider === 'In-House Delivery' && isAr ? 'توصيل المطعم المباشر' : p.provider}
                        </strong>
                        <div className="row-gap">
                          <span className="badge badge-neutral">{p.orders_count} {isAr ? 'طلب' : 'orders'}</span>
                          <strong className="num">{fmtMoney(p.total_sales, sym)}</strong>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="stack-sm" style={{ gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 700 }} className="text-muted">
                    {isAr ? `السائقون المسجلون (${drivers.length}):` : `Registered Drivers (${drivers.length}):`}
                  </div>
                  {!drivers.length ? (
                    <div className="text-muted" style={{ fontSize: 12.5 }}>
                      {isAr ? 'لم يتم تسجيل سائقين بعد — اضغط "إضافة سائق جديد".' : 'No drivers registered yet.'}
                    </div>
                  ) : (
                    drivers.map((d) => (
                      <div key={d.id} className="row-between" style={{ padding: '7px 10px', border: '1px solid var(--border-color)', borderRadius: 8 }}>
                        <div>
                          <strong>{isAr ? d.name_ar : d.name_en}</strong>
                          <div className="text-muted" style={{ fontSize: 11.5 }}>
                            {d.phone ? `📞 ${d.phone}` : ''}{d.vehicle_info ? ` • 🛵 ${d.vehicle_info}` : ''}
                          </div>
                        </div>
                        <div className="row-gap">
                          <span className={`badge ${d.is_active ? 'badge-emerald' : 'badge-neutral'}`}>
                            {d.is_active ? (isAr ? 'نشط' : 'Active') : (isAr ? 'متوقف' : 'Inactive')}
                          </span>
                          <button
                            className="btn btn-sm no-print"
                            onClick={() => handleToggleDriverActive(d)}
                          >
                            {d.is_active ? (isAr ? 'إيقاف' : 'Disable') : (isAr ? 'تفعيل' : 'Enable')}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Detailed Delivery Orders Log (Who delivered which order!) */}
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">
                  {isAr ? 'سجل طلبات التوصيل التفصيلي (السائق والعميل)' : 'Detailed Delivery Orders Log (Driver & Customer)'}
                </h3>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t.invoiceNo}</th>
                      <th>{t.date}</th>
                      <th>{isAr ? 'السائق المكلّف' : 'Delivered By (Driver)'}</th>
                      <th>{isAr ? 'العميل والعنوان' : 'Customer & Address'}</th>
                      <th>{isAr ? 'جهة التوصيل' : 'Provider'}</th>
                      <th style={{ textAlign: 'end' }}>{t.total}</th>
                      <th>{t.status}</th>
                      <th className="no-print">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!deliveryData.orders?.length ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: 'center', padding: 24 }} className="text-muted">
                          {isAr ? 'لا توجد طلبات توصيل مسجلة في هذه الفترة' : 'No delivery orders found in this period'}
                        </td>
                      </tr>
                    ) : (
                      deliveryData.orders.map((o: any) => {
                        const drvName = o.driver_ref_name_ar || o.driver_name || (isAr ? 'غير محدد' : 'Unassigned');
                        return (
                          <tr key={o.id}>
                            <td className="mono" style={{ fontWeight: 700 }}>{o.order_no}</td>
                            <td className="mono" style={{ fontSize: 12 }}>{String(o.created_at).slice(0, 16).replace('T', ' ')}</td>
                            <td>
                              <strong style={{ color: o.driver_id || o.driver_name ? 'var(--slate-blue)' : 'var(--text-muted)' }}>
                                🛵 {drvName}
                              </strong>
                              {o.driver_phone && (
                                <div className="mono text-muted" style={{ fontSize: 11.5 }}>{o.driver_phone}</div>
                              )}
                            </td>
                            <td>
                              {o.customer_name && <div><strong>{o.customer_name}</strong></div>}
                              <div className="text-muted" style={{ fontSize: 11.5 }}>
                                {o.customer_phone ? `📞 ${o.customer_phone}` : ''}{' '}
                                {o.customer_address ? `• 📍 ${o.customer_address}` : ''}
                              </div>
                            </td>
                            <td>
                              {o.delivery_provider === 'In-House Delivery' && isAr
                                ? 'توصيل المطعم المباشر'
                                : o.delivery_provider || '—'}
                            </td>
                            <td className="num" style={{ textAlign: 'end', fontWeight: 800 }}>
                              {fmtMoney(o.total_amount, sym)}
                            </td>
                            <td>
                              <span className={`badge ${o.status === 'paid' ? 'badge-emerald' : 'badge-crimson'}`}>
                                {t[o.status as 'paid' | 'refunded' | 'open'] || o.status}
                              </span>
                            </td>
                            <td className="no-print">
                              <button className="btn btn-sm" onClick={() => handleOpenInvoice(o.id)}>
                                <FileText size={13} />
                                {isAr ? 'طباعة / PDF' : 'Print / PDF'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )
      )}

      {/* SECTION 3: SECURITY AUDIT LOG (سجل مراقبة العمليات) */}
      {section === 'audit' && (
        <div className="card" id="audit-log-panel">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <ShieldAlert size={16} style={{ marginInlineEnd: 6, color: 'var(--crimson)' }} />
                {isAr ? 'سجل مراقبة العمليات الحساسة (Audit Log)' : 'Security & Operations Audit Log'}
              </h2>
              <p className="card-subtitle">
                {isAr
                  ? 'توثيق تلقائي لكل عمليات المرتجع، الإلغاء بـ PIN المدير، الخصومات، نقل/دمج الطاولات، إغلاق الورديات، والجرد الفعلي.'
                  : 'Automatic trail of refunds, manager-PIN item voids, discounts, table transfers/merges, shift closures, and stocktakes.'}
              </p>
            </div>
            <button className="btn btn-emerald btn-sm" onClick={handleExportExcel}>
              <FileSpreadsheet size={14} />
              {isAr ? 'تصدير السجل إكسل' : 'Export Audit Excel'}
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{isAr ? 'التاريخ والوقت' : 'Timestamp'}</th>
                  <th>{isAr ? 'المستخدم' : 'User'}</th>
                  <th>{isAr ? 'العملية' : 'Action'}</th>
                  <th>{isAr ? 'المرجع' : 'Ref'}</th>
                  <th style={{ textAlign: 'end' }}>{isAr ? 'المبلغ' : 'Amount'}</th>
                  <th>{isAr ? 'التفاصيل' : 'Details'}</th>
                </tr>
              </thead>
              <tbody>
                {loadingAudit ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 24 }} className="text-muted">
                      {isAr ? 'جاري تحميل سجل المراقبة...' : 'Loading audit logs...'}
                    </td>
                  </tr>
                ) : !auditLogs.length ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 28 }} className="text-muted">
                      {isAr ? 'لا توجد عمليات مسجلة بعد.' : 'No audit events recorded yet.'}
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {String(log.created_at || '').slice(0, 19).replace('T', ' ')}
                      </td>
                      <td><strong>{log.user_name}</strong></td>
                      <td>
                        <span
                          className={`badge ${
                            String(log.action).includes('void') || String(log.action).includes('refund')
                              ? 'badge-crimson'
                              : 'badge-blue'
                          } mono`}
                        >
                          {log.action}
                        </span>
                      </td>
                      <td className="mono">{log.entity_id || '—'}</td>
                      <td className="num" style={{ textAlign: 'end', fontWeight: 700 }}>
                        {Number(log.amount) !== 0 ? fmtMoney(log.amount, sym) : '—'}
                      </td>
                      <td style={{ fontSize: 12.5 }}>{log.details}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADD DRIVER MODAL */}
      {showAddDriver && (
        <div className="modal-backdrop">
          <div className="modal modal-sm" id="add-driver-modal">
            <div className="modal-header">
              <h3 className="modal-title">
                <Truck size={16} style={{ marginInlineEnd: 6 }} />
                {isAr ? 'إضافة سائق توصيل جديد' : 'Add Delivery Driver'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowAddDriver(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-group">
                <label className="form-label">{isAr ? 'اسم السائق (عربي) *' : 'Driver Name (AR) *'}</label>
                <input
                  id="driver-name-ar"
                  className="input"
                  placeholder={isAr ? 'مثال: كريم السائق' : 'e.g. Kareem Driver'}
                  value={driverForm.name_ar}
                  onChange={(e) => setDriverForm({ ...driverForm, name_ar: e.target.value })}
                  autoFocus
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'اسم السائق (إنجليزي — اختياري)' : 'Driver Name (EN)'}</label>
                <input
                  id="driver-name-en"
                  className="input"
                  placeholder="Kareem Driver"
                  value={driverForm.name_en}
                  onChange={(e) => setDriverForm({ ...driverForm, name_en: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'رقم الجوال' : 'Phone Number'}</label>
                <input
                  id="driver-phone"
                  className="input mono"
                  placeholder="05XXXXXXXX"
                  value={driverForm.phone}
                  onChange={(e) => setDriverForm({ ...driverForm, phone: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'المركبة / الدراجة (اختياري)' : 'Vehicle / Bike Info'}</label>
                <input
                  id="driver-vehicle"
                  className="input"
                  placeholder={isAr ? 'دراجة نارية - لوحة 1234' : 'Scooter #4'}
                  value={driverForm.vehicle_info}
                  onChange={(e) => setDriverForm({ ...driverForm, vehicle_info: e.target.value })}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowAddDriver(false)}>{t.cancel}</button>
              <button
                id="save-driver-btn"
                className="btn btn-primary"
                disabled={savingDriver}
                onClick={handleAddDriver}
              >
                <Plus size={15} />
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REUSABLE 80MM / A4 INVOICE & PDF MODAL */}
      {invoiceOrder && (
        <InvoiceModal
          order={invoiceOrder}
          settings={settings}
          lang={lang}
          onClose={() => setInvoiceOrder(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}
