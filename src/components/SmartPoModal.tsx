import { useEffect, useState } from 'react';
import { MessageCircle, ShoppingCart, Sparkles, X } from 'lucide-react';
import { api, fmtMoney } from '../api';
import type { Lang } from '../i18n';

interface Props {
  lang: Lang;
  settings: any;
  onClose: () => void;
  onCreated: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function SmartPoModal({ lang, settings, onClose, onCreated, onToast }: Props) {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;

  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<'credit' | 'paid_cash' | 'paid_bank'>('credit');
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    Promise.all([api('/api/inventory/reorder-suggestions'), api('/api/suppliers')])
      .then(([sug, supList]) => {
        setRows(
          (sug?.items || []).map((it: any) => ({
            ...it,
            order_qty: String(it.suggested_qty),
            order_cost: String(it.avg_cost || 10),
            selected: true,
          })),
        );
        setSuppliers(supList || []);
        if (supList?.length) setSupplierId(String(supList[0].id));
      })
      .finally(() => setLoading(false));
  }, []);

  const selectedRows = rows.filter((r) => r.selected && Number(r.order_qty) > 0);
  const estTotal = selectedRows.reduce((s, r) => s + Number(r.order_qty) * Number(r.order_cost), 0);

  const selectedSupplier = suppliers.find((s) => String(s.id) === supplierId);
  const waText = encodeURIComponent(
    [
      `*أمر شراء نواقص — ${settings?.restaurant_name_ar || 'Mahmoud restaurant'}*`,
      selectedSupplier ? `المورد: ${selectedSupplier.name_ar}` : '',
      ...selectedRows.map((r) => `• ${r.name_ar}: ${r.order_qty} ${r.unit}`),
      `التكلفة التقديرية: ${fmtMoney(estTotal, sym)}`,
    ]
      .filter(Boolean)
      .join('\n'),
  );
  const waPhone = String(selectedSupplier?.phone || '').replace(/[^\d]/g, '');
  const waLink = waPhone ? `https://wa.me/${waPhone}?text=${waText}` : `https://wa.me/?text=${waText}`;

  const handleSubmit = async () => {
    if (!supplierId || !selectedRows.length) {
      onToast(isAr ? 'اختر مورداً وصنفاً واحداً على الأقل' : 'Select a supplier and at least 1 item', true);
      return;
    }
    setSubmitting(true);
    try {
      const po = await api('/api/inventory/smart-po', {
        method: 'POST',
        body: JSON.stringify({
          supplier_id: Number(supplierId),
          payment_status: paymentStatus,
          items: selectedRows.map((r) => ({
            inventory_item_id: r.id,
            quantity: Number(r.order_qty),
            unit_cost: Number(r.order_cost),
          })),
        }),
      });
      onToast(
        isAr
          ? `تم إنشاء وترحيل أمر الشراء الذكي ${po.invoice_no} وتحديث المخزون!`
          : `Smart PO ${po.invoice_no} posted & stock updated!`,
      );
      onCreated();
      onClose();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal modal-lg" id="smart-po-modal">
        <div className="modal-header">
          <h3 className="modal-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={17} className="text-amber" />
            {isAr ? 'إنشاء أمر شراء تلقائي للنواقص (Smart Reorder PO)' : 'Smart Reorder Purchase Order'}
          </h3>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="modal-body stack-md">
          {loading ? (
            <div style={{ textAlign: 'center', padding: 28 }}>{isAr ? 'جاري فحص نواقص المخزون...' : 'Scanning low stock...'}</div>
          ) : !rows.length ? (
            <div style={{ textAlign: 'center', padding: 28 }} className="text-emerald">
              {isAr ? '✓ ممتاز! جميع خامات المخزون فوق حد إعادة الطلب حالياً.' : '✓ All inventory items are above reorder level.'}
            </div>
          ) : (
            <>
              <div className="grid-2" style={{ gap: 10 }}>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'المورد *' : 'Supplier *'}</label>
                  <select className="select" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name_ar} {s.phone ? `(${s.phone})` : ''}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'حالة السداد' : 'Payment Status'}</label>
                  <select className="select" value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value as any)}>
                    <option value="credit">{isAr ? 'آجل على حساب المورد (2101)' : 'Credit (AP 2101)'}</option>
                    <option value="paid_cash">{isAr ? 'مدفوع نقداً (1101)' : 'Paid Cash'}</option>
                    <option value="paid_bank">{isAr ? 'مدفوع بنك (1102)' : 'Paid Bank'}</option>
                  </select>
                </div>
              </div>

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: 34 }}>✓</th>
                      <th>{isAr ? 'الخامة' : 'Ingredient'}</th>
                      <th>{isAr ? 'المتاح' : 'In Stock'}</th>
                      <th>{isAr ? 'حد الطلب' : 'Reorder'}</th>
                      <th>{isAr ? 'الكمية المقترحة' : 'Order Qty'}</th>
                      <th>{isAr ? 'سعر الوحدة' : 'Unit Cost'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, idx) => (
                      <tr key={r.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={r.selected}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, selected: e.target.checked } : x)),
                              )
                            }
                          />
                        </td>
                        <td><strong>{r.name_ar}</strong> ({r.unit})</td>
                        <td className="mono text-crimson">{r.quantity}</td>
                        <td className="mono">{r.reorder_level}</td>
                        <td>
                          <input
                            type="number"
                            step="0.5"
                            className="input num"
                            style={{ width: 80, padding: '4px 6px' }}
                            value={r.order_qty}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, order_qty: e.target.value } : x)),
                              )
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step="0.5"
                            className="input num"
                            style={{ width: 85, padding: '4px 6px' }}
                            value={r.order_cost}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, order_cost: e.target.value } : x)),
                              )
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="row-between" style={{ fontSize: 15, fontWeight: 800 }}>
                <span>{isAr ? 'التكلفة التقديرية (قبل الضريبة):' : 'Estimated Subtotal:'}</span>
                <span className="num text-amber">{fmtMoney(estTotal, sym)}</span>
              </div>
            </>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>{isAr ? 'إغلاق' : 'Close'}</button>
          {selectedRows.length > 0 && (
            <>
              <a
                href={waLink}
                target="_blank"
                rel="noreferrer"
                className="btn"
                style={{ color: '#15803d', borderColor: '#86efac' }}
              >
                <MessageCircle size={15} />
                {isAr ? 'إرسال الطلب واتساب للمورد' : 'Send via WhatsApp'}
              </a>
              <button id="smart-po-confirm-btn" className="btn btn-primary" disabled={submitting} onClick={handleSubmit}>
                <ShoppingCart size={15} />
                {isAr ? 'اعتماد أمر الشراء وتحديث المخزون' : 'Post Smart PO'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
