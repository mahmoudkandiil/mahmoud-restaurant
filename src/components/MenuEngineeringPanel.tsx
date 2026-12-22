import { useEffect, useState } from 'react';
import { Award, HelpCircle, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { api, fmtMoney } from '../api';
import type { Lang } from '../i18n';

interface Props {
  lang: Lang;
  settings: any;
}

export function MenuEngineeringPanel({ lang, settings }: Props) {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;
  const today = new Date().toISOString().slice(0, 10);

  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api(`/api/reports/menu-engineering?from=${from}&to=${to}`));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [from, to]);

  const quadMeta = (q: string) => {
    if (q === 'star') return { label: isAr ? '⭐ نجم (Star)' : '⭐ Star', cls: 'badge-emerald' };
    if (q === 'plowhorse') return { label: isAr ? '🐄 محرك مبيعات' : '🐄 Plowhorse', cls: 'badge-blue' };
    if (q === 'puzzle') return { label: isAr ? '🧩 فرصة ربح' : '🧩 Puzzle', cls: 'badge-amber' };
    return { label: isAr ? '⚠️ يحتاج مراجعة' : '⚠️ Dog', cls: 'badge-crimson' };
  };

  return (
    <div className="stack-md" id="menu-engineering-panel">
      <div className="card row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 className="card-title">{isAr ? 'تقرير هندسة القائمة وربحية الأصناف (Menu Engineering)' : 'Menu Engineering Matrix'}</h3>
          <p className="card-subtitle">
            {isAr
              ? 'يصنّف أصناف المنيو تلقائياً حسب المبيعات وهامش الربح الفعلي من تكلفة الوصفة (BOM).'
              : 'Classifies dishes by popularity and actual recipe profit margin.'}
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
          {isAr ? 'جاري تحليل ربحية الأصناف...' : 'Analyzing menu profitability...'}
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Award size={14} className="text-emerald" />
                {isAr ? 'نجوم القائمة (مبيعات + ربح عالي)' : 'Stars'}
              </div>
              <div className="kpi-value num text-emerald">{data?.summary?.stars || 0}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <TrendingUp size={14} className="text-blue" />
                {isAr ? 'محركات المبيعات (Plowhorses)' : 'Plowhorses'}
              </div>
              <div className="kpi-value num">{data?.summary?.plowhorses || 0}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <HelpCircle size={14} className="text-amber" />
                {isAr ? 'فرص ربح تحتاج ترويج (Puzzles)' : 'Puzzles'}
              </div>
              <div className="kpi-value num text-amber">{data?.summary?.puzzles || 0}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <TrendingDown size={14} className="text-crimson" />
                {isAr ? 'أصناف تحتاج مراجعة (Dogs)' : 'Dogs'}
              </div>
              <div className="kpi-value num text-crimson">{data?.summary?.dogs || 0}</div>
            </div>
          </div>

          <div className="card">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{isAr ? 'الصنف' : 'Dish'}</th>
                    <th>{isAr ? 'الكمية المباعة' : 'Sold'}</th>
                    <th>{isAr ? 'الإيراد' : 'Revenue'}</th>
                    <th>{isAr ? 'تكلفة الوحدة' : 'Unit Cost'}</th>
                    <th>{isAr ? 'ربح الوحدة' : 'Unit Profit'}</th>
                    <th>{isAr ? 'هامش الربح %' : 'Margin %'}</th>
                    <th>{isAr ? 'إجمالي الربح' : 'Total Profit'}</th>
                    <th>{isAr ? 'التصنيف والتوصية' : 'Quadrant & Advice'}</th>
                  </tr>
                </thead>
                <tbody>
                  {!(data?.items || []).length ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: 28 }} className="text-muted">
                        {isAr ? 'لا توجد مبيعات في الفترة المحددة.' : 'No paid sales in selected period.'}
                      </td>
                    </tr>
                  ) : (
                    data.items.map((it: any) => {
                      const qm = quadMeta(it.quadrant);
                      return (
                        <tr key={it.id}>
                          <td>
                            <strong>{isAr ? it.name_ar : it.name_en}</strong>
                            <div className="text-muted" style={{ fontSize: 11 }}>{it.category_name_ar}</div>
                          </td>
                          <td className="mono">{it.qty_sold}</td>
                          <td className="num">{fmtMoney(it.revenue, sym)}</td>
                          <td className="num">{fmtMoney(it.unit_cost, sym)}</td>
                          <td className="num text-emerald">{fmtMoney(it.unit_profit, sym)}</td>
                          <td className="mono">{it.margin_pct}%</td>
                          <td className="num"><strong>{fmtMoney(it.total_profit, sym)}</strong></td>
                          <td>
                            <span className={`badge ${qm.cls}`}>{qm.label}</span>
                            <div className="text-muted" style={{ fontSize: 11, marginTop: 2 }}>
                              {isAr ? it.advice_ar : it.advice_en}
                            </div>
                          </td>
                        </tr>
                      );
                    })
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
