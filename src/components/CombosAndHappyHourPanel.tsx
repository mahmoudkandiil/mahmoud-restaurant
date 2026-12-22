import { useEffect, useState } from 'react';
import { Clock, Gift, Plus, Sparkles, Trash2 } from 'lucide-react';
import { api, fmtMoney } from '../api';
import type { Lang } from '../i18n';

interface Props {
  lang: Lang;
  settings: any;
  categories: any[];
  items: any[];
  onToast: (msg: string, isError?: boolean) => void;
  onDataChanged: () => void;
}

export function CombosAndHappyHourPanel({ lang, settings, categories, items, onToast, onDataChanged }: Props) {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;

  const [combos, setCombos] = useState<any[]>([]);
  const [happyHours, setHappyHours] = useState<any[]>([]);
  const [comboNameAr, setComboNameAr] = useState('');
  const [comboPrice, setComboPrice] = useState('');
  const [comboCatId, setComboCatId] = useState(String(categories[0]?.id || ''));
  const [comboComps, setComboComps] = useState<Array<{ component_menu_item_id: string; quantity: string }>>([
    { component_menu_item_id: '', quantity: '1' },
    { component_menu_item_id: '', quantity: '1' },
  ]);

  const [hhNameAr, setHhNameAr] = useState('');
  const [hhDiscount, setHhDiscount] = useState('15');
  const [hhStart, setHhStart] = useState('12:00');
  const [hhEnd, setHhEnd] = useState('16:00');

  const regularItems = items.filter((it) => !it.is_combo && it.is_available !== 0);

  const loadAll = async () => {
    const [cList, hList] = await Promise.all([
      api('/api/combos').catch(() => []),
      api('/api/happy-hours').catch(() => []),
    ]);
    setCombos(cList || []);
    setHappyHours(hList || []);
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (!comboCatId && categories[0]?.id) setComboCatId(String(categories[0].id));
  }, [categories]);

  const handleCreateCombo = async () => {
    const validComps = comboComps
      .filter((c) => c.component_menu_item_id)
      .map((c) => ({ component_menu_item_id: Number(c.component_menu_item_id), quantity: Number(c.quantity || 1) }));
    if (!comboNameAr.trim() || Number(comboPrice) <= 0 || validComps.length < 1) {
      onToast(isAr ? 'أدخل اسم الوجبة المجمّعة والسعر واختر المكونات' : 'Enter combo name, price & components', true);
      return;
    }
    try {
      await api('/api/combos', {
        method: 'POST',
        body: JSON.stringify({
          name_ar: comboNameAr.trim(),
          name_en: comboNameAr.trim(),
          price: Number(comboPrice),
          category_id: Number(comboCatId || categories[0]?.id || 1),
          components: validComps,
        }),
      });
      setComboNameAr('');
      setComboPrice('');
      setComboComps([
        { component_menu_item_id: '', quantity: '1' },
        { component_menu_item_id: '', quantity: '1' },
      ]);
      await loadAll();
      onDataChanged();
      onToast(isAr ? 'تم إنشاء الوجبة المجمّعة بنجاح — ستتوزع مكوناتها تلقائياً على طابعات الأقسام!' : 'Combo Meal created!');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleDeleteCombo = async (id: number) => {
    try {
      await api(`/api/combos/${id}`, { method: 'DELETE' });
      await loadAll();
      onDataChanged();
      onToast(isAr ? 'تم حذف الوجبة المجمّعة' : 'Combo deleted');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleCreateHappyHour = async () => {
    if (!hhNameAr.trim() || Number(hhDiscount) <= 0) {
      onToast(isAr ? 'أدخل اسم العرض ونسبة الخصم' : 'Enter promo name & discount %', true);
      return;
    }
    try {
      await api('/api/happy-hours', {
        method: 'POST',
        body: JSON.stringify({
          name_ar: hhNameAr.trim(),
          name_en: hhNameAr.trim(),
          discount_percent: Number(hhDiscount),
          start_time: hhStart,
          end_time: hhEnd,
        }),
      });
      setHhNameAr('');
      await loadAll();
      onToast(isAr ? 'تم حفظ عرض الساعة السعيدة بنجاح' : 'Happy Hour promo saved');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  return (
    <div className="grid-2" style={{ gap: 16, alignItems: 'start' }}>
      {/* COMBO MEALS BUILDER */}
      <div className="card stack-md" id="combos-builder-card">
        <div className="card-header">
          <div>
            <h3 className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Gift size={16} />
              {isAr ? 'الوجبات المجمّعة (Combo Meals)' : 'Combo Meals Builder'}
            </h3>
            <p className="card-subtitle">
              {isAr
                ? 'تُخصم مكوناتها من المخزون وتُوجَّه كل قطعة فيها تلقائياً لطابعة قسمها في المطبخ.'
                : 'Auto-deducts component recipes and routes each component to its own kitchen station printer.'}
            </p>
          </div>
        </div>

        <div className="grid-2" style={{ gap: 8 }}>
          <div className="form-group">
            <label className="form-label">{isAr ? 'اسم الوجبة / البوكس *' : 'Combo Name *'}</label>
            <input
              id="combo-name-input"
              className="input"
              placeholder={isAr ? 'مثال: وجبة شاورما كومبو + بيبسي' : 'e.g. Shawarma + Pepsi Combo'}
              value={comboNameAr}
              onChange={(e) => setComboNameAr(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label">{isAr ? 'سعر العرض *' : 'Combo Price *'}</label>
            <input
              id="combo-price-input"
              type="number"
              step="0.5"
              className="input num"
              placeholder="35"
              value={comboPrice}
              onChange={(e) => setComboPrice(e.target.value)}
            />
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">{isAr ? 'القسم الذي تظهر فيه على الكاشير' : 'POS Category'}</label>
          <select className="select" value={comboCatId} onChange={(e) => setComboCatId(e.target.value)}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{isAr ? c.name_ar : c.name_en}</option>
            ))}
          </select>
        </div>

        <div className="stack-sm">
          <div className="row-between">
            <strong style={{ fontSize: 12.5 }}>{isAr ? 'مكونات الوجبة المجمّعة:' : 'Combo Components:'}</strong>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setComboComps((p) => [...p, { component_menu_item_id: '', quantity: '1' }])}
            >
              <Plus size={12} /> {isAr ? 'مكوّن إضافي' : 'Add Component'}
            </button>
          </div>
          {comboComps.map((row, idx) => (
            <div key={idx} className="row-gap" style={{ gap: 6 }}>
              <select
                id={`combo-comp-select-${idx}`}
                className="select"
                style={{ flex: 1 }}
                value={row.component_menu_item_id}
                onChange={(e) =>
                  setComboComps((p) =>
                    p.map((x, i) => (i === idx ? { ...x, component_menu_item_id: e.target.value } : x)),
                  )
                }
              >
                <option value="">{isAr ? '— اختر صنفاً —' : '— Select item —'}</option>
                {regularItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {isAr ? it.name_ar : it.name_en} ({fmtMoney(it.price, sym)})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="1"
                className="input num"
                style={{ width: 68 }}
                value={row.quantity}
                onChange={(e) =>
                  setComboComps((p) => p.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)))
                }
              />
              {comboComps.length > 1 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm text-crimson"
                  onClick={() => setComboComps((p) => p.filter((_, i) => i !== idx))}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          ))}
        </div>

        <button id="combo-save-btn" type="button" className="btn btn-primary" onClick={handleCreateCombo}>
          <Plus size={15} />
          {isAr ? 'حفظ الوجبة المجمّعة وإضافتها للمنيو' : 'Create Combo Meal'}
        </button>

        {combos.length > 0 && (
          <div className="stack-sm" style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
            {combos.map((cb) => (
              <div
                key={cb.id}
                className="row-between"
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div>
                  <strong>{cb.name_ar}</strong>{' '}
                  <span className="badge badge-amber mono">{fmtMoney(cb.price, sym)}</span>
                  <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                    {(cb.components || [])
                      .map((c: any) => `${c.component_name_ar} ×${c.quantity}${c.category_printer_name ? ` [${c.category_printer_name}]` : ''}`)
                      .join(' + ')}
                  </div>
                </div>
                <button className="btn btn-ghost btn-sm text-crimson" onClick={() => handleDeleteCombo(cb.id)}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* HAPPY HOUR TIME-BASED PROMOS */}
      <div className="card stack-md" id="happy-hour-card">
        <div className="card-header">
          <div>
            <h3 className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={16} />
              {isAr ? 'عروض الساعة السعيدة (Happy Hour)' : 'Happy Hour Time-Based Promos'}
            </h3>
            <p className="card-subtitle">
              {isAr
                ? 'تظهر تلقائياً على شاشة الكاشير خلال الساعات المحددة لتطبيقها بضغطة زر.'
                : 'Automatically surfaces in POS during the configured time window.'}
            </p>
          </div>
        </div>

        <div className="grid-2" style={{ gap: 8 }}>
          <div className="form-group">
            <label className="form-label">{isAr ? 'اسم العرض *' : 'Promo Name *'}</label>
            <input
              id="hh-name-input"
              className="input"
              placeholder={isAr ? 'مثال: عرض الغداء السريع' : 'e.g. Lunch Happy Hour'}
              value={hhNameAr}
              onChange={(e) => setHhNameAr(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label">{isAr ? 'نسبة الخصم % *' : 'Discount % *'}</label>
            <input
              id="hh-discount-input"
              type="number"
              min="1"
              max="90"
              className="input num"
              value={hhDiscount}
              onChange={(e) => setHhDiscount(e.target.value)}
            />
          </div>
        </div>

        <div className="grid-2" style={{ gap: 8 }}>
          <div className="form-group">
            <label className="form-label">
              <Clock size={12} style={{ marginInlineEnd: 4 }} />
              {isAr ? 'من الساعة' : 'Start Time'}
            </label>
            <input
              id="hh-start-input"
              type="time"
              className="input mono"
              value={hhStart}
              onChange={(e) => setHhStart(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label">
              <Clock size={12} style={{ marginInlineEnd: 4 }} />
              {isAr ? 'إلى الساعة' : 'End Time'}
            </label>
            <input
              id="hh-end-input"
              type="time"
              className="input mono"
              value={hhEnd}
              onChange={(e) => setHhEnd(e.target.value)}
            />
          </div>
        </div>

        <button id="hh-save-btn" type="button" className="btn btn-emerald" onClick={handleCreateHappyHour}>
          <Plus size={15} />
          {isAr ? 'إضافة عرض الساعة السعيدة' : 'Add Happy Hour Rule'}
        </button>

        {happyHours.length > 0 && (
          <div className="stack-sm" style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
            {happyHours.map((h) => (
              <div
                key={h.id}
                className="row-between"
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div>
                  <strong>{h.name_ar}</strong>{' '}
                  <span className="badge badge-emerald mono">-{h.discount_percent}%</span>
                  <div className="text-muted mono" style={{ fontSize: 11.5, marginTop: 2 }}>
                    {h.start_time} → {h.end_time}
                  </div>
                </div>
                <div className="row-gap" style={{ gap: 6 }}>
                  <button
                    className={`btn btn-sm ${h.is_active ? 'btn-emerald' : ''}`}
                    onClick={async () => {
                      await api(`/api/happy-hours/${h.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ is_active: !h.is_active }),
                      });
                      await loadAll();
                    }}
                  >
                    {h.is_active ? (isAr ? 'مفعّل' : 'Active') : isAr ? 'متوقف' : 'Paused'}
                  </button>
                  <button
                    className="btn btn-ghost btn-sm text-crimson"
                    onClick={async () => {
                      await api(`/api/happy-hours/${h.id}`, { method: 'DELETE' });
                      await loadAll();
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
