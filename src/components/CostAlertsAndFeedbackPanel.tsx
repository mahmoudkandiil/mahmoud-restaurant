import { useEffect, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Star, TrendingUp, X } from 'lucide-react';
import { api, fmtMoney } from '../api';
import type { Lang } from '../i18n';

interface CostProps {
  lang: Lang;
  settings: any;
  onToast: (msg: string, isError?: boolean) => void;
}

export function IngredientCostAlertsPanel({ lang, settings, onToast }: CostProps) {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar || 'ر.س' : settings?.currency_symbol_en || 'SAR';
  const [alerts, setAlerts] = useState<any[]>([]);

  const loadAlerts = async () => {
    try {
      const res = await api('/api/inventory/cost-alerts');
      setAlerts(res?.alerts || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAlerts();
  }, []);

  if (!alerts.length) return null;

  const applySuggestedPrice = async (item: any) => {
    try {
      await api(`/api/menu/items/${item.menu_item_id}`, {
        method: 'PATCH',
        body: JSON.stringify({ price: item.suggested_price }),
      });
      onToast(
        isAr
          ? `تم تحديث سعر "${item.name_ar}" إلى ${fmtMoney(item.suggested_price, sym)}`
          : `Updated "${item.name_en}" price to ${fmtMoney(item.suggested_price, sym)}`,
      );
      await loadAlerts();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const dismissAlert = async (id: number) => {
    await api(`/api/inventory/cost-alerts/${id}/dismiss`, { method: 'PATCH' });
    await loadAlerts();
  };

  return (
    <div
      className="panel"
      id="ingredient-cost-alerts-panel"
      style={{ borderInlineStart: '4px solid var(--warning)', marginBottom: 16 }}
    >
      <div className="panel-header">
        <h3 style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--warning)' }}>
          <TrendingUp size={18} />
          {isAr ? `تنبيهات ارتفاع تكلفة المكونات (${alerts.length})` : `Ingredient Cost-Spike Alerts (${alerts.length})`}
        </h3>
        <button
          className="btn btn-ghost btn-sm"
          onClick={async () => {
            await api('/api/inventory/cost-alerts/dismiss-all', { method: 'POST' });
            setAlerts([]);
          }}
        >
          {isAr ? 'تجاهل الكل' : 'Dismiss All'}
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {alerts.map((al) => (
          <div
            key={al.id}
            style={{
              padding: 12,
              borderRadius: 10,
              border: '1px solid var(--border-color)',
              background: 'var(--bg-subtle, rgba(245, 158, 11, 0.06))',
            }}
          >
            <div className="row-between" style={{ gap: 8 }}>
              <div>
                <strong>
                  <AlertTriangle size={14} style={{ marginInlineEnd: 6, color: 'var(--warning)' }} />
                  {isAr ? al.ingredient_name_ar : al.ingredient_name_en}
                </strong>{' '}
                <span className="badge badge-danger">+{al.increase_pct}%</span>
                <span className="muted" style={{ marginInlineStart: 8, fontSize: 12 }}>
                  {fmtMoney(al.old_avg_cost, sym)} → <strong>{fmtMoney(al.new_avg_cost, sym)}</strong>
                </span>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => dismissAlert(al.id)}>
                <X size={14} />
              </button>
            </div>
            {Array.isArray(al.affected_items) && al.affected_items.length > 0 && (
              <div className="table-wrap" style={{ marginTop: 8 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{isAr ? 'الصنف المتأثر' : 'Affected Dish'}</th>
                      <th>{isAr ? 'السعر الحالي' : 'Current Price'}</th>
                      <th>{isAr ? 'انخفاض الهامش' : 'Margin Drop'}</th>
                      <th>{isAr ? 'السعر المقترح' : 'Suggested Price'}</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {al.affected_items.map((it: any) => (
                      <tr key={it.menu_item_id}>
                        <td><strong>{isAr ? it.name_ar : it.name_en}</strong></td>
                        <td className="mono">{fmtMoney(it.current_price, sym)}</td>
                        <td>
                          <span className="badge badge-warning">
                            {it.old_margin_pct}% → {it.new_margin_pct}%
                          </span>
                        </td>
                        <td className="mono" style={{ fontWeight: 700, color: 'var(--success)' }}>
                          {fmtMoney(it.suggested_price, sym)}
                        </td>
                        <td>
                          <button className="btn btn-primary btn-sm" onClick={() => applySuggestedPrice(it)}>
                            <Check size={12} /> {isAr ? 'تطبيق السعر' : 'Apply'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CustomerFeedbackPanel({ lang, onToast }: { lang: Lang; onToast: (msg: string, isError?: boolean) => void }) {
  const isAr = lang === 'ar';
  const [data, setData] = useState<any>(null);

  const load = async () => {
    try {
      const res = await api('/api/feedback');
      setData(res);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const resolveFeedback = async (id: number) => {
    const note = window.prompt(isAr ? 'ملاحظة المدير حول المعالجة (اختياري):' : 'Manager resolution note (optional):') ?? '';
    try {
      await api(`/api/feedback/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved', manager_note: note }) });
      onToast(isAr ? 'تم تحديث حالة التقييم إلى "تمت المعالجة"' : 'Feedback marked resolved');
      await load();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const summary = data?.summary;
  const rows: any[] = data?.feedback || [];

  return (
    <div id="customer-feedback-panel">
      {summary && (
        <div className="kpi-grid" style={{ marginBottom: 14 }}>
          <div className="kpi-card">
            <div className="kpi-label">{isAr ? 'متوسط التقييم العام' : 'Average Rating'}</div>
            <div className="kpi-value" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Star size={18} fill="#f59e0b" color="#f59e0b" /> {summary.avg_rating} / 5
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{isAr ? 'إجمالي التقييمات' : 'Total Reviews'}</div>
            <div className="kpi-value">{summary.total_reviews}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{isAr ? 'تقييم جودة الطعام' : 'Food Quality'}</div>
            <div className="kpi-value">{summary.avg_food} / 5</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{isAr ? 'شكاوى تحتاج متابعة' : 'Unresolved Complaints'}</div>
            <div className="kpi-value" style={{ color: summary.unresolved_complaints > 0 ? 'var(--danger)' : 'var(--success)' }}>
              {summary.unresolved_complaints}
            </div>
          </div>
        </div>
      )}

      <div className="panel">
        <div className="panel-header">
          <h3>{isAr ? 'تقييمات وشكاوى العملاء (عبر QR الطاولة)' : 'Customer QR Ratings & Complaints'}</h3>
        </div>
        <div className="panel-body">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{isAr ? 'التقييم' : 'Rating'}</th>
                  <th>{isAr ? 'الطاولة / العميل' : 'Table / Guest'}</th>
                  <th>{isAr ? 'التفاصيل' : 'Breakdown'}</th>
                  <th>{isAr ? 'الملاحظة' : 'Comment'}</th>
                  <th>{isAr ? 'الحالة' : 'Status'}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <span className={`badge ${r.rating <= 3 ? 'badge-danger' : 'badge-success'}`}>
                        {'★'.repeat(r.rating)} ({r.rating}/5)
                      </span>
                    </td>
                    <td>
                      <strong>{r.table_name || 'QR'}</strong>
                      {r.customer_name && <div className="muted" style={{ fontSize: 12 }}>{r.customer_name} {r.customer_phone}</div>}
                    </td>
                    <td style={{ fontSize: 12 }}>
                      {isAr ? `طعام ${r.food_rating} • خدمة ${r.service_rating} • سرعة ${r.speed_rating}` : `Food ${r.food_rating} • Service ${r.service_rating} • Speed ${r.speed_rating}`}
                    </td>
                    <td>
                      {r.comment || <span className="muted">—</span>}
                      {r.manager_note && <div style={{ fontSize: 11, color: 'var(--success)' }}>{isAr ? 'رد المدير:' : 'Note:'} {r.manager_note}</div>}
                    </td>
                    <td>
                      {r.status === 'resolved' ? (
                        <span className="badge badge-success"><CheckCircle2 size={12} /> {isAr ? 'تمت المعالجة' : 'Resolved'}</span>
                      ) : Number(r.is_complaint) === 1 ? (
                        <span className="badge badge-danger">{isAr ? 'شكوى جديدة' : 'New Complaint'}</span>
                      ) : (
                        <span className="badge badge-muted">{isAr ? 'جديد' : 'New'}</span>
                      )}
                    </td>
                    <td>
                      {r.status !== 'resolved' && (
                        <button className="btn btn-outline btn-sm" onClick={() => resolveFeedback(r.id)}>
                          {isAr ? 'معالجة' : 'Resolve'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 20 }}>
                      {isAr ? 'لا توجد تقييمات بعد — يمكن للعملاء التقييم مباشرة بعد الطلب من QR الطاولة' : 'No reviews yet — guests can submit ratings directly from Table QR menu'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
