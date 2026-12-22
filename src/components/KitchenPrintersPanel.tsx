import { useEffect, useState } from 'react';
import { Edit2, Plus, Printer, Save, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { buildKitchenTicketHtml } from '../autoPrint';
import type { Lang } from '../i18n';

interface Props {
  lang: Lang;
  settings: any;
  installedPrinters: Array<{ name: string; displayName: string; isDefault: boolean }>;
  onToast: (msg: string, isError?: boolean) => void;
}

const PRESET_COLORS = ['#b45309', '#0284c7', '#15803d', '#7c3aed', '#dc2626', '#db2777', '#0f766e', '#475569'];

export function KitchenPrintersPanel({ lang, settings, installedPrinters, onToast }: Props) {
  const isAr = lang === 'ar';
  const [printers, setPrinters] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [menuItems, setMenuItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({
    name_ar: '',
    name_en: '',
    header_title_ar: '',
    device_name: '',
    paper_width: '80mm',
    copies: 1,
    auto_print: true,
    color: '#b45309',
  });

  // Category & item override mappings
  const [catMap, setCatMap] = useState<Record<number, number | ''>>({});
  const [overrideItemId, setOverrideItemId] = useState<string>('');
  const [overridePrinterId, setOverridePrinterId] = useState<string>('');
  const [savingAssign, setSavingAssign] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [kp, menu] = await Promise.all([api('/api/kitchen-printers'), api('/api/menu')]);
      setPrinters(Array.isArray(kp) ? kp : []);
      const cats = Array.isArray(menu?.categories) ? menu.categories : [];
      const items = Array.isArray(menu?.items) ? menu.items : [];
      setCategories(cats);
      setMenuItems(items);
      const nextMap: Record<number, number | ''> = {};
      for (const c of cats) {
        nextMap[c.id] = c.kitchen_printer_id ? Number(c.kitchen_printer_id) : '';
      }
      setCatMap(nextMap);
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openNew = () => {
    setEditingId(null);
    setForm({
      name_ar: '',
      name_en: '',
      header_title_ar: '',
      device_name: '',
      paper_width: '80mm',
      copies: 1,
      auto_print: true,
      color: PRESET_COLORS[printers.length % PRESET_COLORS.length],
    });
    setShowForm(true);
  };

  const openEdit = (p: any) => {
    setEditingId(p.id);
    setForm({
      name_ar: p.name_ar || '',
      name_en: p.name_en || '',
      header_title_ar: p.header_title_ar || p.name_ar || '',
      device_name: p.device_name || '',
      paper_width: p.paper_width === '58mm' ? '58mm' : '80mm',
      copies: Number(p.copies || 1),
      auto_print: Number(p.auto_print ?? 1) === 1,
      color: p.color || '#b45309',
    });
    setShowForm(true);
  };

  const handleSavePrinter = async () => {
    if (!form.name_ar.trim()) {
      onToast(isAr ? 'يرجى إدخال اسم الطابعة الفرعية' : 'Enter sub-printer name', true);
      return;
    }
    try {
      const payload = {
        ...form,
        name_en: form.name_en.trim() || form.name_ar.trim(),
        header_title_ar: form.header_title_ar.trim() || form.name_ar.trim(),
        header_title_en: form.name_en.trim() || form.name_ar.trim(),
      };
      if (editingId) {
        await api(`/api/kitchen-printers/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        onToast(isAr ? 'تم تحديث بيانات الطابعة الفرعية' : 'Sub-printer updated');
      } else {
        await api('/api/kitchen-printers', { method: 'POST', body: JSON.stringify(payload) });
        onToast(isAr ? 'تمت إضافة الطابعة الفرعية بنجاح' : 'Sub-printer added');
      }
      setShowForm(false);
      await loadData();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleDelete = async (p: any) => {
    if (!window.confirm(isAr ? `حذف الطابعة الفرعية "${p.name_ar}"؟` : `Delete sub-printer "${p.name_en}"?`)) return;
    try {
      await api(`/api/kitchen-printers/${p.id}`, { method: 'DELETE' });
      onToast(isAr ? 'تم حذف الطابعة الفرعية' : 'Sub-printer deleted');
      await loadData();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleTestPrint = async (p: any) => {
    const sampleOrder = {
      order_no: 'TEST-001',
      order_type: 'dine_in',
      table_code: 'T1',
      status: 'open',
      customer_name: isAr ? 'طلب تجريبي' : 'Test Order',
    };
    const sampleItems = [
      { item_name_ar: isAr ? `اختبار طباعة — ${p.name_ar}` : `Test Print — ${p.name_en}`, quantity: 1, notes: isAr ? 'تأكد من وضوح الخط والقص' : 'Verify clarity & cut' },
    ];
    const html = buildKitchenTicketHtml(sampleOrder, sampleItems, settings, {
      stationName: p.header_title_ar || p.name_ar,
      printerName: p.device_name || p.name_ar,
      paperWidth: p.paper_width === '58mm' ? '58mm' : '80mm',
    });
    if ((window as any).laserDesktop?.printHtml) {
      await (window as any).laserDesktop.printHtml({
        html,
        printerName: p.device_name || undefined,
        silent: Boolean(p.device_name),
      });
      onToast(isAr ? `تم إرسال اختبار الطباعة إلى "${p.name_ar}"` : `Test ticket sent to ${p.name_en}`);
    } else {
      const w = window.open('', '_blank', 'width=360,height=480');
      if (w) {
        w.document.write(html);
        w.document.close();
        w.print();
      }
    }
  };

  const handleSaveCategoryAssignments = async () => {
    setSavingAssign(true);
    try {
      const mappings = categories.map((c) => ({
        category_id: c.id,
        kitchen_printer_id: catMap[c.id] ? Number(catMap[c.id]) : null,
      }));
      await api('/api/kitchen-printers/assign', {
        method: 'POST',
        body: JSON.stringify({ categories: mappings }),
      });
      onToast(isAr ? 'تم حفظ توزيع الأقسام على الطابعات الفرعية بنجاح' : 'Category-to-printer routing saved');
      await loadData();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSavingAssign(false);
    }
  };

  const handleAssignSingleItem = async () => {
    if (!overrideItemId) return;
    try {
      await api('/api/kitchen-printers/assign', {
        method: 'POST',
        body: JSON.stringify({
          items: [{ menu_item_id: Number(overrideItemId), kitchen_printer_id: overridePrinterId ? Number(overridePrinterId) : null }],
        }),
      });
      onToast(isAr ? 'تم تخصيص الطابعة للمنتج المحدد' : 'Item printer override saved');
      setOverrideItemId('');
      await loadData();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const itemOverrides = menuItems.filter((it) => it.kitchen_printer_id);

  return (
    <div className="panel" id="custom-sub-printers-panel">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Printer size={18} />
            {isAr ? 'إدارة الطابعات الفرعية المخصصة (تجاري — لأي نشاط)' : 'Custom Sub-Printers / Stations Manager'}
          </h3>
          <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            {isAr
              ? 'أضف وسمّي الطابعات الفرعية بحرية تامة (مثل: شاورما، مشويات، عصائر، قهوة، مخبز، تغليف...) واربط كل قسم أو صنف بطابعته.'
              : 'Freely create & name unlimited station printers (Grill, Shawarma, Drinks, Coffee, Bakery, Packing...) and assign categories or individual items.'}
          </p>
        </div>
        <button id="add-custom-printer-btn" className="btn btn-primary btn-sm" onClick={openNew}>
          <Plus size={15} />
          {isAr ? 'إضافة طابعة فرعية' : 'Add Sub-Printer'}
        </button>
      </div>

      <div className="panel-body">
        {showForm && (
          <div
            style={{
              padding: 14,
              marginBottom: 14,
              borderRadius: 10,
              border: '1px solid var(--border-color)',
              background: 'var(--bg-subtle, rgba(0,0,0,0.03))',
            }}
          >
            <div className="row-between" style={{ marginBottom: 10 }}>
              <strong>{editingId ? (isAr ? 'تعديل الطابعة الفرعية' : 'Edit Sub-Printer') : isAr ? 'إضافة طابعة فرعية جديدة' : 'New Custom Sub-Printer'}</strong>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowForm(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
              <label className="field">
                <span>{isAr ? 'اسم الطابعة / القسم (تسمية حرة) *' : 'Station Name (Arabic) *'}</span>
                <input
                  id="kp-name-ar"
                  className="input"
                  placeholder={isAr ? 'مثال: طابعة العصائر / بار القهوة / المشويات' : 'e.g. Drinks Bar / Grill'}
                  value={form.name_ar}
                  onChange={(e) => setForm({ ...form, name_ar: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{isAr ? 'الاسم بالإنجليزية (اختياري)' : 'English Name (Optional)'}</span>
                <input
                  className="input"
                  placeholder="Drinks Printer"
                  value={form.name_en}
                  onChange={(e) => setForm({ ...form, name_en: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{isAr ? 'عنوان البون المطبوع أعلى الورقة' : 'Printed Ticket Header'}</span>
                <input
                  id="kp-header-ar"
                  className="input"
                  placeholder={isAr ? 'مثال: قسم المشروبات والعصائر' : 'Drinks Station'}
                  value={form.header_title_ar}
                  onChange={(e) => setForm({ ...form, header_title_ar: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{isAr ? 'طابعة ويندوز / النظام' : 'System Printer Device'}</span>
                {installedPrinters.length > 0 ? (
                  <select
                    className="input"
                    value={form.device_name}
                    onChange={(e) => setForm({ ...form, device_name: e.target.value })}
                  >
                    <option value="">{isAr ? '— اختر أو اكتب بالأسفل —' : '— Select Printer —'}</option>
                    {installedPrinters.map((ip) => (
                      <option key={ip.name} value={ip.name}>
                        {ip.displayName || ip.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="kp-device-name"
                    className="input"
                    placeholder={isAr ? 'اسم الطابعة في ويندوز (مثل XP-80C-Drinks)' : 'Windows printer name (e.g. XP-80C)'}
                    value={form.device_name}
                    onChange={(e) => setForm({ ...form, device_name: e.target.value })}
                  />
                )}
              </label>
              <label className="field">
                <span>{isAr ? 'مقاس الورق' : 'Paper Width'}</span>
                <select
                  className="input"
                  value={form.paper_width}
                  onChange={(e) => setForm({ ...form, paper_width: e.target.value })}
                >
                  <option value="80mm">80mm ({isAr ? 'قياسي' : 'Standard'})</option>
                  <option value="58mm">58mm ({isAr ? 'صغير' : 'Compact'})</option>
                </select>
              </label>
              <label className="field">
                <span>{isAr ? 'عدد النسخ' : 'Copies'}</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  className="input"
                  value={form.copies}
                  onChange={(e) => setForm({ ...form, copies: Math.max(1, Math.min(5, Number(e.target.value || 1))) })}
                />
              </label>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={form.auto_print}
                    onChange={(e) => setForm({ ...form, auto_print: e.target.checked })}
                  />
                  {isAr ? 'طباعة تلقائية على هذه المحطة' : 'Auto-print on this station'}
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {PRESET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setForm({ ...form, color: c })}
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        background: c,
                        border: form.color === c ? '2px solid var(--text-primary)' : '1px solid transparent',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </div>
              </div>
              <button id="kp-save-btn" className="btn btn-primary btn-sm" onClick={handleSavePrinter}>
                <Save size={14} />
                {isAr ? 'حفظ الطابعة الفرعية' : 'Save Sub-Printer'}
              </button>
            </div>
          </div>
        )}

        {/* List of Custom Sub-Printers */}
        {loading ? (
          <div className="muted">{isAr ? 'جاري التحميل...' : 'Loading...'}</div>
        ) : printers.length === 0 ? (
          <div
            style={{
              padding: 16,
              borderRadius: 10,
              border: '1px dashed var(--border-color)',
              textAlign: 'center',
              marginBottom: 14,
            }}
          >
            <p className="muted" style={{ marginBottom: 8 }}>
              {isAr
                ? 'لا توجد طابعات فرعية مخصصة بعد. اضغط "إضافة طابعة فرعية" لإنشاء طابعات حسب نشاط محلك (مشروبات، شاورما، مخبز، حلويات...).'
                : 'No custom sub-printers yet. Click "Add Sub-Printer" to create stations tailored to your shop.'}
            </p>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 10, marginBottom: 16 }}>
            {printers.map((p) => (
              <div
                key={p.id}
                style={{
                  padding: 12,
                  borderRadius: 10,
                  border: '1px solid var(--border-color)',
                  borderInlineStart: `4px solid ${p.color || '#b45309'}`,
                  background: 'var(--card-bg)',
                }}
              >
                <div className="row-between" style={{ gap: 6 }}>
                  <strong style={{ fontSize: 14 }}>{isAr ? p.name_ar : p.name_en || p.name_ar}</strong>
                  <span className="badge badge-muted">{p.paper_width} ×{p.copies}</span>
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  {isAr ? 'الجهاز:' : 'Device:'} <code>{p.device_name || (isAr ? 'الطابعة الافتراضية' : 'Default')}</code>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {isAr ? 'عنوان البون:' : 'Header:'} {p.header_title_ar || p.name_ar}
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                  <button className="btn btn-outline btn-sm" onClick={() => handleTestPrint(p)}>
                    <Printer size={13} /> {isAr ? 'اختبار' : 'Test'}
                  </button>
                  <button className="btn btn-outline btn-sm" onClick={() => openEdit(p)}>
                    <Edit2 size={13} /> {isAr ? 'تعديل' : 'Edit'}
                  </button>
                  <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => handleDelete(p)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Category Routing Matrix */}
        {categories.length > 0 && (
          <div style={{ marginTop: 8 }}>
            <div className="row-between" style={{ marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ fontSize: 13.5 }}>
                {isAr ? 'توجيه أقسام المنيو إلى الطابعات الفرعية' : 'Route Menu Categories to Custom Sub-Printers'}
              </strong>
              <button
                id="kp-save-routing-btn"
                className="btn btn-primary btn-sm"
                disabled={savingAssign}
                onClick={handleSaveCategoryAssignments}
              >
                <Save size={14} />
                {isAr ? 'حفظ ربط الأقسام' : 'Save Category Routing'}
              </button>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{isAr ? 'القسم' : 'Category'}</th>
                    <th>{isAr ? 'الطابعة الفرعية المخصصة' : 'Assigned Sub-Printer'}</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((cat) => (
                    <tr key={cat.id}>
                      <td>
                        <span
                          style={{
                            display: 'inline-block',
                            width: 10,
                            height: 10,
                            borderRadius: '50%',
                            background: cat.color || '#b45309',
                            marginInlineEnd: 8,
                          }}
                        />
                        <strong>{isAr ? cat.name_ar : cat.name_en}</strong>
                      </td>
                      <td>
                        <select
                          className="input"
                          style={{ maxWidth: 320 }}
                          value={catMap[cat.id] ?? ''}
                          onChange={(e) =>
                            setCatMap((prev) => ({
                              ...prev,
                              [cat.id]: e.target.value ? Number(e.target.value) : '',
                            }))
                          }
                        >
                          <option value="">{isAr ? '— طابعة المطبخ الرئيسية الافتراضية —' : '— Default Main Kitchen Printer —'}</option>
                          {printers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name_ar} {p.device_name ? `(${p.device_name})` : ''}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Per-Product Override */}
        {printers.length > 0 && menuItems.length > 0 && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border-color)' }}>
            <strong style={{ fontSize: 13 }}>
              {isAr ? 'تخصيص طابعة لصنف محدد (استثناء عن القسم)' : 'Individual Product Printer Override (Optional)'}
            </strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              <select
                className="input"
                style={{ flex: '1 1 200px' }}
                value={overrideItemId}
                onChange={(e) => setOverrideItemId(e.target.value)}
              >
                <option value="">{isAr ? '— اختر منتجاً —' : '— Select Product —'}</option>
                {menuItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {isAr ? it.name_ar : it.name_en}
                  </option>
                ))}
              </select>
              <select
                className="input"
                style={{ flex: '1 1 200px' }}
                value={overridePrinterId}
                onChange={(e) => setOverridePrinterId(e.target.value)}
              >
                <option value="">{isAr ? '— إلغاء التخصيص (يتبع القسم) —' : '— Follow Category —'}</option>
                {printers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name_ar}
                  </option>
                ))}
              </select>
              <button className="btn btn-outline btn-sm" onClick={handleAssignSingleItem} disabled={!overrideItemId}>
                {isAr ? 'تطبيق' : 'Apply'}
              </button>
            </div>
            {itemOverrides.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                {itemOverrides.map((it) => {
                  const pr = printers.find((p) => Number(p.id) === Number(it.kitchen_printer_id));
                  return (
                    <span key={it.id} className="badge badge-info">
                      {it.name_ar} → {pr?.name_ar || `#${it.kitchen_printer_id}`}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
