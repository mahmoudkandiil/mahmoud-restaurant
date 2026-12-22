import { useEffect, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, Combine, Lock, Scissors, Trash2, X } from 'lucide-react';
import { api, fmtMoney } from '../api';
import { pickName, type Lang } from '../i18n';

interface Props {
  table: any;
  allTables: any[];
  lang: Lang;
  currencySymbol: string;
  currentUser: any;
  onClose: () => void;
  onUpdated: (splitReceiptOrder?: any) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function TableOrderManagerModal({
  table,
  allTables,
  lang,
  currencySymbol,
  currentUser,
  onClose,
  onUpdated,
  onToast,
}: Props) {
  const isAr = lang === 'ar';
  const [tab, setTab] = useState<'items' | 'transfer' | 'merge'>('items');
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Split Bill state
  const [splitIds, setSplitIds] = useState<number[]>([]);
  const [splitMethod, setSplitMethod] = useState<'cash' | 'card'>('cash');

  // Void / Edit with Manager PIN state
  const [voidItem, setVoidItem] = useState<any>(null);
  const [managerPin, setManagerPin] = useState('');
  const [voidReason, setVoidReason] = useState('');

  // Transfer & Merge targets
  const availableTables = allTables.filter((tb) => tb.id !== table.id && tb.status !== 'occupied');
  const otherOccupied = allTables.filter((tb) => tb.id !== table.id && tb.status === 'occupied' && tb.active_order_id);
  const [transferToId, setTransferToId] = useState<string>(availableTables[0] ? String(availableTables[0].id) : '');
  const [mergeToId, setMergeToId] = useState<string>(otherOccupied[0] ? String(otherOccupied[0].id) : '');

  const loadOrder = async () => {
    if (!table?.active_order_id) return;
    setLoading(true);
    try {
      const data = await api(`/api/orders/${table.active_order_id}`);
      setOrder(data);
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrder();
  }, [table?.active_order_id]);

  const toggleSplitId = (id: number) => {
    setSplitIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleConfirmVoid = async () => {
    if (!voidItem || !order) return;
    if (!managerPin.trim()) {
      onToast(isAr ? 'أدخل الرقم السري للمدير أو المحاسب' : 'Enter Manager PIN', true);
      return;
    }
    setBusy(true);
    try {
      const res = await api(`/api/orders/${order.id}/items/${voidItem.id}`, {
        method: 'DELETE',
        body: JSON.stringify({
          manager_pin: managerPin.trim(),
          reason: voidReason.trim() || (isAr ? 'إلغاء بناءً على طلب العميل' : 'Customer request'),
        }),
      });
      setVoidItem(null);
      setManagerPin('');
      setVoidReason('');
      onToast(isAr ? 'تم إلغاء الصنف وتسجيل العملية في سجل المراقبة' : 'Item voided & recorded in audit log');
      if (res.status === 'void') {
        onUpdated();
        onClose();
      } else {
        setOrder(res);
        onUpdated();
      }
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleSplitBill = async () => {
    if (!order || !splitIds.length) return;
    setBusy(true);
    try {
      const splitOrder = await api(`/api/orders/${order.id}/split`, {
        method: 'POST',
        body: JSON.stringify({
          item_ids: splitIds,
          payment_method: splitMethod,
          cashier_id: currentUser?.id,
        }),
      });
      setSplitIds([]);
      onToast(
        isAr
          ? `تم تقسيم الفاتورة وإصدار فاتورة مستقلة ${splitOrder.order_no}`
          : `Bill split into invoice ${splitOrder.order_no}`,
      );
      onUpdated(splitOrder);
      onClose();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleTransfer = async () => {
    if (!transferToId) return;
    setBusy(true);
    try {
      await api('/api/tables/transfer', {
        method: 'POST',
        body: JSON.stringify({
          from_table_id: table.id,
          to_table_id: Number(transferToId),
          user_id: currentUser?.id,
        }),
      });
      onToast(isAr ? 'تم نقل فاتورة الطاولة بنجاح' : 'Table transferred successfully');
      onUpdated();
      onClose();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleMerge = async () => {
    if (!mergeToId) return;
    setBusy(true);
    try {
      await api('/api/tables/merge', {
        method: 'POST',
        body: JSON.stringify({
          source_table_id: table.id,
          target_table_id: Number(mergeToId),
          user_id: currentUser?.id,
        }),
      });
      onToast(isAr ? 'تم دمج فاتورتي الطاولتين في فاتورة واحدة' : 'Tables merged into a single invoice');
      onUpdated();
      onClose();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setBusy(false);
    }
  };

  const items = order?.items || [];

  return (
    <div className="modal-backdrop">
      <div className="modal modal-lg" id="table-manage-modal">
        <div className="modal-header">
          <h3 className="modal-title">
            {isAr ? `إدارة طلب الطاولة ${table.code}` : `Manage Table ${table.code}`} —{' '}
            <span className="mono">{table.active_order_no}</span>
          </h3>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body stack-md">
          <div className="tabs" style={{ marginBottom: 0 }}>
            <button
              id="tbl-mgr-tab-items"
              className={`tab-btn ${tab === 'items' ? 'active' : ''}`}
              onClick={() => setTab('items')}
            >
              <Scissors size={14} />
              {isAr ? 'الأصناف / تقسيم / إلغاء' : 'Items / Split / Void'} ({items.length})
            </button>
            <button
              id="tbl-mgr-tab-transfer"
              className={`tab-btn ${tab === 'transfer' ? 'active' : ''}`}
              onClick={() => setTab('transfer')}
            >
              <ArrowLeftRight size={14} />
              {isAr ? 'نقل طاولة' : 'Transfer Table'}
            </button>
            <button
              id="tbl-mgr-tab-merge"
              className={`tab-btn ${tab === 'merge' ? 'active' : ''}`}
              onClick={() => setTab('merge')}
            >
              <Combine size={14} />
              {isAr ? 'دمج طاولتين' : 'Merge Tables'}
            </button>
          </div>

          {tab === 'items' && (
            <div className="stack-sm">
              {loading ? (
                <div className="text-muted" style={{ padding: 20, textAlign: 'center' }}>
                  {isAr ? 'جاري تحميل أصناف الفاتورة...' : 'Loading order items...'}
                </div>
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th style={{ width: 42 }}>{isAr ? 'تقسيم' : 'Split'}</th>
                          <th>{isAr ? 'الصنف' : 'Item'}</th>
                          <th style={{ textAlign: 'center' }}>{isAr ? 'الكمية' : 'Qty'}</th>
                          <th style={{ textAlign: 'end' }}>{isAr ? 'الإجمالي' : 'Total'}</th>
                          <th style={{ width: 90 }}>{isAr ? 'إلغاء' : 'Void'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((it: any) => (
                          <tr key={it.id}>
                            <td>
                              <input
                                type="checkbox"
                                checked={splitIds.includes(it.id)}
                                disabled={items.length < 2}
                                onChange={() => toggleSplitId(it.id)}
                              />
                            </td>
                            <td>
                              <strong>{isAr ? it.item_name_ar : it.item_name_en}</strong>
                              {it.notes && <div className="text-muted" style={{ fontSize: 11.5 }}>{it.notes}</div>}
                            </td>
                            <td className="mono" style={{ textAlign: 'center' }}>{it.quantity}</td>
                            <td className="num" style={{ textAlign: 'end', fontWeight: 700 }}>
                              {fmtMoney(it.line_total, currencySymbol)}
                            </td>
                            <td>
                              <button
                                id={`void-open-item-${it.id}`}
                                className="btn btn-danger btn-sm"
                                onClick={() => {
                                  setVoidItem(it);
                                  setManagerPin('');
                                  setVoidReason('');
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {voidItem && (
                    <div
                      id="void-item-pin-box"
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        border: '1px solid var(--crimson)',
                        background: 'rgba(180, 35, 24, 0.08)',
                      }}
                      className="stack-sm"
                    >
                      <strong className="text-crimson" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                        <Lock size={14} />
                        {isAr ? `إلغاء "${voidItem.item_name_ar}" — يتطلب PIN المدير` : `Void "${voidItem.item_name_en}" — Manager PIN Required`}
                      </strong>
                      <div className="grid-2" style={{ gap: 8 }}>
                        <input
                          id="void-manager-pin-input"
                          type="password"
                          className="input mono"
                          placeholder={isAr ? 'الرقم السري للمدير (PIN)' : 'Manager PIN'}
                          value={managerPin}
                          onChange={(e) => setManagerPin(e.target.value)}
                        />
                        <input
                          id="void-reason-input"
                          className="input"
                          placeholder={isAr ? 'سبب الإلغاء (مثال: طلب العميل)' : 'Void reason'}
                          value={voidReason}
                          onChange={(e) => setVoidReason(e.target.value)}
                        />
                      </div>
                      <div className="row-gap" style={{ justifyContent: 'flex-end' }}>
                        <button className="btn btn-sm" onClick={() => setVoidItem(null)}>
                          {isAr ? 'إلغاء' : 'Cancel'}
                        </button>
                        <button
                          id="confirm-void-item-btn"
                          className="btn btn-danger btn-sm"
                          disabled={busy}
                          onClick={handleConfirmVoid}
                        >
                          {isAr ? 'تأكيد حذف الصنف' : 'Confirm Void'}
                        </button>
                      </div>
                    </div>
                  )}

                  {items.length >= 2 && (
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        background: 'var(--bg-subtle)',
                        border: '1px solid var(--border-color)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 10,
                      }}
                    >
                      <div className="row-gap" style={{ gap: 8 }}>
                        <strong style={{ fontSize: 13 }}>
                          {isAr
                            ? `تقسيم الفاتورة (${splitIds.length} صنف محدد):`
                            : `Split Bill (${splitIds.length} selected):`}
                        </strong>
                        <select
                          className="select"
                          style={{ width: 120 }}
                          value={splitMethod}
                          onChange={(e) => setSplitMethod(e.target.value as 'cash' | 'card')}
                        >
                          <option value="cash">{isAr ? 'نقدي' : 'Cash'}</option>
                          <option value="card">{isAr ? 'بطاقة / شبكة' : 'Card'}</option>
                        </select>
                      </div>
                      <button
                        id="confirm-split-bill-btn"
                        className="btn btn-primary btn-sm"
                        disabled={busy || splitIds.length === 0 || splitIds.length >= items.length}
                        onClick={handleSplitBill}
                      >
                        <Scissors size={14} />
                        {isAr ? 'تحصيل الأصناف المحددة كفاتورة مستقلة' : 'Pay Selected as Split Invoice'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'transfer' && (
            <div className="stack-md">
              <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                {isAr
                  ? `نقل كامل طلب الطاولة ${table.code} إلى طاولة أخرى فارغة مع الاحتفاظ بنفس الفاتورة.`
                  : `Move table ${table.code}'s open invoice to another available table.`}
              </p>
              {availableTables.length === 0 ? (
                <div className="text-crimson">{isAr ? 'لا توجد طاولات فارغة متاحة حالياً' : 'No available tables'}</div>
              ) : (
                <>
                  <select
                    id="transfer-target-table-select"
                    className="select"
                    value={transferToId}
                    onChange={(e) => setTransferToId(e.target.value)}
                  >
                    {availableTables.map((tb) => (
                      <option key={tb.id} value={tb.id}>
                        {tb.code} — {pickName(tb, lang)} ({tb.seats})
                      </option>
                    ))}
                  </select>
                  <button
                    id="confirm-transfer-table-btn"
                    className="btn btn-primary"
                    disabled={busy || !transferToId}
                    onClick={handleTransfer}
                  >
                    <ArrowLeftRight size={15} />
                    {isAr ? 'تأكيد نقل الطاولة' : 'Confirm Transfer'}
                  </button>
                </>
              )}
            </div>
          )}

          {tab === 'merge' && (
            <div className="stack-md">
              <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                {isAr
                  ? `دمج جميع أصناف الطاولة ${table.code} في فاتورة طاولة أخرى مشغولة، وتفريغ الطاولة ${table.code}.`
                  : `Merge all items from ${table.code} into another occupied table's invoice.`}
              </p>
              {otherOccupied.length === 0 ? (
                <div className="text-muted">
                  {isAr ? 'لا توجد طاولة مشغولة أخرى للدمج معها حالياً' : 'No other occupied tables to merge with'}
                </div>
              ) : (
                <>
                  <select
                    id="merge-target-table-select"
                    className="select"
                    value={mergeToId}
                    onChange={(e) => setMergeToId(e.target.value)}
                  >
                    {otherOccupied.map((tb) => (
                      <option key={tb.id} value={tb.id}>
                        {tb.code} — {pickName(tb, lang)} ({tb.active_order_no} • {fmtMoney(tb.active_order_total, currencySymbol)})
                      </option>
                    ))}
                  </select>
                  <button
                    id="confirm-merge-table-btn"
                    className="btn btn-primary"
                    disabled={busy || !mergeToId}
                    onClick={handleMerge}
                  >
                    <CheckCircle2 size={15} />
                    {isAr ? 'تأكيد دمج الطاولتين' : 'Confirm Merge'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
