import { useEffect, useState } from 'react';
import { ArrowRightLeft, Building2, CheckCircle2, ChefHat, Plus, Trash2 } from 'lucide-react';
import { api, fmtMoney } from '../api';
import type { Lang } from '../i18n';

interface Props {
  lang: Lang;
  settings: any;
  onSettingsSaved: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function BranchesView({ lang, settings, onSettingsSaved, onToast }: Props) {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar || 'ر.س' : settings?.currency_symbol_en || 'SAR';
  const [tab, setTab] = useState<'overview' | 'transfers'>('overview');
  const [branches, setBranches] = useState<any[]>([]);
  const [comparison, setComparison] = useState<any[]>([]);
  const [transfers, setTransfers] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [showAddBranch, setShowAddBranch] = useState(false);
  const [branchForm, setBranchForm] = useState({
    name_ar: '',
    name_en: '',
    code: '',
    is_central_kitchen: false,
    address: '',
    phone: '',
  });

  const [trForm, setTrForm] = useState({
    from_branch_id: 1,
    to_branch_id: 0,
    inventory_item_id: 0,
    quantity: 1,
    notes: '',
  });

  const loadAll = async () => {
    try {
      const [br, cmp, tr, inv] = await Promise.all([
        api('/api/branches'),
        api('/api/branches/comparison'),
        api('/api/branch-transfers'),
        api('/api/inventory'),
      ]);
      const brList = Array.isArray(br) ? br : [];
      setBranches(brList);
      setComparison(cmp?.branches || []);
      setTransfers(Array.isArray(tr) ? tr : []);
      const invList = Array.isArray(inv) ? inv : inv?.items || [];
      setInventory(invList);
      if (brList.length > 1 && !trForm.to_branch_id) {
        setTrForm((prev) => ({
          ...prev,
          to_branch_id: brList[1].id,
          inventory_item_id: invList[0]?.id || 0,
        }));
      }
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleAddBranch = async () => {
    if (!branchForm.name_ar.trim()) {
      onToast(isAr ? 'أدخل اسم الفرع' : 'Enter branch name', true);
      return;
    }
    try {
      await api('/api/branches', { method: 'POST', body: JSON.stringify(branchForm) });
      onToast(isAr ? 'تمت إضافة الفرع بنجاح' : 'Branch created');
      setShowAddBranch(false);
      setBranchForm({ name_ar: '', name_en: '', code: '', is_central_kitchen: false, address: '', phone: '' });
      await loadAll();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleSetActiveBranch = async (branchId: number) => {
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify({ active_branch_id: branchId }) });
      onToast(isAr ? 'تم تبديل الفرع النشط لهذا الجهاز' : 'Active terminal branch switched');
      onSettingsSaved();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleCreateTransfer = async () => {
    if (!trForm.from_branch_id || !trForm.to_branch_id || trForm.from_branch_id === trForm.to_branch_id) {
      onToast(isAr ? 'اختر فرعين مختلفين للتحويل' : 'Select two different branches', true);
      return;
    }
    if (!trForm.inventory_item_id || trForm.quantity <= 0) {
      onToast(isAr ? 'اختر صنفاً وكمية صالحة' : 'Select an item and valid quantity', true);
      return;
    }
    try {
      await api('/api/branch-transfers', {
        method: 'POST',
        body: JSON.stringify({
          from_branch_id: trForm.from_branch_id,
          to_branch_id: trForm.to_branch_id,
          notes: trForm.notes,
          items: [{ inventory_item_id: trForm.inventory_item_id, quantity: trForm.quantity }],
        }),
      });
      onToast(isAr ? 'تم إنشاء أمر تحويل المخزون بنجاح' : 'Stock transfer created');
      setTrForm((prev) => ({ ...prev, notes: '', quantity: 1 }));
      await loadAll();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleCompleteTransfer = async (id: number) => {
    try {
      await api(`/api/branch-transfers/${id}/complete`, { method: 'POST' });
      onToast(isAr ? 'تم اعتماد التحويل وتحديث مخزون الفرعين' : 'Transfer completed and branch stock updated');
      await loadAll();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleDeleteBranch = async (b: any) => {
    if (!window.confirm(isAr ? `حذف الفرع "${b.name_ar}"؟` : `Delete branch "${b.name_en}"?`)) return;
    try {
      await api(`/api/branches/${b.id}`, { method: 'DELETE' });
      onToast(isAr ? 'تم حذف الفرع' : 'Branch deleted');
      await loadAll();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const activeBranchId = Number(settings?.active_branch_id || 1);

  return (
    <div id="branches-view" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
          <button className={`tab-btn ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>
            <Building2 size={15} /> {isAr ? 'الفروع والمقارنة' : 'Branches & Comparison'}
          </button>
          <button className={`tab-btn ${tab === 'transfers' ? 'active' : ''}`} onClick={() => setTab('transfers')}>
            <ArrowRightLeft size={15} /> {isAr ? 'تحويلات المخزون والمطبخ المركزي' : 'Stock Transfers & Central Kitchen'}
          </button>
        </div>
        <button id="add-branch-btn" className="btn btn-primary btn-sm" onClick={() => setShowAddBranch((v) => !v)}>
          <Plus size={15} /> {isAr ? 'إضافة فرع / مطبخ مركزي' : 'Add Branch / Central Kitchen'}
        </button>
      </div>

      {showAddBranch && (
        <div className="panel">
          <div className="panel-header">
            <h3>{isAr ? 'إضافة فرع جديد أو مطبخ مركزي' : 'New Branch or Central Kitchen'}</h3>
          </div>
          <div className="panel-body">
            <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
              <label className="field">
                <span>{isAr ? 'اسم الفرع *' : 'Branch Name *'}</span>
                <input
                  id="branch-name-input"
                  className="input"
                  placeholder={isAr ? 'مثال: فرع العليا / المطبخ المركزي' : 'e.g. Olaya Branch / Central Kitchen'}
                  value={branchForm.name_ar}
                  onChange={(e) => setBranchForm({ ...branchForm, name_ar: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{isAr ? 'الاسم بالإنجليزية' : 'English Name'}</span>
                <input
                  className="input"
                  value={branchForm.name_en}
                  onChange={(e) => setBranchForm({ ...branchForm, name_en: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{isAr ? 'الكود (اختياري)' : 'Code'}</span>
                <input
                  className="input"
                  placeholder="BR-02 / CK-01"
                  value={branchForm.code}
                  onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{isAr ? 'العنوان' : 'Address'}</span>
                <input
                  className="input"
                  value={branchForm.address}
                  onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{isAr ? 'الهاتف' : 'Phone'}</span>
                <input
                  className="input"
                  value={branchForm.phone}
                  onChange={(e) => setBranchForm({ ...branchForm, phone: e.target.value })}
                />
              </label>
            </div>
            <div className="row-between" style={{ marginTop: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={branchForm.is_central_kitchen}
                  onChange={(e) => setBranchForm({ ...branchForm, is_central_kitchen: e.target.checked })}
                />
                <ChefHat size={15} /> {isAr ? 'مطبخ مركزي (للتجهيز والتوزيع للفروع)' : 'Central Kitchen (Commissary)'}
              </label>
              <button id="branch-save-btn" className="btn btn-primary btn-sm" onClick={handleAddBranch}>
                {isAr ? 'حفظ الفرع' : 'Save Branch'}
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'overview' && (
        <>
          <div className="kpi-grid">
            {branches.map((b) => (
              <div
                key={b.id}
                className="kpi-card"
                style={{
                  border: activeBranchId === Number(b.id) ? '2px solid var(--accent)' : undefined,
                }}
              >
                <div className="row-between">
                  <span className="badge badge-muted mono">{b.code}</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {Number(b.is_central_kitchen) === 1 && <span className="badge badge-info">{isAr ? 'مطبخ مركزي' : 'Central Kitchen'}</span>}
                    {activeBranchId === Number(b.id) && <span className="badge badge-success">{isAr ? 'الفرع النشط' : 'Active'}</span>}
                  </div>
                </div>
                <div style={{ fontSize: 16, fontWeight: 800, marginTop: 8 }}>{isAr ? b.name_ar : b.name_en}</div>
                {b.address && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{b.address}</div>}
                <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                  {activeBranchId !== Number(b.id) && (
                    <button className="btn btn-outline btn-sm" onClick={() => handleSetActiveBranch(b.id)}>
                      {isAr ? 'تفعيل لهذا الجهاز' : 'Set Active'}
                    </button>
                  )}
                  {Number(b.is_main) !== 1 && (
                    <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => handleDeleteBranch(b)}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="panel">
            <div className="panel-header">
              <h3>{isAr ? 'مقارنة أداء وأرباح الفروع (الشهر الحالي)' : 'Branch Sales & Profitability Comparison (MTD)'}</h3>
            </div>
            <div className="panel-body">
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{isAr ? 'الفرع' : 'Branch'}</th>
                      <th>{isAr ? 'الفواتير' : 'Orders'}</th>
                      <th>{isAr ? 'المبيعات الإجمالية' : 'Gross Sales'}</th>
                      <th>{isAr ? 'التكلفة (COGS)' : 'COGS'}</th>
                      <th>{isAr ? 'المصروفات' : 'Expenses'}</th>
                      <th>{isAr ? 'صافي الربح' : 'Net Profit'}</th>
                      <th>{isAr ? 'قيمة المخزون' : 'Stock Value'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <strong>{isAr ? c.name_ar : c.name_en}</strong>{' '}
                          <span className="muted mono">({c.code})</span>
                        </td>
                        <td className="mono">{c.orders_count}</td>
                        <td className="mono">{fmtMoney(c.gross_sales, sym)}</td>
                        <td className="mono">{fmtMoney(c.cogs, sym)}</td>
                        <td className="mono">{fmtMoney(c.expenses, sym)}</td>
                        <td className="mono" style={{ fontWeight: 700, color: c.net_profit >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                          {fmtMoney(c.net_profit, sym)}
                        </td>
                        <td className="mono">{fmtMoney(c.stock_value, sym)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'transfers' && (
        <>
          <div className="panel">
            <div className="panel-header">
              <h3>{isAr ? 'إنشاء تحويل مخزون بين الفروع / المطبخ المركزي' : 'Create Inter-Branch Stock Transfer'}</h3>
            </div>
            <div className="panel-body">
              <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
                <label className="field">
                  <span>{isAr ? 'من فرع / مطبخ مركزي' : 'From Branch'}</span>
                  <select
                    className="input"
                    value={trForm.from_branch_id}
                    onChange={(e) => setTrForm({ ...trForm, from_branch_id: Number(e.target.value) })}
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {isAr ? b.name_ar : b.name_en}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{isAr ? 'إلى فرع' : 'To Branch'}</span>
                  <select
                    className="input"
                    value={trForm.to_branch_id}
                    onChange={(e) => setTrForm({ ...trForm, to_branch_id: Number(e.target.value) })}
                  >
                    <option value={0}>{isAr ? '— اختر الفرع المستلم —' : '— Select Target —'}</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {isAr ? b.name_ar : b.name_en}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{isAr ? 'المادة الخام' : 'Inventory Item'}</span>
                  <select
                    className="input"
                    value={trForm.inventory_item_id}
                    onChange={(e) => setTrForm({ ...trForm, inventory_item_id: Number(e.target.value) })}
                  >
                    <option value={0}>{isAr ? '— اختر الصنف —' : '— Select Item —'}</option>
                    {inventory.map((it) => (
                      <option key={it.id} value={it.id}>
                        {isAr ? it.name_ar : it.name_en} ({it.quantity} {it.unit})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{isAr ? 'الكمية' : 'Quantity'}</span>
                  <input
                    type="number"
                    min={0.1}
                    step={0.5}
                    className="input"
                    value={trForm.quantity}
                    onChange={(e) => setTrForm({ ...trForm, quantity: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>{isAr ? 'ملاحظات' : 'Notes'}</span>
                  <input
                    className="input"
                    value={trForm.notes}
                    onChange={(e) => setTrForm({ ...trForm, notes: e.target.value })}
                  />
                </label>
              </div>
              <div style={{ marginTop: 10 }}>
                <button className="btn btn-primary btn-sm" onClick={handleCreateTransfer}>
                  <ArrowRightLeft size={14} /> {isAr ? 'إنشاء أمر التحويل' : 'Create Transfer'}
                </button>
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <h3>{isAr ? 'سجل تحويلات المخزون بين الفروع' : 'Inter-Branch Stock Transfers Log'}</h3>
            </div>
            <div className="panel-body">
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{isAr ? 'الرقم' : 'Transfer #'}</th>
                      <th>{isAr ? 'من → إلى' : 'From → To'}</th>
                      <th>{isAr ? 'الأصناف' : 'Items'}</th>
                      <th>{isAr ? 'القيمة' : 'Total Cost'}</th>
                      <th>{isAr ? 'الحالة' : 'Status'}</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {transfers.map((t) => (
                      <tr key={t.id}>
                        <td className="mono">{t.transfer_no}</td>
                        <td>
                          {isAr ? t.from_branch_ar : t.from_branch_en} ← {isAr ? t.to_branch_ar : t.to_branch_en}
                        </td>
                        <td style={{ fontSize: 12 }}>
                          {(t.items || []).map((it: any) => `${it.name_ar} (×${it.quantity})`).join('، ')}
                        </td>
                        <td className="mono">{fmtMoney(t.total_cost, sym)}</td>
                        <td>
                          {t.status === 'completed' ? (
                            <span className="badge badge-success"><CheckCircle2 size={12} /> {isAr ? 'مكتمل' : 'Completed'}</span>
                          ) : (
                            <span className="badge badge-warning">{isAr ? 'قيد الانتظار' : 'Pending'}</span>
                          )}
                        </td>
                        <td>
                          {t.status === 'pending' && (
                            <button className="btn btn-primary btn-sm" onClick={() => handleCompleteTransfer(t.id)}>
                              {isAr ? 'اعتماد واستلام' : 'Complete'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {transfers.length === 0 && (
                      <tr>
                        <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 16 }}>
                          {isAr ? 'لا توجد تحويلات مخزون بين الفروع بعد' : 'No inter-branch transfers yet'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
