import { useEffect, useState } from 'react';
import { KeyRound, RefreshCw, RotateCcw, ShieldAlert, Tag, Trash2 } from 'lucide-react';
import { api, fmtMoney } from '../api';
import type { Lang } from '../i18n';

interface Props {
  lang: Lang;
  settings: any;
}

export function LossPreventionPanel({ lang, settings }: Props) {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;
  const today = new Date().toISOString().slice(0, 10);

  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api(`/api/reports/loss-prevention?from=${from}&to=${to}`));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [from, to]);

  return (
    <div className="stack-md" id="loss-prevention-panel">
      <div className="card row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <ShieldAlert size={17} className="text-crimson" />
            {isAr ? 'تقرير الرقابة وكشف التلاعب (Loss Prevention)' : 'Loss Prevention & Anti-Fraud Audit'}
          </h3>
          <p className="card-subtitle">
            {isAr
              ? 'يراقب كل عمليات حذف الأصناف، المرتجعات، الخصومات اليدوية، فتح الدرج بدون بيع، وعجز الورديات حسب كل موظف.'
              : 'Tracks item voids, refunds, manual discounts, no-sale drawer opens, and shift shortages per staff member.'}
          </p>
        </div>
        <div className="row-gap" style={{ gap: 6 }}>
          <input type="date" className="input mono" value={from} onChange={(e) => setFrom(e.target.value)} />
          <span>→</span>
          <input type="date" className="input mono" value={to} onChange={(e) => setTo(e.target.value)} />
          <button className="btn btn-sm" onClick={load}><RefreshCw size={14} /></button>
        </div>
      </div>

      {loading ? (
        <div className="card" style={{ textAlign: 'center', padding: 36 }}>
          {isAr ? 'جاري فحص سجل الرقابة...' : 'Loading Loss Prevention metrics...'}
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Trash2 size={13} className="text-crimson" /> {isAr ? 'إلغاء أصناف' : 'Item Voids'}
              </div>
              <div className="kpi-value num text-crimson">
                {data?.totals?.voids_count || 0} ({fmtMoney(data?.totals?.voids_amount || 0, sym)})
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <RotateCcw size={13} className="text-amber" /> {isAr ? 'فواتير مرتجعة' : 'Refunds'}
              </div>
              <div className="kpi-value num text-amber">
                {data?.totals?.refunds_count || 0} ({fmtMoney(data?.totals?.refunds_amount || 0, sym)})
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Tag size={13} /> {isAr ? 'إجمالي الخصومات' : 'Discounts'}
              </div>
              <div className="kpi-value num">{fmtMoney(data?.totals?.discounts_amount || 0, sym)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <KeyRound size={13} className="text-crimson" /> {isAr ? 'فتح درج بدون بيع' : 'No-Sale Opens'}
              </div>
              <div className="kpi-value num text-crimson">{data?.totals?.drawer_opens || 0}</div>
            </div>
          </div>

          {/* Per-Staff Risk Table */}
          <div className="card stack-sm">
            <h4 className="card-title">{isAr ? 'ملخص العمليات الحساسة حسب الموظف / الكاشير' : 'Sensitive Activity by Cashier'}</h4>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{isAr ? 'الموظف' : 'Staff'}</th>
                    <th>{isAr ? 'إلغاء أصناف' : 'Voids'}</th>
                    <th>{isAr ? 'مرتجعات' : 'Refunds'}</th>
                    <th>{isAr ? 'خصومات' : 'Discounts'}</th>
                    <th>{isAr ? 'فتح درج بدون بيع' : 'No-Sale Opens'}</th>
                    <th>{isAr ? 'عجز ورديات' : 'Shift Shortages'}</th>
                  </tr>
                </thead>
                <tbody>
                  {!(data?.staff_summary || []).length ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: 24 }} className="text-muted">
                        {isAr ? 'سجل نظيف — لا توجد مخالفات أو عمليات حساسة في هذه الفترة.' : 'Clean audit — no sensitive events in period.'}
                      </td>
                    </tr>
                  ) : (
                    data.staff_summary.map((r: any) => (
                      <tr key={r.user_name}>
                        <td><strong>{r.user_name}</strong></td>
                        <td className="num text-crimson">{r.voids_count} ({fmtMoney(r.voids_amount, sym)})</td>
                        <td className="num text-amber">{r.refunds_count} ({fmtMoney(r.refunds_amount, sym)})</td>
                        <td className="num">{r.discounts_count} ({fmtMoney(r.discounts_amount, sym)})</td>
                        <td className="mono">{r.drawer_opens}</td>
                        <td className="num text-crimson">{fmtMoney(r.shortages_amount, sym)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
