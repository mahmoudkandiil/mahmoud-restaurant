import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Percent,
  Receipt,
  TrendingUp,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import { api, fmtMoney, fmtPct } from '../api';
import { DICT, type Lang } from '../i18n';

interface DashboardProps {
  lang: Lang;
  currencySymbol: string;
  onNavigate: (tab: string) => void;
}

export function DashboardView({ lang, currencySymbol, onNavigate }: DashboardProps) {
  const t = DICT[lang];
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api('/api/dashboard');
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading || !data) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: 48 }}>
        {lang === 'ar' ? 'جاري تحميل المؤشرات المالية...' : 'Loading financial indicators...'}
      </div>
    );
  }

  const maxDaily = Math.max(
    1,
    ...(data.dailyTrend || []).map((d: any) => Math.max(Number(d.sales || 0), Number(d.cogs || 0))),
  );
  const totalChannelSales = Math.max(
    1,
    (data.byOrderType || []).reduce((s: number, r: any) => s + Number(r.total || 0), 0),
  );

  return (
    <div className="stack-md">
      {/* Ledger Health Strip */}
      <div className="row-between">
        <div className="row-gap">
          <span className={`badge ${data.financials.isBalanced ? 'badge-emerald' : 'badge-crimson'}`}>
            <CheckCircle2 size={14} />
            {data.financials.isBalanced ? t.balancedLedger : t.unbalancedLedger}
          </span>
          {data.openShift && (
            <span className="badge badge-blue">
              {t.shiftOpen}: {data.openShift.shift_no} ({data.openShift.orders_count}{' '}
              {lang === 'ar' ? 'فاتورة' : 'orders'})
            </span>
          )}
          <button
            id="dash-open-kds-btn"
            className="btn btn-sm"
            style={{ borderColor: Number(data.kdsActiveCount) > 0 ? 'var(--amber)' : undefined }}
            onClick={() => onNavigate('kds')}
          >
            🔥 {lang === 'ar' ? 'شاشة المطبخ (KDS)' : 'Live Kitchen'}:{' '}
            <strong className="num">{data.kdsActiveCount ?? 0}</strong>
          </button>
          <button
            id="dash-open-customers-btn"
            className="btn btn-sm"
            onClick={() => onNavigate('customers')}
          >
            👥 {lang === 'ar' ? 'العملاء' : 'Customers'}:{' '}
            <strong className="num">{data.customersCount ?? 0}</strong>
          </button>
        </div>
        <div className="row-gap">
          <button id="dash-open-pos-btn" className="btn btn-primary" onClick={() => onNavigate('pos')}>
            <UtensilsCrossed size={15} />
            {t.pos}
          </button>
          <button id="dash-open-accounting-btn" className="btn" onClick={() => onNavigate('accounting')}>
            {t.incomeStatement}
          </button>
        </div>
      </div>

      {/* Top KPI Row */}
      <div className="grid-4">
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">{t.todaySales}</span>
            <span className="kpi-icon">
              <TrendingUp size={18} />
            </span>
          </div>
          <div className="kpi-value num">{fmtMoney(data.today.sales, currencySymbol)}</div>
          <div className="kpi-meta">
            <span>
              {data.today.ordersCount} {lang === 'ar' ? 'فاتورة اليوم' : 'invoices today'}
            </span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">{t.netProfit}</span>
            <span className="kpi-icon emerald">
              <Banknote size={18} />
            </span>
          </div>
          <div
            className={`kpi-value num ${data.financials.netIncome >= 0 ? 'text-emerald' : 'text-crimson'}`}
          >
            {fmtMoney(data.financials.netIncome, currencySymbol)}
          </div>
          <div className="kpi-meta">
            <span>
              {lang === 'ar' ? 'هامش صافي' : 'Net margin'}:{' '}
              <strong className="num">{fmtPct(data.financials.netMarginPct)}</strong>
            </span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">{t.foodCostPct}</span>
            <span className="kpi-icon amber">
              <Percent size={18} />
            </span>
          </div>
          <div className="kpi-value num">{fmtPct(data.financials.foodCostPct)}</div>
          <div className="kpi-meta">
            <span>
              COGS: <strong className="num">{fmtMoney(data.financials.totalCogs, currencySymbol)}</strong>
            </span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">{t.cashAndBank}</span>
            <span className="kpi-icon blue">
              <Wallet size={18} />
            </span>
          </div>
          <div className="kpi-value num">
            {fmtMoney(data.financials.cashBalance + data.financials.bankBalance, currencySymbol)}
          </div>
          <div className="kpi-meta" style={{ flexWrap: 'wrap', gap: 4, fontSize: 11.5 }}>
            <span>
              {t.cash}: <strong className="num">{fmtMoney(data.financials.cashBalance)}</strong>
            </span>
            <span>•</span>
            <span>
              {lang === 'ar' ? 'بنك' : 'Bank'}: <strong className="num">{fmtMoney(data.financials.bankBalance)}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Second Row: Chart + Order Mix & VAT */}
      <div className="grid-asymmetric">
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">{t.salesVsCogs}</h2>
              <p className="card-subtitle">
                {lang === 'ar'
                  ? 'مقارنة يومية بين إجمالي المبيعات وتكلفة المكونات المستهلكة'
                  : 'Daily comparison of gross sales against recipe ingredient cost'}
              </p>
            </div>
            <div className="row-gap" style={{ fontSize: 12 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--accent)' }} />
                {lang === 'ar' ? 'المبيعات' : 'Sales'}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: 'hsl(215, 55%, 58%)' }} />
                COGS
              </span>
            </div>
          </div>

          <div className="bar-chart">
            {(data.dailyTrend || []).map((d: any) => {
              const salesH = Math.max(6, Math.round((Number(d.sales) / maxDaily) * 140));
              const cogsH = Math.max(4, Math.round((Number(d.cogs) / maxDaily) * 140));
              return (
                <div className="bar-col" key={d.day}>
                  <div className="bar-pair" title={`${d.day}: Sales ${d.sales} | COGS ${d.cogs}`}>
                    <div className="bar-fill sales" style={{ height: salesH }} />
                    <div className="bar-fill cogs" style={{ height: cogsH }} />
                  </div>
                  <span className="bar-label">{String(d.day).slice(5)}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="stack-md">
          <div className="card">
            <div className="card-header" style={{ marginBottom: 10 }}>
              <h2 className="card-title">{t.orderMix}</h2>
              <span className="badge badge-neutral">
                {t.activeTables}: {data.tables?.occupied ?? 0}/{data.tables?.total ?? 0}
              </span>
            </div>
            <div className="stack-sm">
              {(['dine_in', 'takeaway', 'delivery'] as const).map((type) => {
                const rec = (data.byOrderType || []).find((r: any) => r.order_type === type);
                const val = Number(rec?.total || 0);
                const pct = Math.round((val / totalChannelSales) * 100);
                return (
                  <div key={type}>
                    <div className="row-between" style={{ fontSize: 13, marginBottom: 4 }}>
                      <strong>{t[type]}</strong>
                      <span className="row-gap" style={{ gap: 6 }}>
                        <span className="num">{fmtMoney(val, currencySymbol)}</span>
                        <span className="badge badge-neutral num">{fmtPct(pct)}</span>
                      </span>
                    </div>
                    <div
                      style={{
                        height: 8,
                        borderRadius: 99,
                        background: 'var(--bg-subtle)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          background:
                            type === 'dine_in'
                              ? 'var(--accent)'
                              : type === 'takeaway'
                                ? 'var(--emerald)'
                                : 'var(--slate-blue)',
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card">
            <div className="row-between">
              <div>
                <div className="kpi-label">{t.netVatPayable}</div>
                <div className="kpi-value num" style={{ fontSize: 21, marginTop: 4 }}>
                  {fmtMoney(data.financials.netVatPayable, currencySymbol)}
                </div>
              </div>
              <button className="btn btn-sm" onClick={() => onNavigate('accounting')}>
                <Receipt size={14} />
                {t.vatReturn}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Top Dishes + Low Stock Alerts */}
      <div className="grid-asymmetric">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{t.topDishes}</h2>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{lang === 'ar' ? 'الصنف' : 'Dish'}</th>
                  <th>{t.quantity}</th>
                  <th>{lang === 'ar' ? 'الإيراد' : 'Revenue'}</th>
                  <th>COGS</th>
                  <th>{t.margin}</th>
                </tr>
              </thead>
              <tbody>
                {(data.topDishes || []).map((d: any) => {
                  const rev = Number(d.revenue || 0);
                  const cost = Number(d.cost || 0);
                  const marginPct = rev > 0 ? Math.round(((rev - cost) / rev) * 100) : 0;
                  return (
                    <tr key={d.menu_item_id}>
                      <td>
                        <strong>{lang === 'ar' ? d.item_name_ar : d.item_name_en}</strong>
                      </td>
                      <td className="num">{d.qty_sold}</td>
                      <td className="num">{fmtMoney(rev, currencySymbol)}</td>
                      <td className="num text-muted">{fmtMoney(cost)}</td>
                      <td>
                        <span className={`badge ${marginPct >= 60 ? 'badge-emerald' : 'badge-amber'}`}>
                          {marginPct}%
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{t.lowStockAlerts}</h2>
            <button className="btn btn-sm" onClick={() => onNavigate('inventory')}>
              {t.inventory}
            </button>
          </div>
          {!data.lowStock?.length ? (
            <div className="badge badge-emerald" style={{ padding: '10px 14px', width: '100%' }}>
              <CheckCircle2 size={16} />
              {t.noLowStock}
            </div>
          ) : (
            <div className="stack-sm">
              {data.lowStock.map((item: any) => (
                <div
                  key={item.id}
                  className="row-between"
                  style={{
                    padding: '9px 12px',
                    borderRadius: 8,
                    background: 'var(--crimson-soft)',
                    border: '1px solid hsl(0, 62%, 88%)',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      <AlertTriangle size={13} style={{ marginInlineEnd: 5, color: 'var(--crimson)' }} />
                      {lang === 'ar' ? item.name_ar : item.name_en}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      {t.reorderLevel}: {item.reorder_level} {item.unit}
                    </div>
                  </div>
                  <strong className="num text-crimson">
                    {item.quantity} {item.unit}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
